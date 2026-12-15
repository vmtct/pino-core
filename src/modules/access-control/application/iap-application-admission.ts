import { createRequestContext } from "../../../app/request-context";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { AccessPrincipal } from "../domain/types";
import type { AccessService } from "./access-service";
import type { StaffPasswordService } from "./staff-password-service";

export const IAP_STAGING_ORIGIN = "https://iap.staging.pinohouse.art";
const AAD = new TextEncoder().encode("PINO/IAP_WEB/staging/" + IAP_STAGING_ORIGIN + "/v1");
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

type PasswordAuthority = Pick<StaffPasswordService, "login" | "status" | "revoke">;
type FounderAuthority = Pick<AccessService, "authorizeFounderHo">;
type Capsule = { token: string; expiry: number };
type SessionStatus = { userId: AccessPrincipal["userId"]; email: string; expiresAt: string };

function invalid(): never {
  throw new DomainError({ code: ErrorCode.AccessStaffPasswordSessionInvalid,
    message: "IAP session is invalid or expired", category: "unauthorized", httpStatus: 401 });
}
function denied(): never {
  throw new DomainError({ code: ErrorCode.AccessPermissionDenied,
    message: "IAP admission denied", category: "forbidden", httpStatus: 403 });
}
function changeRequired(): never {
  throw new DomainError({ code: ErrorCode.AccessStaffPasswordChangeRequired,
    message: "Core password change required", category: "forbidden", httpStatus: 403 });
}
function unavailable(): never {
  throw new DomainError({ code: ErrorCode.AccessStaffPasswordConfigurationUnavailable,
    message: "IAP authentication unavailable", category: "infrastructure", httpStatus: 503 });
}
function b64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) invalid();
  const bytes = Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=")), c => c.charCodeAt(0));
  if (b64(bytes) !== text) invalid();
  return bytes;
}

/** Private additive adapter; not a public route, not yet exported by the Worker. */
export class IapApplicationAdmission {
  constructor(
    private readonly environment: string,
    private readonly password: PasswordAuthority,
    private readonly founder: FounderAuthority,
    private readonly key: CryptoKey,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private requireBoundary(origin: string): void {
    if (this.environment !== "staging" || origin !== IAP_STAGING_ORIGIN) denied();
    if (!this.key || this.key.extractable || this.key.type !== "secret"
      || this.key.algorithm.name !== "AES-GCM" || (this.key.algorithm as AesKeyAlgorithm).length !== 256
      || !this.key.usages.includes("encrypt") || !this.key.usages.includes("decrypt")) unavailable();
  }

  private async admit(principal: AccessPrincipal, passwordChangeRequired: boolean): Promise<void> {
    if (principal.externalProvider !== "local_password") denied();
    if (passwordChangeRequired) changeRequired();
    // This existing canonical check verifies active User and effective GLOBAL system Founder.
    // It does not imply IAP inherits the HO surface or any Team feature permission.
    await this.founder.authorizeFounderHo(principal);
  }

  private async seal(value: Capsule): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD },
      this.key, new TextEncoder().encode(JSON.stringify(value)));
    return "iap1." + b64(iv) + "." + b64(new Uint8Array(ciphertext));
  }

  private async open(session: string, allowExpired = false): Promise<Capsule> {
    if (typeof session !== "string" || session.length > 2048) invalid();
    try {
      const parts = session.split(".");
      if (parts.length !== 3 || parts[0] !== "iap1" || !parts[1] || !parts[2]) invalid();
      const iv = unb64(parts[1]), ciphertext = unb64(parts[2]);
      if (iv.length !== 12 || ciphertext.length < 17) invalid();
      const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(
        await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: AAD }, this.key, ciphertext)));
      if (typeof value !== "object" || value === null || !("token" in value) || !("expiry" in value)
        || typeof value.token !== "string" || value.token.length === 0 || value.token.length > 512
        || typeof value.expiry !== "number" || !Number.isSafeInteger(value.expiry)
        || (!allowExpired && value.expiry <= this.clock().getTime())) invalid();
      return { token: value.token, expiry: value.expiry };
    } catch { invalid(); }
  }

  private statusValue(principal: AccessPrincipal, expiry: number): SessionStatus {
    return { userId: principal.userId, email: principal.email, expiresAt: new Date(expiry).toISOString() };
  }

  async login(origin: string, input: { email: string; password: string }): Promise<SessionStatus & { session: string }> {
    this.requireBoundary(origin);
    // Founder credentials must already exist in Core; IAP never bootstraps or recovers accounts.
    const result = await this.password.login(createRequestContext(this.environment), {
      loginIdentifier: input.email, password: input.password,
    });
    try {
      await this.admit(result.principal, result.passwordChangeRequired);
      const expiry = Math.min(Date.parse(result.expiresAt), this.clock().getTime() + MAX_AGE_MS);
      if (!Number.isSafeInteger(expiry) || expiry <= this.clock().getTime()) invalid();
      const session = await this.seal({ token: result.token, expiry });
      return { ...this.statusValue(result.principal, expiry), session };
    } catch (error) {
      // Revoke only the newly issued canonical session; no auth material escapes on denial.
      await this.password.revoke(result.token);
      throw error;
    }
  }

  async status(origin: string, session: string): Promise<SessionStatus> {
    this.requireBoundary(origin);
    const value = await this.open(session);
    // Read-only canonical status, not resolve(): no per-request session touch/write.
    const state = await this.password.status(value.token);
    await this.admit(state.principal, state.passwordChangeRequired);
    return this.statusValue(state.principal, value.expiry);
  }

  async logout(origin: string, session: string): Promise<{ revoked: true }> {
    this.requireBoundary(origin);
    const value = await this.open(session, true);
    // Revoke even if IAP admission or password status has changed since login.
    await this.password.revoke(value.token);
    return { revoked: true };
  }
}
