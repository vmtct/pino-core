import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { AccessPrincipal } from "../domain/types";
import type { AccessService } from "./access-service";
import { StaffMemberService } from "../../workforce/application/staff-member-service";
import { readStaffPinCredentialStateCompat, staffPinRotationSchemaAvailable } from "./staff-pin-schema";

const ITERATIONS = 100_000;
const MAX_FAILURES = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const SESSION_MS = 12 * 60 * 60 * 1000;

export type StaffPinCredentialState = "ROTATION_REQUIRED" | "ACTIVE";
export type StaffPinStatusState = "NOT_CONFIGURED" | StaffPinCredentialState;

interface CredentialRow {
  user_id: string;
  login_identifier: string;
  pin_hash: string;
  pin_salt: string;
  pepper_version: number;
  failed_attempt_count: number;
  locked_until: string | null;
  version: number;
  user_status: string;
  staff_member_id: string | null;
  credential_state?: StaffPinCredentialState;
  bootstrap_issued_at?: string | null;
  activated_at?: string | null;
}

interface SessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  revoked_at: string | null;
  login_identifier: string;
  user_status: string;
  staff_member_id: string | null;
}

export async function deriveBootstrapStaffPin(
  userId: CanonicalId<"access_user">,
  idempotencyKey: string,
  pepper: string,
): Promise<string> {
  if (pepper.length < 32) configurationUnavailable();
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pepper),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = new Uint8Array(await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`workforce-bootstrap-pin:${userId}:${idempotencyKey}`),
  ));
  const value = ((digest[0]! << 24) | (digest[1]! << 16) | (digest[2]! << 8) | digest[3]!) >>> 0;
  return String(value % 1_000_000).padStart(6, "0");
}

export async function prepareNewStaffPinCredential(
  db: D1Database,
  userId: CanonicalId<"access_user">,
  loginIdentifier: string,
  pin: string,
  pepper: string,
  at: string,
  credentialState: StaffPinCredentialState = "ACTIVE",
) {
  if (pepper.length < 32) configurationUnavailable();
  const normalized = loginIdentifier.trim().toLowerCase();
  const normalizedPin = validPin(pin);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(userId, normalizedPin, pepper, salt);
  const bootstrapIssuedAt = credentialState === "ROTATION_REQUIRED" ? at : null;
  const activatedAt = credentialState === "ACTIVE" ? at : null;
  const rotationSchema = await staffPinRotationSchemaAvailable(db);
  if (credentialState === "ROTATION_REQUIRED" && !rotationSchema) configurationUnavailable();
  const statement = rotationSchema
    ? db.prepare(`INSERT INTO access_staff_pin_credentials(
      user_id,login_identifier,pin_hash,pin_salt,pepper_version,failed_attempt_count,locked_until,configured_at,updated_at,version,credential_state,bootstrap_issued_at,activated_at
    ) VALUES(?,?,?,?,1,0,NULL,?,?,1,?,?,?)`).bind(
      userId, normalized, base64url(hash), base64url(salt), at, at, credentialState, bootstrapIssuedAt, activatedAt,
    )
    : db.prepare(`INSERT INTO access_staff_pin_credentials(
      user_id,login_identifier,pin_hash,pin_salt,pepper_version,failed_attempt_count,locked_until,configured_at,updated_at,version
    ) VALUES(?,?,?,?,1,0,NULL,?,?,1)`).bind(userId, normalized, base64url(hash), base64url(salt), at, at);
  return { statement, loginIdentifierHash: await sha256(normalized) };
}

export async function prepareStaffPinResetCredential(
  db: D1Database,
  userId: CanonicalId<"access_user">,
  loginIdentifier: string,
  pin: string,
  pepper: string,
  at: string,
): Promise<{ statements: D1PreparedStatement[]; loginIdentifierHash: string; credentialVersion: number }> {
  if (pepper.length < 32 || !(await staffPinRotationSchemaAvailable(db))) configurationUnavailable();
  const normalized = loginIdentifier.trim().toLowerCase();
  const normalizedPin = validPin(pin);
  const current = await db.prepare(`SELECT version FROM access_staff_pin_credentials WHERE user_id=?`)
    .bind(userId).first<{ version: number }>();
  if (!current) notConfigured();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const encodedHash = base64url(await derive(userId, normalizedPin, pepper, salt));
  const encodedSalt = base64url(salt);
  const credentialVersion = current.version + 1;
  const credentialUpdate = db.prepare(`UPDATE access_staff_pin_credentials SET
    login_identifier=?,pin_hash=?,pin_salt=?,pepper_version=1,failed_attempt_count=0,locked_until=NULL,
    configured_at=?,updated_at=?,version=version+1,credential_state='ROTATION_REQUIRED',bootstrap_issued_at=?,activated_at=NULL
    WHERE user_id=? AND version=? AND NOT EXISTS (
      SELECT 1 FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id
      WHERE a.user_id=? AND a.status='active' AND r.status='active' AND r.role_key='founder'
        AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
        AND julianday(a.effective_from)<=julianday('now') AND (a.effective_until IS NULL OR julianday(a.effective_until)>julianday('now'))
    )`).bind(normalized, encodedHash, encodedSalt, at, at, at, userId, current.version, userId);
  const commitGuard = prepareCredentialStateGuard(db, userId, credentialVersion, encodedHash, true, "ROTATION_REQUIRED");
  const revokeSessions = db.prepare(`UPDATE access_staff_pin_sessions SET revoked_at=?,revocation_reason='Staff PIN reset',version=version+1 WHERE user_id=? AND revoked_at IS NULL`)
    .bind(at, userId);
  return { statements: [credentialUpdate, commitGuard, revokeSessions], loginIdentifierHash: await sha256(normalized), credentialVersion };
}

export class StaffPinService {
  constructor(
    private readonly db: D1Database,
    private readonly pepper: string,
    private readonly clock: () => Date = () => new Date(),
    private readonly writer: AtomicWriter = new D1AtomicWriter(db),
  ) {
    if (pepper.length < 32) configurationUnavailable();
  }

  async status(principal: AccessPrincipal): Promise<{
    userId: CanonicalId<"access_user">;
    staffMemberId: CanonicalId<"staff_member">;
    loginIdentifier: string;
    state: StaffPinStatusState;
  }> {
    if (principal.externalProvider !== "cloudflare_access" || !principal.staffMemberId) staffIdentityRequired();
    await new StaffMemberService(this.db).requireStatus(principal.staffMemberId, "active");
    const row = await this.db.prepare(`SELECT login_identifier FROM access_staff_pin_credentials WHERE user_id=?`)
      .bind(principal.userId).first<{ login_identifier: string }>();
    const credentialState = await readStaffPinCredentialStateCompat(this.db, principal.userId);
    return {
      userId: principal.userId,
      staffMemberId: principal.staffMemberId,
      loginIdentifier: row?.login_identifier ?? principal.email.trim().toLowerCase(),
      state: credentialState ?? "NOT_CONFIGURED",
    };
  }

  async rotateOwn(
    context: RequestContext,
    principal: AccessPrincipal,
    input: { currentPin: string; pin: string },
  ): Promise<{ userId: CanonicalId<"access_user">; loginIdentifier: string; state: "ACTIVE"; version: number }> {
    if (principal.externalProvider !== "cloudflare_access" || !principal.staffMemberId) staffIdentityRequired();
    await new StaffMemberService(this.db).requireStatus(principal.staffMemberId, "active");
    const row = await this.credentialByUser(principal.userId);
    if (!row) notConfigured();
    const currentPin = validPin(input.currentPin);
    const pin = validPin(input.pin);
    const currentMatches = constantTime(
      await derive(principal.userId, currentPin, this.pepper, fromBase64url(row.pin_salt)),
      fromBase64url(row.pin_hash),
    );
    if (!currentMatches) invalidCredentials();
    if (pin === currentPin) samePin();

    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await derive(principal.userId, pin, this.pepper, salt);
    const encodedHash = base64url(hash);
    const encodedSalt = base64url(salt);
    const at = this.clock().toISOString();
    const version = row.version + 1;
    const rotationSchema = await staffPinRotationSchemaAvailable(this.db);
    const action = row.credential_state === "ROTATION_REQUIRED" ? "ACCESS_STAFF_PIN_ROTATED" : "ACCESS_STAFF_PIN_CHANGED_SELF";
    const credentialUpdate = rotationSchema
      ? this.db.prepare(`UPDATE access_staff_pin_credentials SET
        pin_hash=?,pin_salt=?,failed_attempt_count=0,locked_until=NULL,updated_at=?,version=version+1,credential_state='ACTIVE',activated_at=?
        WHERE user_id=? AND version=?`).bind(encodedHash, encodedSalt, at, at, principal.userId, row.version)
      : this.db.prepare(`UPDATE access_staff_pin_credentials SET
        pin_hash=?,pin_salt=?,failed_attempt_count=0,locked_until=NULL,updated_at=?,version=version+1
        WHERE user_id=? AND version=?`).bind(encodedHash, encodedSalt, at, principal.userId, row.version);
    const credentialGuard = prepareCredentialStateGuard(this.db, principal.userId, version, encodedHash, rotationSchema, "ACTIVE");
    const event = createAuditEvent(
      context,
      action,
      "access_user",
      principal.userId,
      { loginIdentifierHash: await sha256(row.login_identifier), credentialVersion: version },
      { type: "user", id: principal.userId },
      at,
    );
    try {
      await this.writer.commit([credentialUpdate, credentialGuard,
        this.db.prepare(`UPDATE access_staff_pin_sessions SET revoked_at=?,revocation_reason='PIN credential changed',version=version+1 WHERE user_id=? AND revoked_at IS NULL`).bind(at, principal.userId),
        new AuditRepository(this.db).prepareAppend(event),
      ]);
    } catch (cause) {
      if (credentialGuardRejected(cause)) invalidCredentials();
      throw cause;
    }
    return { userId: principal.userId, loginIdentifier: row.login_identifier, state: "ACTIVE", version };
  }

  async configure(
    context: RequestContext,
    access: AccessService,
    principal: AccessPrincipal,
    input: { userId: CanonicalId<"access_user">; pin: string },
  ): Promise<{ userId: CanonicalId<"access_user">; loginIdentifier: string; version: number }> {
    await access.authorize(principal, "access.user.manage", {});
    const pin = validPin(input.pin);
    const target = await this.db.prepare(`SELECT u.id,u.status,u.staff_member_id,e.normalized_email FROM access_users u
      JOIN access_user_external_identities e ON e.user_id=u.id AND e.provider='cloudflare_access' WHERE u.id=?`)
      .bind(input.userId).first<{ id: string; status: string; staff_member_id: string | null; normalized_email: string }>();
    if (!target || target.status !== "active" || !target.staff_member_id) invalidCredentials();
    await new StaffMemberService(this.db).requireStatus(parseCanonicalId<"staff_member">(target.staff_member_id), "active");
    const loginIdentifier = target.normalized_email.trim().toLowerCase();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await derive(input.userId, pin, this.pepper, salt);
    const at = this.clock().toISOString();
    const current = await this.db.prepare(`SELECT version FROM access_staff_pin_credentials WHERE user_id=?`)
      .bind(input.userId).first<{ version: number }>();
    const version = (current?.version ?? 0) + 1;
    const rotationSchema = await staffPinRotationSchemaAvailable(this.db);
    const credentialUpsert = rotationSchema
      ? this.db.prepare(`INSERT INTO access_staff_pin_credentials(
        user_id,login_identifier,pin_hash,pin_salt,pepper_version,failed_attempt_count,locked_until,configured_at,updated_at,version,credential_state,bootstrap_issued_at,activated_at
      ) VALUES(?,?,?,?,1,0,NULL,?,?,1,'ACTIVE',NULL,?)
      ON CONFLICT(user_id) DO UPDATE SET
        login_identifier=excluded.login_identifier,pin_hash=excluded.pin_hash,pin_salt=excluded.pin_salt,pepper_version=1,failed_attempt_count=0,locked_until=NULL,
        configured_at=excluded.configured_at,updated_at=excluded.updated_at,version=access_staff_pin_credentials.version+1,credential_state='ACTIVE',bootstrap_issued_at=NULL,activated_at=excluded.activated_at`)
        .bind(input.userId, loginIdentifier, base64url(hash), base64url(salt), at, at, at)
      : this.db.prepare(`INSERT INTO access_staff_pin_credentials(
        user_id,login_identifier,pin_hash,pin_salt,pepper_version,failed_attempt_count,locked_until,configured_at,updated_at,version
      ) VALUES(?,?,?,?,1,0,NULL,?,?,1)
      ON CONFLICT(user_id) DO UPDATE SET
        login_identifier=excluded.login_identifier,pin_hash=excluded.pin_hash,pin_salt=excluded.pin_salt,pepper_version=1,failed_attempt_count=0,locked_until=NULL,
        configured_at=excluded.configured_at,updated_at=excluded.updated_at,version=access_staff_pin_credentials.version+1`)
        .bind(input.userId, loginIdentifier, base64url(hash), base64url(salt), at, at);
    const event = createAuditEvent(
      context,
      "ACCESS_STAFF_PIN_CONFIGURED",
      "access_user",
      input.userId,
      { loginIdentifierHash: await sha256(loginIdentifier), credentialVersion: version },
      { type: "user", id: principal.userId },
      at,
    );
    await new D1AtomicWriter(this.db).commit([
      credentialUpsert,
      this.db.prepare(`UPDATE access_staff_pin_sessions SET revoked_at=?,revocation_reason='PIN credential changed',version=version+1 WHERE user_id=? AND revoked_at IS NULL`)
        .bind(at, input.userId),
      new AuditRepository(this.db).prepareAppend(event),
    ]);
    return { userId: input.userId, loginIdentifier, version };
  }

  async login(
    context: RequestContext,
    input: { loginIdentifier: string; pin: string },
  ): Promise<{ token: string; expiresAt: string; principal: AccessPrincipal }> {
    const loginIdentifier = input.loginIdentifier.trim().toLowerCase();
    const pin = /^\d{6}$/.test(input.pin) ? input.pin : "000000";
    const at = this.clock().toISOString();
    const row = await this.credential(loginIdentifier);
    const salt = row ? fromBase64url(row.pin_salt) : new Uint8Array(16);
    const userId = row?.user_id ?? "00000000-0000-7000-8000-000000000000";
    const candidate = await derive(userId, pin, this.pepper, salt);
    const matches = !!row && constantTime(candidate, fromBase64url(row.pin_hash));
    if (!row || !/^\d{6}$/.test(input.pin) || row.user_status !== "active" || !row.staff_member_id || row.pepper_version !== 1 || !matches) {
      if (row) await this.failure(row, at);
      invalidCredentials();
    }
    if (row.locked_until && row.locked_until > at) locked();
    if ((row.credential_state ?? "ACTIVE") === "ROTATION_REQUIRED") rotationRequired();
    await new StaffMemberService(this.db).requireStatus(parseCanonicalId<"staff_member">(row.staff_member_id), "active");
    const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const tokenHash = await sha256(token);
    const sessionId = createCanonicalId<"staff_pin_session">();
    const expiresAt = new Date(Date.parse(at) + SESSION_MS).toISOString();
    const principal = toPrincipal(row);
    const rotationSchema = await staffPinRotationSchemaAvailable(this.db);
    const credentialGuard = prepareCredentialStateGuard(this.db, row.user_id, row.version, row.pin_hash, rotationSchema, "ACTIVE");
    try {
      await this.writer.commit([
      this.db.prepare(`UPDATE access_staff_pin_credentials SET failed_attempt_count=0,locked_until=NULL,updated_at=? WHERE user_id=? AND version=?`)
        .bind(at, row.user_id, row.version),
      this.db.prepare(`INSERT INTO access_staff_pin_sessions(id,user_id,token_hash,issued_at,expires_at,last_used_at,revoked_at,revocation_reason,created_at,version) VALUES(?,?,?,?,?,?,NULL,NULL,?,1)`)
        .bind(sessionId, row.user_id, tokenHash, at, expiresAt, at, at),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(
        context,
        "ACCESS_STAFF_PIN_LOGIN_SUCCEEDED",
        "access_user",
        parseCanonicalId<"access_user">(row.user_id),
        { sessionId, expiresAt },
        { type: "user", id: parseCanonicalId<"access_user">(row.user_id) },
        at,
      )),
        credentialGuard,
      ]);
    } catch (cause) {
      if (credentialGuardRejected(cause)) invalidCredentials();
      throw cause;
    }
    return { token, expiresAt, principal };
  }

  async resolve(token: string): Promise<AccessPrincipal> {
    if (!token) sessionInvalid();
    const tokenHash = await sha256(token);
    const at = this.clock().toISOString();
    const row = await this.db.prepare(`SELECT s.id,s.user_id,s.token_hash,s.expires_at,s.revoked_at,c.login_identifier,u.status user_status,u.staff_member_id
      FROM access_staff_pin_sessions s JOIN access_staff_pin_credentials c ON c.user_id=s.user_id JOIN access_users u ON u.id=s.user_id WHERE s.token_hash=?`)
      .bind(tokenHash).first<SessionRow>();
    if (!row || row.revoked_at || row.expires_at <= at || row.user_status !== "active" || !row.staff_member_id) sessionInvalid();
    if ((await readStaffPinCredentialStateCompat(this.db, row.user_id)) !== "ACTIVE") sessionInvalid();
    await new StaffMemberService(this.db).requireStatus(parseCanonicalId<"staff_member">(row.staff_member_id), "active");
    await this.db.prepare(`UPDATE access_staff_pin_sessions SET last_used_at=?,version=version+1 WHERE id=? AND revoked_at IS NULL AND expires_at>?`)
      .bind(at, row.id, at).run();
    return toPrincipal(row);
  }

  async revoke(token: string): Promise<void> {
    const hash = await sha256(token);
    const at = this.clock().toISOString();
    await this.db.prepare(`UPDATE access_staff_pin_sessions SET revoked_at=?,revocation_reason='Staff logout',version=version+1 WHERE token_hash=? AND revoked_at IS NULL`)
      .bind(at, hash).run();
  }

  private credential(login: string) {
    return this.db.prepare(`SELECT c.*,u.status user_status,u.staff_member_id FROM access_staff_pin_credentials c JOIN access_users u ON u.id=c.user_id WHERE c.login_identifier=?`)
      .bind(login).first<CredentialRow>();
  }

  private credentialByUser(userId: CanonicalId<"access_user">) {
    return this.db.prepare(`SELECT c.*,u.status user_status,u.staff_member_id FROM access_staff_pin_credentials c JOIN access_users u ON u.id=c.user_id WHERE c.user_id=?`)
      .bind(userId).first<CredentialRow>();
  }

  private async failure(row: CredentialRow, at: string) {
    if (row.locked_until && row.locked_until > at) return;
    const next = Math.min(row.failed_attempt_count + 1, MAX_FAILURES);
    const until = next === MAX_FAILURES ? new Date(Date.parse(at) + LOCKOUT_MS).toISOString() : null;
    await this.db.prepare(`UPDATE access_staff_pin_credentials SET failed_attempt_count=?,locked_until=?,updated_at=?,version=version+1 WHERE user_id=? AND version=?`)
      .bind(next, until, at, row.user_id, row.version).run();
  }
}

function prepareCredentialStateGuard(db: D1Database, userId: string, expectedVersion: number, expectedPinHash: string, rotationSchema: boolean, expectedState: StaffPinCredentialState): D1PreparedStatement {
  const predicate = rotationSchema ? "user_id=? AND version=? AND pin_hash=? AND credential_state=?" : "user_id=? AND version=? AND pin_hash=?";
  const statement = db.prepare(`UPDATE access_staff_pin_credentials SET pepper_version=2 WHERE user_id=? AND NOT EXISTS (SELECT 1 FROM access_staff_pin_credentials WHERE ${predicate})`);
  return rotationSchema ? statement.bind(userId, userId, expectedVersion, expectedPinHash, expectedState) : statement.bind(userId, userId, expectedVersion, expectedPinHash);
}
function credentialGuardRejected(cause: unknown): boolean {
  const message = String(cause).toLowerCase();
  return message.includes("pepper_version");
}

function toPrincipal(row: { user_id: string; staff_member_id: string | null; login_identifier: string }): AccessPrincipal {
  if (!row.staff_member_id) sessionInvalid();
  return {
    userId: parseCanonicalId<"access_user">(row.user_id),
    staffMemberId: parseCanonicalId<"staff_member">(row.staff_member_id),
    externalProvider: "staff_pin",
    externalSubject: `staff-pin:${row.user_id}`,
    email: row.login_identifier,
  };
}

function validPin(value: string) {
  if (!/^\d{6}$/.test(value)) {
    throw new DomainError({ code: ErrorCode.InvalidInput, message: "Staff PIN must contain exactly six digits", category: "validation", httpStatus: 400 });
  }
  return value;
}

async function derive(userId: string, pin: string, pepper: string, salt: Uint8Array) {
  const keyMaterial = await crypto.subtle.importKey("raw", new TextEncoder().encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const peppered = await crypto.subtle.sign("HMAC", keyMaterial, new TextEncoder().encode(`${userId}:${pin}`));
  const key = await crypto.subtle.importKey("raw", peppered, "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt).buffer, iterations: ITERATIONS }, key, 256));
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

function fromBase64url(value: string) {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - value.length % 4) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function constantTime(a: Uint8Array, b: Uint8Array) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i % a.length] ?? 0) ^ (b[i % b.length] ?? 0);
  return diff === 0;
}

function invalidCredentials(): never {
  throw new DomainError({ code: ErrorCode.AccessStaffPinInvalidCredentials, message: "Login identifier or PIN is invalid", category: "unauthorized", httpStatus: 401 });
}
function locked(): never {
  throw new DomainError({ code: ErrorCode.AccessStaffPinLocked, message: "Staff PIN login is temporarily locked", category: "forbidden", httpStatus: 423 });
}
function rotationRequired(): never {
  throw new DomainError({ code: ErrorCode.AccessStaffPinRotationRequired, message: "Staff PIN must be changed after Cloudflare Access login", category: "forbidden", httpStatus: 428 });
}
function notConfigured(): never {
  throw new DomainError({ code: ErrorCode.AccessStaffPinNotConfigured, message: "Staff PIN is not configured", category: "conflict", httpStatus: 409 });
}
function samePin(): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message: "New Staff PIN must differ from the temporary PIN", category: "validation", httpStatus: 400 });
}
function staffIdentityRequired(): never {
  throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "A Cloudflare-authenticated Staff identity is required", category: "forbidden", httpStatus: 403 });
}
function sessionInvalid(): never {
  throw new DomainError({ code: ErrorCode.AccessStaffPinSessionInvalid, message: "Staff PIN session is invalid or expired", category: "unauthorized", httpStatus: 401 });
}
function configurationUnavailable(): never {
  throw new DomainError({ code: ErrorCode.AccessStaffPinConfigurationUnavailable, message: "Staff PIN authentication is unavailable", category: "infrastructure", httpStatus: 503 });
}
