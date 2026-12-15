import { GreenfieldGuardedEntrypoint } from "../../app/greenfield-ingress-hold";
import { IapApplicationAdmission, IAP_STAGING_ORIGIN } from "../../modules/access-control/application/iap-application-admission";
import { StaffPasswordService } from "../../modules/access-control/application/staff-password-service";
import { AccessService } from "../../modules/access-control/application/access-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";

type IapEnv = Pick<Env, "DB" | "APP_ENV" | "STAFF_PASSWORD_PEPPER"> & {
  IAP_SESSION_ENVELOPE_KEY?: string;
};
type Failure = { ok: false; code: "invalid" | "denied" | "change" | "rate" | "unavailable" };
type Success<T> = { ok: true; value: T };
type Reply<T> = Success<T> | Failure;
const invalid = (): Failure => ({ ok: false, code: "invalid" });
const unavailable = (): Failure => ({ ok: false, code: "unavailable" });

function exactRecord(input: unknown, keys: string[]): input is Record<string, unknown> {
  return !!input && typeof input === "object" && !Array.isArray(input)
    && Object.keys(input).length === keys.length
    && keys.every(k => Object.prototype.hasOwnProperty.call(input, k));
}

function classify(error: unknown): Failure {
  if (!(error instanceof DomainError)) return unavailable();
  switch (error.code) {
    case ErrorCode.AccessStaffPasswordInvalidCredentials:
    case ErrorCode.AccessStaffPasswordSessionInvalid: return invalid();
    case ErrorCode.AccessStaffPasswordChangeRequired: return { ok: false, code: "change" };
    case ErrorCode.AccessPermissionDenied:
    case ErrorCode.AccessSurfaceDenied: return { ok: false, code: "denied" };
    case ErrorCode.AccessStaffPasswordLocked: return { ok: false, code: "rate" };
    default: return unavailable();
  }
}

export async function iapAdmissionForEnv(env: IapEnv): Promise<IapApplicationAdmission | null> {
  // Only the dedicated staging service may issue application sessions. No bootstrap/recovery.
  if (env.APP_ENV !== "staging" || !env.STAFF_PASSWORD_PEPPER) return null;
  const secret = env.IAP_SESSION_ENVELOPE_KEY;
  if (typeof secret !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(secret)) return null;
  try {
    const bytes = Uint8Array.from(atob(secret.replace(/-/g, "+").replace(/_/g, "/") + "="), c => c.charCodeAt(0));
    const canonical = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    if (bytes.length !== 32 || canonical !== secret) return null;
    const key = await crypto.subtle.importKey("raw", bytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    bytes.fill(0);
    return new IapApplicationAdmission(env.APP_ENV, new StaffPasswordService(env.DB, env.STAFF_PASSWORD_PEPPER), new AccessService(env.DB), key);
  } catch { return null; }
}

/** Narrow private RPC. Error details and raw Core session material never leave Core. */
export class IapAdmissionRpc {
  constructor(private readonly resolve: () => Promise<IapApplicationAdmission | null>) {}

  private async run<T>(op: (app: IapApplicationAdmission) => Promise<T>): Promise<Reply<T>> {
    try { const app = await this.resolve(); return app ? { ok: true, value: await op(app) } : unavailable(); }
    catch (error) { return classify(error); }
  }

  async login(input: unknown) {
    if (!exactRecord(input, ["origin", "email", "password"]) || input.origin !== IAP_STAGING_ORIGIN
        || typeof input.email !== "string" || input.email.length < 3 || input.email.length > 128
        || typeof input.password !== "string" || !input.password.length || input.password.length > 256) return invalid();
    const { origin, email, password } = input;
    return this.run(app => app.login(origin, { email, password }));
  }
  async status(input: unknown) {
    if (!exactRecord(input, ["origin", "session"]) || input.origin !== IAP_STAGING_ORIGIN
        || typeof input.session !== "string" || !input.session.length || input.session.length > 2048) return invalid();
    const { origin, session } = input;
    return this.run(app => app.status(origin, session));
  }
  async logout(input: unknown) {
    if (!exactRecord(input, ["origin", "session"]) || input.origin !== IAP_STAGING_ORIGIN
        || typeof input.session !== "string" || !input.session.length || input.session.length > 2048) return invalid();
    const { origin, session } = input;
    return this.run(app => app.logout(origin, session));
  }
}

/** Private named entrypoint, Staging only, no public fetch. No runtime binding or key is admitted by source export. */
export class IapApplicationControlPlane extends GreenfieldGuardedEntrypoint {
  private rpc() { return new IapAdmissionRpc(() => iapAdmissionForEnv(this.env as IapEnv)); }
  async login(input: unknown) { return this.rpc().login(input); }
  async status(input: unknown) { return this.rpc().status(input); }
  async logout(input: unknown) { return this.rpc().logout(input); }
}
