import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter, type AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { AccessPrincipal } from "../domain/types";

const ITERATIONS = 100_000;
const MAX_FAILURES = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

export interface FreshStaffPasswordVerification {
  userId: CanonicalId<"access_user">;
  verifiedAt: string;
  proofRef: string;
}

export interface PreparedStaffPasswordMaterial {
  loginIdentifier: string;
  passwordHash: string;
  passwordSalt: string;
  kdf: "PBKDF2_SHA256";
  iterations: number;
  pepperVersion: 1;
}

interface CredentialRow {
  user_id: string;
  login_identifier: string;
  password_hash: string;
  password_salt: string;
  kdf: "PBKDF2_SHA256";
  iterations: number;
  pepper_version: number;
  failed_attempt_count: number;
  locked_until: string | null;
  version: number;
  password_change_required: number;
  user_status: string;
  staff_member_id: string | null;
}
interface SessionRow {
  id: string;
  user_id: string;
  expires_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  version: number;
  login_identifier: string;
  password_change_required: number;
  user_status: string;
  staff_member_id: string | null;
}

export async function prepareStaffPasswordMaterial(
  loginIdentifier: string,
  password: string,
  pepper: string,
): Promise<PreparedStaffPasswordMaterial> {
  requirePepper(pepper);
  const normalized = normalizeLoginIdentifier(loginIdentifier);
  const normalizedPassword = validPassword(password);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePassword(normalizedPassword, pepper, salt, ITERATIONS);
  return {
    loginIdentifier: normalized,
    passwordHash: base64url(hash),
    passwordSalt: base64url(salt),
    kdf: "PBKDF2_SHA256",
    iterations: ITERATIONS,
    pepperVersion: 1,
  };
}

export function prepareNewStaffPasswordCredential(
  db: D1Database,
  userId: CanonicalId<"access_user">,
  material: PreparedStaffPasswordMaterial,
  at: string,
): D1PreparedStatement {
  validateMaterial(material);
  return db.prepare(`INSERT INTO access_staff_password_credentials(
    user_id,login_identifier,password_hash,password_salt,kdf,iterations,pepper_version,
    failed_attempt_count,locked_until,configured_at,updated_at,version
  ) VALUES(?,?,?,?,?,?,1,0,NULL,?,?,1)`).bind(
    userId, material.loginIdentifier, material.passwordHash, material.passwordSalt,
    material.kdf, material.iterations, at, at,
  );
}

export function generateTemporaryStaffPassword(): string {
  return `Pino-${base64url(crypto.getRandomValues(new Uint8Array(18)))}`;
}

export async function prepareStaffPasswordResetCredential(
  db: D1Database,
  userId: CanonicalId<"access_user">,
  loginIdentifier: string,
  pepper: string,
  at: string,
  expectedVersion: number,
  expectedHash: string,
  guard: {
    staffMemberId: CanonicalId<"staff_member">;
    protectFounder: boolean;
  },
): Promise<{ temporaryPassword: string; credentialVersion: number; loginIdentifierHash: string; statements: D1PreparedStatement[] }> {
  const temporaryPassword = generateTemporaryStaffPassword();
  const material = await prepareStaffPasswordMaterial(loginIdentifier, temporaryPassword, pepper);
  const credentialVersion = expectedVersion + 1;
  return {
    temporaryPassword,
    credentialVersion,
    loginIdentifierHash: await sha256(material.loginIdentifier),
    statements: [
      db.prepare(`UPDATE access_staff_password_credentials
        SET password_hash=?,password_salt=?,kdf=?,iterations=?,pepper_version=1,
            failed_attempt_count=0,locked_until=NULL,password_change_required=1,updated_at=?,version=?
        WHERE user_id=? AND version=? AND password_hash=?
          AND EXISTS (
            SELECT 1 FROM access_users u
            WHERE u.id=? AND u.status='active' AND u.staff_member_id=?
          )
          AND (
            ?=0 OR NOT EXISTS (
              SELECT 1
              FROM access_role_assignments a
              JOIN access_roles r ON r.id=a.role_id
              WHERE a.user_id=? AND a.status='active' AND r.status='active' AND r.role_key='founder'
                AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
                AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?)
            )
          )`)
        .bind(
          material.passwordHash, material.passwordSalt, material.kdf, material.iterations,
          at, credentialVersion, userId, expectedVersion, expectedHash,
          userId, guard.staffMemberId,
          guard.protectFounder ? 1 : 0, userId, at, at,
        ),
      prepareCredentialGuard(db, userId, credentialVersion, material.passwordHash),
      db.prepare(`UPDATE access_staff_sessions
        SET revoked_at=?,revocation_reason='Administrative password reset',version=version+1
        WHERE user_id=? AND revoked_at IS NULL`).bind(at, userId),
    ],
  };
}

export class StaffPasswordService {
  constructor(
    private readonly db: D1Database,
    private readonly pepper: string,
    private readonly clock: () => Date = () => new Date(),
    private readonly writer: AtomicWriter = new D1AtomicWriter(db),
  ) {
    requirePepper(pepper);
  }

  async establishFromExternalIdentity(
    context: RequestContext,
    principal: AccessPrincipal,
    password: string,
    staffProof: { staffMemberId: CanonicalId<"staff_member">; active: boolean },
  ): Promise<{ state: "CREATED" | "ALREADY_CONFIGURED"; loginIdentifier: string }> {
    if (principal.externalProvider !== "cloudflare_access" || !principal.staffMemberId) transitionDenied();
    if (staffProof.staffMemberId !== principal.staffMemberId || !staffProof.active) transitionDenied();

    const loginIdentifier = normalizeLoginIdentifier(principal.email);
    const existing = await this.db.prepare(`SELECT user_id FROM access_staff_password_credentials WHERE user_id=? OR login_identifier=? LIMIT 1`)
      .bind(principal.userId, loginIdentifier).first<{ user_id: string }>();
    if (existing) {
      if (existing.user_id !== principal.userId) transitionConflict();
      return { state: "ALREADY_CONFIGURED", loginIdentifier };
    }

    const material = await prepareStaffPasswordMaterial(loginIdentifier, password, this.pepper);
    const at = this.clock().toISOString();
    try {
      await this.writer.commit([
        prepareNewStaffPasswordCredential(this.db, principal.userId, material, at),
        new AuditRepository(this.db).prepareAppend(createAuditEvent(
          context,
          "ACCESS_STAFF_PASSWORD_TRANSITION_CONFIGURED",
          "access_user",
          principal.userId,
          { source: "cloudflare_access_cutover" },
          { type: "user", id: principal.userId },
          at,
        )),
      ]);
    } catch (cause) {
      const raced = await this.db.prepare(`SELECT user_id FROM access_staff_password_credentials WHERE user_id=? OR login_identifier=? LIMIT 1`)
        .bind(principal.userId, loginIdentifier).first<{ user_id: string }>();
      if (raced?.user_id === principal.userId) return { state: "ALREADY_CONFIGURED", loginIdentifier };
      if (raced) transitionConflict();
      throw cause;
    }
    return { state: "CREATED", loginIdentifier };
  }

  async login(
    context: RequestContext,
    input: { loginIdentifier: string; password: string },
  ): Promise<{ token: string; expiresAt: string; principal: AccessPrincipal; passwordChangeRequired: boolean }> {
    const loginIdentifier = safeLoginIdentifier(input.loginIdentifier);
    const password = safePassword(input.password);
    const at = this.clock().toISOString();
    const row = await this.credential(loginIdentifier);
    const salt = row ? fromBase64url(row.password_salt) : new Uint8Array(16);
    const candidate = await derivePassword(password, this.pepper, salt, ITERATIONS);
    const matches = !!row && row.kdf === "PBKDF2_SHA256" && row.iterations === ITERATIONS && row.pepper_version === 1
      && constantTime(candidate, fromBase64url(row.password_hash));

    if (!row || row.user_status !== "active" || !matches) {
      if (row) await this.failure(row, at);
      invalidCredentials();
    }
    if (row.locked_until && row.locked_until > at) locked();

    const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const tokenHash = await sha256(token);
    const sessionId = createCanonicalId<"staff_session">();
    const expiresAt = new Date(Date.parse(at) + SESSION_MS).toISOString();
    const principal = toPrincipal(row);
    const guard = prepareCredentialGuard(this.db, row.user_id, row.version, row.password_hash);

    try {
      await this.writer.commit([
        this.db.prepare(`UPDATE access_staff_password_credentials
          SET failed_attempt_count=0,locked_until=NULL,updated_at=?
          WHERE user_id=? AND version=?`).bind(at, row.user_id, row.version),
        this.db.prepare(`INSERT INTO access_staff_sessions(
          id,user_id,token_hash,authentication_method,issued_at,expires_at,last_used_at,
          revoked_at,revocation_reason,created_at,version
        ) VALUES(?,?,?,'PASSWORD',?,?,?,NULL,NULL,?,1)`).bind(
          sessionId, row.user_id, tokenHash, at, expiresAt, at, at,
        ),
        new AuditRepository(this.db).prepareAppend(createAuditEvent(
          context, "ACCESS_STAFF_PASSWORD_LOGIN_SUCCEEDED", "access_user",
          parseCanonicalId<"access_user">(row.user_id), { sessionId, expiresAt },
          { type: "user", id: parseCanonicalId<"access_user">(row.user_id) }, at,
        )),
        guard,
      ]);
    } catch (cause) {
      if (credentialGuardRejected(cause)) invalidCredentials();
      throw cause;
    }
    return { token, expiresAt, principal, passwordChangeRequired: row.password_change_required === 1 };
  }

  async resolve(token: string): Promise<AccessPrincipal> {
    if (!token) sessionInvalid();
    const tokenHash = await sha256(token);
    const at = this.clock().toISOString();
    const row = await this.db.prepare(`SELECT
      s.id,s.user_id,s.expires_at,s.last_used_at,s.revoked_at,s.version,
      c.login_identifier,c.password_change_required,u.status user_status,u.staff_member_id
      FROM access_staff_sessions s
      JOIN access_staff_password_credentials c ON c.user_id=s.user_id
      JOIN access_users u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.authentication_method='PASSWORD'`)
      .bind(tokenHash).first<SessionRow>();
    if (!row || row.revoked_at || row.expires_at <= at || row.user_status !== "active") sessionInvalid();
    if (row.password_change_required === 1) passwordChangeRequired();

    // Throttle last_used_at writes (5 min window) so read-heavy BO requests do not
    // serialize into D1 write transactions or trigger CAS retry storms under concurrency.
    const lastUsedMs = row.last_used_at ? Date.parse(row.last_used_at) : NaN;
    const nowMs = Date.parse(at);
    const shouldTouch = !Number.isFinite(lastUsedMs) || (nowMs - lastUsedMs) >= 5 * 60 * 1000;
    if (!shouldTouch) return toPrincipal(row);

    const touched = await this.writer.commit([
      this.db.prepare(`UPDATE access_staff_sessions
        SET last_used_at=?,version=version+1
        WHERE id=? AND version=? AND revoked_at IS NULL AND expires_at>?`)
        .bind(at, row.id, row.version, at),
    ]);
    if (Number(touched[0]?.meta.changes ?? 0) !== 1) {
      const current = await this.db.prepare(`SELECT
        s.id,s.user_id,s.expires_at,s.last_used_at,s.revoked_at,s.version,
        c.login_identifier,c.password_change_required,u.status user_status,u.staff_member_id
        FROM access_staff_sessions s
        JOIN access_staff_password_credentials c ON c.user_id=s.user_id
        JOIN access_users u ON u.id=s.user_id
        WHERE s.id=? AND s.token_hash=? AND s.authentication_method='PASSWORD'`)
        .bind(row.id, tokenHash).first<SessionRow>();
      if (!current || current.revoked_at || current.expires_at <= at || current.user_status !== "active") sessionInvalid();
      if (current.password_change_required === 1) passwordChangeRequired();
      return toPrincipal(current);
    }
    return toPrincipal(row);
  }

  async status(token: string): Promise<{ principal: AccessPrincipal; passwordChangeRequired: boolean }> {
    if (!token) sessionInvalid();
    const tokenHash = await sha256(token);
    const at = this.clock().toISOString();
    const row = await this.db.prepare(`SELECT
      s.id,s.user_id,s.expires_at,s.revoked_at,s.version,
      c.login_identifier,c.password_change_required,u.status user_status,u.staff_member_id
      FROM access_staff_sessions s
      JOIN access_staff_password_credentials c ON c.user_id=s.user_id
      JOIN access_users u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.authentication_method='PASSWORD'`)
      .bind(tokenHash).first<SessionRow>();
    if (!row || row.revoked_at || row.expires_at <= at || row.user_status !== "active") sessionInvalid();
    return { principal: toPrincipal(row), passwordChangeRequired: row.password_change_required === 1 };
  }

  async changePassword(
    context: RequestContext,
    token: string,
    newPassword: string,
  ): Promise<{ token: string; expiresAt: string; principal: AccessPrincipal; passwordChangeRequired: false }> {
    if (!token) sessionInvalid();
    const tokenHash = await sha256(token);
    const at = this.clock().toISOString();
    const row = await this.db.prepare(`SELECT
      s.id,s.user_id,s.expires_at,s.revoked_at,s.version session_version,
      c.login_identifier,c.password_change_required,c.version credential_version,
      c.password_hash,c.password_salt,c.kdf,c.iterations,c.pepper_version,
      u.status user_status,u.staff_member_id
      FROM access_staff_sessions s
      JOIN access_staff_password_credentials c ON c.user_id=s.user_id
      JOIN access_users u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.authentication_method='PASSWORD'`)
      .bind(tokenHash).first<{
        id:string; user_id:string; expires_at:string; revoked_at:string|null; session_version:number;
        login_identifier:string; password_change_required:number; credential_version:number;
        password_hash:string; password_salt:string; kdf:string; iterations:number; pepper_version:number;
        user_status:string; staff_member_id:string|null;
      }>();
    if (!row || row.revoked_at || row.expires_at <= at || row.user_status !== "active") sessionInvalid();
    if (row.password_change_required !== 1) passwordChangeNotRequired();
    if (row.kdf !== "PBKDF2_SHA256" || row.iterations !== ITERATIONS || row.pepper_version !== 1) configurationUnavailable();

    const normalizedPassword = validPassword(newPassword);
    const candidate = await derivePassword(normalizedPassword, this.pepper, fromBase64url(row.password_salt), ITERATIONS);
    if (constantTime(candidate, fromBase64url(row.password_hash))) invalidNewPassword();
    const material = await prepareStaffPasswordMaterial(row.login_identifier, normalizedPassword, this.pepper);
    const nextVersion = row.credential_version + 1;
    const nextToken = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const nextTokenHash = await sha256(nextToken);
    const sessionId = createCanonicalId<"staff_session">();
    const expiresAt = new Date(Date.parse(at) + SESSION_MS).toISOString();
    const principal = toPrincipal(row);
    try {
      await this.writer.commit([
        this.db.prepare(`UPDATE access_staff_password_credentials
          SET password_hash=?,password_salt=?,kdf=?,iterations=?,pepper_version=1,
              failed_attempt_count=0,locked_until=NULL,password_change_required=0,updated_at=?,version=?
          WHERE user_id=? AND version=? AND password_hash=? AND password_change_required=1
            AND EXISTS (
              SELECT 1 FROM access_users u
              WHERE u.id=? AND u.status='active' AND u.staff_member_id IS NOT NULL
            )
            AND EXISTS (
              SELECT 1 FROM access_staff_sessions s
              WHERE s.id=? AND s.user_id=? AND s.token_hash=? AND s.authentication_method='PASSWORD'
                AND s.version=? AND s.revoked_at IS NULL AND s.expires_at>?
            )`)
          .bind(
            material.passwordHash,material.passwordSalt,material.kdf,material.iterations,
            at,nextVersion,row.user_id,row.credential_version,row.password_hash,
            row.user_id,row.id,row.user_id,tokenHash,row.session_version,at,
          ),
        prepareCredentialGuard(this.db,row.user_id,nextVersion,material.passwordHash),
        this.db.prepare(`UPDATE access_staff_sessions
          SET revoked_at=?,revocation_reason='Password changed after reset',version=version+1
          WHERE user_id=? AND revoked_at IS NULL`).bind(at,row.user_id),
        this.db.prepare(`INSERT INTO access_staff_sessions(
          id,user_id,token_hash,authentication_method,issued_at,expires_at,last_used_at,
          revoked_at,revocation_reason,created_at,version
        ) VALUES(?,?,?,'PASSWORD',?,?,?,NULL,NULL,?,1)`).bind(sessionId,row.user_id,nextTokenHash,at,expiresAt,at,at),
        new AuditRepository(this.db).prepareAppend(createAuditEvent(
          context,"ACCESS_STAFF_PASSWORD_CHANGED","access_user",parseCanonicalId<"access_user">(row.user_id),
          { credentialVersion: nextVersion, sessionId },{ type:"user",id:parseCanonicalId<"access_user">(row.user_id) },at,
        )),
      ]);
    } catch (cause) {
      if (credentialGuardRejected(cause)) sessionInvalid();
      throw cause;
    }
    return { token: nextToken, expiresAt, principal, passwordChangeRequired: false };
  }

  async verifyCurrentPassword(
    context: RequestContext,
    principal: AccessPrincipal,
    password: string,
  ): Promise<FreshStaffPasswordVerification> {
    const at = this.clock().toISOString();
    const row = await this.credentialForUser(principal.userId);
    const candidate = await derivePassword(
      safePassword(password),
      this.pepper,
      row ? fromBase64url(row.password_salt) : new Uint8Array(16),
      ITERATIONS,
    );
    const matches = !!row && row.user_status === "active" && row.kdf === "PBKDF2_SHA256" && row.iterations === ITERATIONS && row.pepper_version === 1
      && constantTime(candidate, fromBase64url(row.password_hash));
    if (!row || !matches) {
      if (row) await this.failure(row, at);
      invalidCredentials();
    }
    if (row.locked_until && row.locked_until > at) locked();
    if (row.user_id !== principal.userId) invalidCredentials();

    const proofRef = `staff-password-verification:${createCanonicalId<"staff_password_verification">()}`;
    const audit = new AuditRepository(this.db).prepareAppend(createAuditEvent(
      context,
      "ACCESS_STAFF_PASSWORD_REVERIFIED",
      "access_user",
      principal.userId,
      { proofRef, verifiedAt: at },
      { type: "user", id: principal.userId },
      at,
    ));
    const guard = prepareCredentialGuard(this.db, row.user_id, row.version, row.password_hash);
    try {
      await this.writer.commit([
        this.db.prepare(`UPDATE access_staff_password_credentials
          SET failed_attempt_count=0,locked_until=NULL,updated_at=?
          WHERE user_id=? AND version=?`).bind(at, row.user_id, row.version),
        audit,
        guard,
      ]);
    } catch (cause) {
      if (credentialGuardRejected(cause)) invalidCredentials();
      throw cause;
    }
    return { userId: principal.userId, verifiedAt: at, proofRef };
  }

  async revoke(token: string): Promise<void> {
    if (!token) return;
    const at = this.clock().toISOString();
    const tokenHash = await sha256(token);
    await this.db.prepare(`UPDATE access_staff_sessions
      SET revoked_at=?,revocation_reason='Staff logout',version=version+1
      WHERE token_hash=? AND authentication_method='PASSWORD' AND revoked_at IS NULL`)
      .bind(at, tokenHash).run();
  }

  async revokeAllForUser(userId: CanonicalId<"access_user">, reason = "Password sessions revoked"): Promise<void> {
    const at = this.clock().toISOString();
    const normalizedReason = reason.trim().slice(0, 500) || "Password sessions revoked";
    await this.db.prepare(`UPDATE access_staff_sessions
      SET revoked_at=?,revocation_reason=?,version=version+1
      WHERE user_id=? AND revoked_at IS NULL`).bind(at, normalizedReason, userId).run();
  }

  private credential(loginIdentifier: string) {
    return this.db.prepare(`SELECT c.*,u.status user_status,u.staff_member_id
      FROM access_staff_password_credentials c
      JOIN access_users u ON u.id=c.user_id
      WHERE c.login_identifier=?`).bind(loginIdentifier).first<CredentialRow>();
  }

  private credentialForUser(userId: CanonicalId<"access_user">) {
    return this.db.prepare(`SELECT c.*,u.status user_status,u.staff_member_id
      FROM access_staff_password_credentials c
      JOIN access_users u ON u.id=c.user_id
      WHERE c.user_id=?`).bind(userId).first<CredentialRow>();
  }

  private async failure(row: CredentialRow, at: string): Promise<void> {
    if (row.locked_until && row.locked_until > at) return;
    const next = Math.min(row.failed_attempt_count + 1, MAX_FAILURES);
    const lockedUntil = next === MAX_FAILURES
      ? new Date(Date.parse(at) + LOCKOUT_MS).toISOString()
      : null;
    await this.db.prepare(`UPDATE access_staff_password_credentials
      SET failed_attempt_count=?,locked_until=?,updated_at=?,version=version+1
      WHERE user_id=? AND version=?`)
      .bind(next, lockedUntil, at, row.user_id, row.version).run();
  }
}

function toPrincipal(row: { user_id: string; staff_member_id: string | null; login_identifier: string }): AccessPrincipal {
  return {
    userId: parseCanonicalId<"access_user">(row.user_id),
    staffMemberId: row.staff_member_id ? parseCanonicalId<"staff_member">(row.staff_member_id) : null,
    externalProvider: "local_password",
    externalSubject: `local-password:${row.user_id}`,
    email: row.login_identifier,
  };
}

function validateMaterial(material: PreparedStaffPasswordMaterial): void {
  normalizeLoginIdentifier(material.loginIdentifier);
  if (material.kdf !== "PBKDF2_SHA256" || material.iterations !== ITERATIONS || material.pepperVersion !== 1) configurationUnavailable();
  if (material.passwordHash.length < 43 || material.passwordSalt.length < 22) configurationUnavailable();
}

function validPassword(value: string): string {
  if (typeof value !== "string" || value.length < 10 || value.length > 128) {
    throw new DomainError({
      code: ErrorCode.InvalidInput,
      message: "Password must be between 10 and 128 characters",
      category: "validation",
      httpStatus: 400,
    });
  }
  return value;
}

function normalizeLoginIdentifier(value: string): string {
  if (typeof value !== "string") invalidLoginIdentifier();
  const normalized = value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 320) invalidLoginIdentifier();
  return normalized;
}

function safeLoginIdentifier(value: string): string {
  try { return normalizeLoginIdentifier(value); }
  catch { return "invalid@pino.invalid"; }
}

function safePassword(value: string): string {
  if (typeof value !== "string") return "invalid-password";
  return value.length > 128 ? value.slice(0, 128) : value;
}

async function derivePassword(password: string, pepper: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const pepperKey = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const peppered = await crypto.subtle.sign("HMAC", pepperKey, new TextEncoder().encode(password));
  const key = await crypto.subtle.importKey("raw", peppered, "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt).buffer, iterations }, key, 256,
  );
  return new Uint8Array(bits);
}

function prepareCredentialGuard(db: D1Database, userId: string, version: number, expectedHash: string): D1PreparedStatement {
  return db.prepare(`UPDATE access_staff_password_credentials SET pepper_version=2
    WHERE user_id=? AND NOT EXISTS (
      SELECT 1 FROM access_staff_password_credentials WHERE user_id=? AND version=? AND password_hash=?
    )`).bind(userId, userId, version, expectedHash);
}

function credentialGuardRejected(cause: unknown): boolean {
  return String(cause).toLowerCase().includes("pepper_version");
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

function fromBase64url(value: string): Uint8Array {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - value.length % 4) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
  return out;
}

function constantTime(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    diff |= (a[index % Math.max(a.length, 1)] ?? 0) ^ (b[index % Math.max(b.length, 1)] ?? 0);
  }
  return diff === 0;
}

function requirePepper(pepper: string): void {
  if (typeof pepper !== "string" || pepper.length < 32) configurationUnavailable();
}

function invalidLoginIdentifier(): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message: "A valid staff email is required", category: "validation", httpStatus: 400 });
}
function invalidCredentials(): never {
  throw new DomainError({ code: ErrorCode.AccessStaffPasswordInvalidCredentials, message: "Email or password is invalid", category: "unauthorized", httpStatus: 401 });
}
function locked(): never {
  throw new DomainError({ code: ErrorCode.AccessStaffPasswordLocked, message: "Staff password login is temporarily locked", category: "forbidden", httpStatus: 423 });
}
function sessionInvalid(): never {
  throw new DomainError({ code: ErrorCode.AccessStaffPasswordSessionInvalid, message: "Staff session is invalid or expired", category: "unauthorized", httpStatus: 401 });
}
function passwordChangeRequired(): never {
  throw new DomainError({ code: ErrorCode.AccessStaffPasswordChangeRequired, message: "Password change is required before Staff access", category: "forbidden", httpStatus: 403 });
}
function passwordChangeNotRequired(): never {
  throw new DomainError({ code: ErrorCode.Conflict, message: "Password change is not required for this session", category: "conflict", httpStatus: 409 });
}
function invalidNewPassword(): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message: "New password must differ from the temporary password", category: "validation", httpStatus: 400 });
}
function transitionDenied(): never {
  throw new DomainError({ code: ErrorCode.AccessSurfaceDenied, message: "Only an active Staff identity can establish a transition password", category: "forbidden", httpStatus: 403 });
}
function transitionConflict(): never {
  throw new DomainError({ code: ErrorCode.Conflict, message: "This Staff login identifier is already bound", category: "conflict", httpStatus: 409 });
}
function configurationUnavailable(): never {
  throw new DomainError({ code: ErrorCode.AccessStaffPasswordConfigurationUnavailable, message: "Staff password authentication is unavailable", category: "infrastructure", httpStatus: 503 });
}
