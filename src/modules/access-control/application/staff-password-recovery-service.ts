import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter, type AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { prepareStaffPasswordMaterial } from "./staff-password-service";

const ITERATIONS = 100_000;
const RESET_TTL_MS = 30 * 60 * 1000;
const RESET_COOLDOWN_MS = 60 * 1000;

export interface StaffPasswordResetDelivery {
  stagingAccessVerified?: true;
  email: string;
  token: string;
  expiresAt: string;
}

export interface StaffPasswordRecoveryTargetGuard {
  assertActive(staffMemberId: CanonicalId<"staff_member">): Promise<void>;
  prepareCommitGuard(staffMemberId: CanonicalId<"staff_member">): D1PreparedStatement;
}

interface RecoveryCredentialRow {
  user_id: string;
  login_identifier: string;
  password_hash: string;
  password_salt: string;
  kdf: string;
  iterations: number;
  pepper_version: number;
  version: number;
  user_status: string;
  staff_member_id: string | null;
}
interface ActiveChallengeRow {
  id: string;
  issued_at: string;
  expires_at: string;
  version: number;
}

export class StaffPasswordRecoveryService {
  constructor(
    private readonly db: D1Database,
    private readonly pepper: string,
    private readonly targetGuard: StaffPasswordRecoveryTargetGuard,
    private readonly clock: () => Date = () => new Date(),
    private readonly writer: AtomicWriter = new D1AtomicWriter(db),
  ) {
    requirePepper(pepper);
  }

  async request(
    context: RequestContext,
    email: string,
  ): Promise<{ delivery: StaffPasswordResetDelivery | null }> {
    const loginIdentifier = recoveryLoginIdentifier(email);
    if (!loginIdentifier) return { delivery: null };
    const at = this.clock().toISOString();
    const row = await this.recoveryCredential(loginIdentifier);
    if (!eligible(row)) return { delivery: null };
    const staffMemberId = parseCanonicalId<"staff_member">(row.staff_member_id);
    try { await this.targetGuard.assertActive(staffMemberId); }
    catch { return { delivery: null }; }

    const staging = context.environment === "staging";
    if (staging && !await this.db.prepare(STAGING_RECIPIENT)
      .bind(row.user_id, staffMemberId, loginIdentifier).first()) return { delivery: null };

    const active = await this.db.prepare(`SELECT id,issued_at,expires_at,version
      FROM access_staff_password_reset_challenges
      WHERE user_id=? AND consumed_at IS NULL AND revoked_at IS NULL
      LIMIT 1`).bind(row.user_id).first<ActiveChallengeRow>();
    if (active && active.expires_at > at && Date.parse(at) - Date.parse(active.issued_at) < RESET_COOLDOWN_MS) {
      return { delivery: null };
    }
    const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const tokenHash = await sha256(token);
    const challengeId = createCanonicalId<"staff_password_reset_challenge">();
    const expiresAt = new Date(Date.parse(at) + RESET_TTL_MS).toISOString();
    const statements: D1PreparedStatement[] = [];
    if (active) {
      statements.push(this.db.prepare(`UPDATE access_staff_password_reset_challenges
        SET revoked_at=?,version=version+1
        WHERE id=? AND user_id=? AND version=? AND consumed_at IS NULL AND revoked_at IS NULL`)
        .bind(at, active.id, row.user_id, active.version));
    }
    statements.push(
      this.db.prepare(`INSERT INTO access_staff_password_reset_challenges(
        id,user_id,token_hash,credential_version,issued_at,expires_at,consumed_at,revoked_at,version
      ) VALUES(?,?,?,?,?,?,NULL,NULL,1)`).bind(
        challengeId, row.user_id, tokenHash, row.version, at, expiresAt,
      ),
      credentialGuard(this.db, row.user_id, row.version, row.password_hash),
      accessEligibilityGuard(this.db, row.user_id, row.staff_member_id),
      this.targetGuard.prepareCommitGuard(staffMemberId),
      ...(staging ? [recipientGuard(this.db, row.user_id, staffMemberId, row.login_identifier)] : []),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(
        context,
        "ACCESS_STAFF_PASSWORD_RESET_REQUESTED",
        "access_user",
        parseCanonicalId<"access_user">(row.user_id),
        { challengeId, expiresAt, loginIdentifierHash: await sha256(loginIdentifier) },
        { type: "system", id: null },
        at,
      )),
    );
    try {
      await this.writer.commit(statements);
    } catch (cause) {
      if (isRecoveryRace(cause)) return { delivery: null };
      throw cause;
    }
    return { delivery: { email: loginIdentifier, token, expiresAt, ...(staging ? { stagingAccessVerified: true as const } : {}) } };
  }
  async cancelDelivery(
    context: RequestContext,
    token: string,
  ): Promise<{ revoked: boolean }> {
    const rawToken = validResetToken(token);
    if (!rawToken) return { revoked: false };
    const tokenHash = await sha256(rawToken);
    const at = this.clock().toISOString();
    const row = await this.db.prepare(`SELECT id,user_id,credential_version,expires_at,version
      FROM access_staff_password_reset_challenges
      WHERE token_hash=? AND consumed_at IS NULL AND revoked_at IS NULL
      LIMIT 1`).bind(tokenHash).first<{
        id:string; user_id:string; credential_version:number; expires_at:string; version:number;
      }>();
    if (!row) return { revoked: false };
    try {
      const results = await this.writer.commit([
        challengeGuard(this.db, row.user_id, row.id, tokenHash, row.version, row.credential_version, at),
        this.db.prepare(`UPDATE access_staff_password_reset_challenges
          SET revoked_at=?,version=version+1
          WHERE id=? AND token_hash=? AND version=? AND consumed_at IS NULL AND revoked_at IS NULL`)
          .bind(at, row.id, tokenHash, row.version),
        new AuditRepository(this.db).prepareAppend(createAuditEvent(
          context,
          "ACCESS_STAFF_PASSWORD_RESET_DELIVERY_CANCELLED",
          "access_user",
          parseCanonicalId<"access_user">(row.user_id),
          { challengeId: row.id },
          { type: "system", id: null },
          at,
        )),
      ]);
      return { revoked: Number(results[1]?.meta.changes ?? 0) === 1 };
    } catch (cause) {
      if (isRecoveryRace(cause)) return { revoked: false };
      throw cause;
    }
  }
  async reset(
    context: RequestContext,
    token: string,
    newPassword: string,
  ): Promise<{ userId: CanonicalId<"access_user">; email: string }> {
    const rawToken = validResetToken(token);
    if (!rawToken) resetTokenInvalid();
    const tokenHash = await sha256(rawToken);
    const at = this.clock().toISOString();
    const row = await this.db.prepare(`SELECT
        r.id challenge_id,r.user_id,r.credential_version,r.expires_at,r.consumed_at,r.revoked_at,r.version challenge_version,
        c.login_identifier,c.password_hash,c.password_salt,c.kdf,c.iterations,c.pepper_version,c.version credential_current_version,
        u.status user_status,u.staff_member_id
      FROM access_staff_password_reset_challenges r
      JOIN access_staff_password_credentials c ON c.user_id=r.user_id
      JOIN access_users u ON u.id=r.user_id
      WHERE r.token_hash=?`).bind(tokenHash).first<{
        challenge_id:string; user_id:string; credential_version:number; expires_at:string;
        consumed_at:string|null; revoked_at:string|null; challenge_version:number;
        login_identifier:string; password_hash:string; password_salt:string; kdf:string; iterations:number;
        pepper_version:number; credential_current_version:number;
        user_status:string; staff_member_id:string|null;
      }>();
    if (!row || row.consumed_at || row.revoked_at || row.expires_at <= at
      || row.user_status !== "active" || !row.staff_member_id
      || row.credential_version !== row.credential_current_version
      || row.kdf !== "PBKDF2_SHA256" || row.iterations !== ITERATIONS || row.pepper_version !== 1) {
      resetTokenInvalid();
    }

    const staffMemberId = parseCanonicalId<"staff_member">(row.staff_member_id);
    try { await this.targetGuard.assertActive(staffMemberId); }
    catch { resetTokenInvalid(); }

    const staging = context.environment === "staging";
    if (staging && !await this.db.prepare(STAGING_RECIPIENT)
      .bind(row.user_id, staffMemberId, row.login_identifier).first()) resetTokenInvalid();

    const normalizedPassword = validPassword(newPassword);
    if (await matchesPassword(normalizedPassword, this.pepper, row.password_salt, row.password_hash)) {
      invalidNewPassword();
    }
    const material = await prepareStaffPasswordMaterial(row.login_identifier, normalizedPassword, this.pepper);
    const nextVersion = row.credential_current_version + 1;
    const userId = parseCanonicalId<"access_user">(row.user_id);
    try {
      await this.writer.commit([
        challengeGuard(
          this.db, row.user_id, row.challenge_id, tokenHash, row.challenge_version,
          row.credential_version, at,
        ),
        accessEligibilityGuard(this.db, row.user_id, row.staff_member_id),
        this.targetGuard.prepareCommitGuard(staffMemberId),
        ...(staging ? [recipientGuard(this.db, row.user_id, staffMemberId, row.login_identifier)] : []),
        this.db.prepare(`UPDATE access_staff_password_credentials
          SET password_hash=?,password_salt=?,kdf=?,iterations=?,pepper_version=1,
              failed_attempt_count=0,locked_until=NULL,password_change_required=0,updated_at=?,version=?
          WHERE user_id=? AND version=? AND password_hash=?`)
          .bind(
            material.passwordHash, material.passwordSalt, material.kdf, material.iterations,
            at, nextVersion, row.user_id, row.credential_current_version, row.password_hash,
          ),
        credentialGuard(this.db, row.user_id, nextVersion, material.passwordHash),
        this.db.prepare(`UPDATE access_staff_password_reset_challenges
          SET consumed_at=?,version=version+1
          WHERE id=? AND token_hash=? AND version=? AND consumed_at IS NULL AND revoked_at IS NULL
            AND expires_at>? AND credential_version=?`)
          .bind(at, row.challenge_id, tokenHash, row.challenge_version, at, row.credential_version),
        this.db.prepare(`UPDATE access_staff_sessions
          SET revoked_at=?,revocation_reason='Self-service password reset',version=version+1
          WHERE user_id=? AND revoked_at IS NULL`).bind(at, row.user_id),
        new AuditRepository(this.db).prepareAppend(createAuditEvent(
          context,
          "ACCESS_STAFF_PASSWORD_RESET_COMPLETED",
          "access_user",
          userId,
          { challengeId: row.challenge_id, credentialVersion: nextVersion },
          { type: "system", id: null },
          at,
        )),
      ]);
    } catch (cause) {
      if (isRecoveryRace(cause)) resetTokenInvalid();
      throw cause;
    }
    return { userId, email: row.login_identifier };
  }

  private recoveryCredential(loginIdentifier: string) {
    return this.db.prepare(`SELECT c.user_id,c.login_identifier,c.password_hash,c.password_salt,c.kdf,c.iterations,
      c.pepper_version,c.version,u.status user_status,u.staff_member_id
      FROM access_staff_password_credentials c
      JOIN access_users u ON u.id=c.user_id
      WHERE c.login_identifier=?`).bind(loginIdentifier).first<RecoveryCredentialRow>();
  }
}

function eligible(row: RecoveryCredentialRow | null): row is RecoveryCredentialRow & { staff_member_id: string } {
  return !!row && row.user_status === "active" && !!row.staff_member_id;
}

function credentialGuard(
  db: D1Database,
  userId: string,
  version: number,
  expectedHash: string,
): D1PreparedStatement {
  return db.prepare(`UPDATE access_staff_password_credentials SET pepper_version=2
    WHERE user_id=? AND NOT EXISTS (
      SELECT 1 FROM access_staff_password_credentials
      WHERE user_id=? AND version=? AND password_hash=?
    )`).bind(userId, userId, version, expectedHash);
}

const STAGING_RECIPIENT = `SELECT 1 FROM access_staff_password_credentials c
  JOIN access_users u ON u.id=c.user_id
  JOIN workforce_staff_members s ON s.id=u.staff_member_id
  WHERE c.user_id=? AND s.id=? AND c.login_identifier=?
    AND u.status='active' AND s.status='active'
    AND lower(trim(s.email))=c.login_identifier
    AND NOT EXISTS (SELECT 1 FROM access_staff_password_credentials other
      WHERE other.user_id<>c.user_id AND lower(trim(other.login_identifier))=c.login_identifier)
    AND NOT EXISTS (SELECT 1 FROM access_users other JOIN workforce_staff_members profile
      ON profile.id=other.staff_member_id
      WHERE other.id<>u.id AND lower(trim(profile.email))=c.login_identifier)`;

// Use the same atomic constraint guard as accessEligibilityGuard if eligibility changes mid-request.
function recipientGuard(db: D1Database, userId: string, staffId: string, email: string) {
  return db.prepare(`UPDATE access_staff_password_credentials SET pepper_version=2
    WHERE user_id=? AND NOT EXISTS (${STAGING_RECIPIENT})`).bind(userId, userId, staffId, email);
}

function accessEligibilityGuard(
  db: D1Database,
  userId: string,
  staffMemberId: string,
): D1PreparedStatement {
  return db.prepare(`UPDATE access_staff_password_credentials SET pepper_version=2
    WHERE user_id=? AND NOT EXISTS (
      SELECT 1 FROM access_users u
      WHERE u.id=? AND u.status='active' AND u.staff_member_id=?
    )`).bind(userId, userId, staffMemberId);
}

function challengeGuard(
  db: D1Database,
  userId: string,
  challengeId: string,
  tokenHash: string,
  challengeVersion: number,
  credentialVersion: number,
  at: string,
): D1PreparedStatement {
  return db.prepare(`UPDATE access_staff_password_credentials SET pepper_version=2
    WHERE user_id=? AND NOT EXISTS (
      SELECT 1 FROM access_staff_password_reset_challenges r
      WHERE r.id=? AND r.user_id=? AND r.token_hash=? AND r.version=?
        AND r.credential_version=? AND r.consumed_at IS NULL AND r.revoked_at IS NULL AND r.expires_at>?
    )`).bind(userId, challengeId, userId, tokenHash, challengeVersion, credentialVersion, at);
}

function recoveryLoginIdentifier(value: string): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 320) return null;
  return normalized;
}

function validResetToken(value: string): string | null {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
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

async function matchesPassword(
  password: string,
  pepper: string,
  saltValue: string,
  hashValue: string,
): Promise<boolean> {
  const candidate = await derivePassword(password, pepper, fromBase64url(saltValue), ITERATIONS);
  return constantTime(candidate, fromBase64url(hashValue));
}

async function derivePassword(
  password: string,
  pepper: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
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
  if (typeof pepper !== "string" || pepper.length < 32) {
    throw new DomainError({
      code: ErrorCode.AccessStaffPasswordConfigurationUnavailable,
      message: "Staff password authentication is unavailable",
      category: "infrastructure",
      httpStatus: 503,
    });
  }
}

function isRecoveryRace(cause: unknown): boolean {
  const message = String(cause).toLowerCase();
  return message.includes("unique constraint")
    || message.includes("pepper_version")
    || message.includes("check constraint failed: status")
    || message.includes("access_staff_password_reset_immutable");
}

function resetTokenInvalid(): never {
  throw new DomainError({
    code: ErrorCode.AccessStaffPasswordInvalidCredentials,
    message: "Password reset link is invalid or expired",
    category: "unauthorized",
    httpStatus: 401,
  });
}

function invalidNewPassword(): never {
  throw new DomainError({
    code: ErrorCode.InvalidInput,
    message: "New password must differ from the current password",
    category: "validation",
    httpStatus: 400,
  });
}
