import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import {
  PARENT_OTP_LIFETIME_MS,
  PARENT_OTP_MAX_ATTEMPTS,
  PARENT_OTP_PBKDF2_ITERATIONS,
  PARENT_SESSION_LIFETIME_MS,
  PINER_OTP_LIFETIME_MS,
  PINER_OTP_SESSION_LIFETIME_MS,
  type ParentAuthPolicy,
  type ParentAuthChallengeHandle,
  type ParentAuthChallengeId,
  type ParentAuthSessionId,
  type ParentAuthSessionIssuance,
  type ParentAuthSessionSummary,
  type ParentPrincipal,
} from "../domain/parent-auth";
import { normalizeParentContact, type ParentContactIdentifierType } from "../domain/parent-user";
import { canonicalEffectiveInstant, conditionalIdentityAudit, identityAudit } from "./identity-support";
import type { ParentOtpDeliveryPort } from "./parent-otp-delivery-port";

interface ContactRow {
  id: string;
  parent_user_id: string;
  identifier_type: ParentContactIdentifierType;
  normalized_value: string;
  verified_at: string | null;
}

interface ChallengeRow {
  id: string;
  parent_user_id: string;
  parent_contact_identifier_id: string;
  otp_verifier: string;
  otp_salt: string;
  verifier_iterations: number;
  attempt_count: number;
  max_attempts: number;
  issued_at: string;
  expires_at: string;
  consumed_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  version: number;
  parent_status: string;
  contact_parent_user_id: string;
  contact_retired_at: string | null;
  contact_verified_at: string | null;
}

interface SessionRow {
  id: string;
  parent_user_id: string;
  source_auth_challenge_id: string | null;
  issued_at: string;
  expires_at: string;
  revoked_at: string | null;
  revocation_reason: string | null;
  version: number;
  parent_status: string;
  selected_student_id?: string | null;
}

interface ReplayEvidence { idempotencyKeyHash: string; requestFingerprint: string }
export interface RevokeParentSessionInput extends ReplayEvidence { effectiveAt: string; reason: string }

export class ParentAuthService {
  constructor(
    private readonly db: D1Database,
    private readonly delivery: ParentOtpDeliveryPort,
    private readonly clock: () => Date = () => new Date(),
    private readonly policy: ParentAuthPolicy = "LEGACY",
  ) {}

  async startParentAuthChallenge(
    context: RequestContext,
    input: { identifierType: ParentContactIdentifierType; contactValue: string; effectiveAt?: string },
  ): Promise<ParentAuthChallengeHandle> {
    const issuedAt = instant(input.effectiveAt ?? this.clock().toISOString());
    const expiresAt = new Date(Date.parse(issuedAt) + (this.policy === "PINER_OTP" ? PINER_OTP_LIFETIME_MS : PARENT_OTP_LIFETIME_MS)).toISOString();
    const challengeId = createCanonicalId<"parent_auth_challenge">(Date.parse(issuedAt));
    const normalized = normalizeParentContact(input.identifierType, input.contactValue);
    const contacts = await this.db.prepare(`SELECT c.id,c.parent_user_id,c.identifier_type,c.normalized_value,c.verified_at
      FROM parent_contact_identifiers c JOIN parent_user_identity_view p ON p.id=c.parent_user_id
      WHERE c.identifier_type=? AND c.normalized_value=? AND c.retired_at IS NULL AND p.status='ACTIVE'
      ORDER BY c.id LIMIT 2`).bind(input.identifierType, normalized).all<ContactRow>();
    const contact = contacts.results.length === 1 ? contacts.results[0]! : null;
    if (!contact) return { challengeId, expiresAt };

    const otpCode = generateOtp();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const verifier = await deriveParentOtpVerifier(otpCode, salt, PARENT_OTP_PBKDF2_ITERATIONS);
    const event = identityAudit(context, "identity.parent_auth_challenge_issued", "parent_auth_challenge", challengeId, {
      parentUserId: contact.parent_user_id,
      parentContactIdentifierId: contact.id,
      identifierType: contact.identifier_type,
      expiresAt,
    }, issuedAt);
    await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE parent_auth_challenges SET cancelled_at=?,cancellation_reason='SUPERSEDED',version=version+1
        WHERE parent_contact_identifier_id=? AND consumed_at IS NULL AND cancelled_at IS NULL`).bind(issuedAt, contact.id),
      this.db.prepare(`INSERT INTO parent_auth_challenges(id,parent_user_id,parent_contact_identifier_id,otp_verifier,otp_salt,verifier_algorithm,verifier_iterations,attempt_count,max_attempts,issued_at,expires_at,created_at,version)
        VALUES(?,?,?,?,?,'PBKDF2-HMAC-SHA-256',?,0,?,?,?,?,1)`).bind(
          challengeId, contact.parent_user_id, contact.id, encodeBase64Url(verifier), encodeBase64Url(salt),
          PARENT_OTP_PBKDF2_ITERATIONS, PARENT_OTP_MAX_ATTEMPTS, issuedAt, expiresAt, issuedAt,
        ),
      new AuditRepository(this.db).prepareAppend(event),
    ]);
    try {
      await this.delivery.deliver({ identifierType: contact.identifier_type, destination: contact.normalized_value, otpCode, challengeId, expiresAt });
    } catch (cause) {
      await this.db.prepare(`UPDATE parent_auth_challenges SET cancelled_at=?,cancellation_reason='DELIVERY_FAILED',version=version+1
        WHERE id=? AND consumed_at IS NULL AND cancelled_at IS NULL`).bind(issuedAt, challengeId).run();
      throw new DomainError({
        code: ErrorCode.ParentAuthDeliveryFailed,
        message: "Parent authentication delivery is unavailable",
        category: "infrastructure",
        httpStatus: 503,
        retryable: true,
        details: { challengeId, expiresAt },
        cause,
      });
    }
    return { challengeId, expiresAt };
  }

  usesPinerOtpPolicy(): boolean { return this.policy === "PINER_OTP"; }

  usesDevelopmentOnlyDelivery(): boolean {
    return this.delivery.developmentOnly === true;
  }

  developmentOtpFor(challengeId: ParentAuthChallengeId): string | null {
    return this.delivery.developmentOtpFor?.(challengeId) ?? null;
  }

  async verifyParentAuthChallenge(
    context: RequestContext,
    input: { challengeId: ParentAuthChallengeId; otpCode: string; effectiveAt?: string },
  ): Promise<ParentAuthSessionIssuance> {
    const at = instant(input.effectiveAt ?? this.clock().toISOString());
    if (!/^\d{6}$/.test(input.otpCode)) challengeInvalid();
    const challenge = await this.challenge(input.challengeId);
    assertChallengeUsable(challenge, at);
    // An OTP issued for one auth policy cannot mint a session under another policy.
    const lifetime = this.policy === "PINER_OTP" ? PINER_OTP_LIFETIME_MS : PARENT_OTP_LIFETIME_MS;
    if (Date.parse(challenge.expires_at) - Date.parse(challenge.issued_at) !== lifetime) retryRequiresNewChallenge();
    if (challenge.verifier_iterations !== PARENT_OTP_PBKDF2_ITERATIONS) retryRequiresNewChallenge();
    const candidate = await deriveParentOtpVerifier(input.otpCode, decodeBase64Url(challenge.otp_salt), challenge.verifier_iterations);
    if (!constantTimeEqual(candidate, decodeBase64Url(challenge.otp_verifier))) {
      const attempts = await this.recordFailedAttempt(input.challengeId, at);
      if (attempts >= PARENT_OTP_MAX_ATTEMPTS) attemptsExceeded();
      challengeInvalid();
    }

    const sessionId = createCanonicalId<"parent_auth_session">(Date.parse(at));
    const rawToken = randomToken();
    const tokenHash = await sha256(rawToken);
    const expiresAt = new Date(Date.parse(at) + (this.policy === "PINER_OTP" ? PINER_OTP_SESSION_LIFETIME_MS : PARENT_SESSION_LIFETIME_MS)).toISOString();
    const contactWasUnverified = challenge.contact_verified_at === null;
    const statements: D1PreparedStatement[] = [
      this.db.prepare(`UPDATE parent_auth_challenges SET consumed_at=?,version=version+1
        WHERE id=? AND version=? AND consumed_at IS NULL AND cancelled_at IS NULL AND expires_at>?
          AND attempt_count<max_attempts
          AND EXISTS(SELECT 1 FROM parent_user_identity_view p WHERE p.id=parent_auth_challenges.parent_user_id AND p.status='ACTIVE')
          AND EXISTS(SELECT 1 FROM parent_contact_identifiers c WHERE c.id=parent_auth_challenges.parent_contact_identifier_id AND c.parent_user_id=parent_auth_challenges.parent_user_id AND c.retired_at IS NULL)`)
        .bind(at, challenge.id, challenge.version, at),
      this.db.prepare(`UPDATE parent_contact_identifiers SET verified_at=COALESCE(verified_at,?)
        WHERE id=? AND parent_user_id=? AND retired_at IS NULL
          AND EXISTS(SELECT 1 FROM parent_auth_challenges WHERE id=? AND consumed_at=? AND version=?)`)
        .bind(at, challenge.parent_contact_identifier_id, challenge.parent_user_id, challenge.id, at, challenge.version + 1),
      this.db.prepare(`INSERT INTO parent_auth_sessions(id,parent_user_id,auth_method,source_auth_challenge_id,source_pin_credential_version,source_pin_change_session_id,token_hash,issued_at,expires_at,created_at,version)
        SELECT ?,?,'OTP',?,NULL,NULL,?, ?,?,?,1 WHERE EXISTS(SELECT 1 FROM parent_auth_challenges WHERE id=? AND consumed_at=? AND version=?)`)
        .bind(sessionId, challenge.parent_user_id, challenge.id, tokenHash, at, expiresAt, at, challenge.id, at, challenge.version + 1),
    ];
    if (contactWasUnverified) {
      const verified = identityAudit(context, "identity.parent_contact_verified", "parent_contact_identifier", parseCanonicalId(challenge.parent_contact_identifier_id), {
        parentUserId: challenge.parent_user_id,
      }, at);
      statements.push(conditionalIdentityAudit(this.db, verified,
        `EXISTS(SELECT 1 FROM parent_contact_identifiers WHERE id=? AND parent_user_id=? AND verified_at=?)
          AND EXISTS(SELECT 1 FROM parent_auth_challenges WHERE id=? AND consumed_at=? AND version=?)`,
        [challenge.parent_contact_identifier_id, challenge.parent_user_id, at, challenge.id, at, challenge.version + 1]));
    }
    const issued = identityAudit(context, "identity.parent_session_issued", "parent_auth_session", sessionId, {
      parentUserId: challenge.parent_user_id,
      sourceAuthChallengeId: challenge.id,
      expiresAt,
    }, at);
    statements.push(conditionalIdentityAudit(this.db, issued,
      "EXISTS(SELECT 1 FROM parent_auth_sessions WHERE id=? AND source_auth_challenge_id=?)",
      [sessionId, challenge.id]));
    try {
      const results = await new D1AtomicWriter(this.db).commit(statements);
      if (Number(results[0]?.meta.changes ?? 0) !== 1 || Number(results[2]?.meta.changes ?? 0) !== 1) retryRequiresNewChallenge();
    } catch (cause) {
      if (String(cause).includes("UNIQUE constraint failed: parent_auth_sessions.source_auth_challenge_id")) retryRequiresNewChallenge();
      throw cause;
    }
    return {
      token: rawToken,
      expiresAt,
      principal: {
        principalType: "PARENT_USER",
        parentUserId: parseCanonicalId(challenge.parent_user_id),
        sessionId,
      },
    };
  }

  async validateParentSession(rawToken: string, effectiveAt?: string): Promise<ParentPrincipal> {
    const at = instant(effectiveAt ?? this.clock().toISOString());
    if (!rawToken || rawToken.length < 40) sessionInvalid();
    const tokenHash = await sha256(rawToken);
    const row = await this.db.prepare(`SELECT s.*,p.status parent_status FROM parent_auth_sessions s
      JOIN parent_user_identity_view p ON p.id=s.parent_user_id WHERE s.token_hash=?`).bind(tokenHash).first<SessionRow>();
    if (!row) sessionInvalid();
    if (row.revoked_at) sessionRevoked();
    if (at >= row.expires_at) sessionExpired();
    if (row.parent_status !== "ACTIVE") sessionInvalid();
    return { principalType: "PARENT_USER", parentUserId: parseCanonicalId(row.parent_user_id), sessionId: parseCanonicalId(row.id) };
  }

  async getParentSessionSummary(principal: ParentPrincipal): Promise<ParentAuthSessionSummary> {
    const row = await this.session(principal.sessionId);
    if (!row || row.parent_user_id !== principal.parentUserId) sessionInvalid();
    return {
      sessionId: parseCanonicalId(row.id),
      parentUserId: parseCanonicalId(row.parent_user_id),
      issuedAt: row.issued_at,
      expiresAt: row.expires_at,
      ...(row.selected_student_id ? { selectedStudentId: parseCanonicalId<"student_profile">(row.selected_student_id) } : {}),
    };
  }

  async revokeParentSession(context: RequestContext, principal: ParentPrincipal, input: RevokeParentSessionInput): Promise<{ sessionId: ParentAuthSessionId; revokedAt: string }> {
    validateReplay(input);
    requireParentActor(context, principal);
    const prior = await replay<{ sessionId: string; revokedAt: string }>(this.db, "identity.parent_session.revoke", input);
    if (prior) return { sessionId: parseCanonicalId(prior.sessionId), revokedAt: prior.revokedAt };
    const at = instant(input.effectiveAt);
    const reason = requiredReason(input.reason);
    const session = await this.session(principal.sessionId);
    if (!session || session.parent_user_id !== principal.parentUserId) sessionInvalid();
    if (session.revoked_at) return { sessionId: principal.sessionId, revokedAt: session.revoked_at };
    const result = { sessionId: principal.sessionId, revokedAt: at };
    const event = identityAudit(context, "identity.parent_session_revoked", "parent_auth_session", principal.sessionId, { reason }, at);
    try {
      const results = await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`UPDATE parent_auth_sessions SET revoked_at=?,revocation_reason=?,version=version+1
          WHERE id=? AND parent_user_id=? AND version=? AND revoked_at IS NULL`).bind(at, reason, principal.sessionId, principal.parentUserId, session.version),
        conditionalIdentityAudit(this.db, event, "EXISTS(SELECT 1 FROM parent_auth_sessions WHERE id=? AND revoked_at=? AND version=?)", [principal.sessionId, at, session.version + 1]),
        receipt(this.db, "identity.parent_session.revoke", input, principal.sessionId, result, at),
      ]);
      if (Number(results[0]?.meta.changes ?? 0) !== 1) sessionInvalid();
    } catch (cause) {
      const raced = await replay<{ sessionId: string; revokedAt: string }>(this.db, "identity.parent_session.revoke", input);
      if (raced) return { sessionId: parseCanonicalId(raced.sessionId), revokedAt: raced.revokedAt };
      throw cause;
    }
    return result;
  }

  private async recordFailedAttempt(id: ParentAuthChallengeId, at: string): Promise<number> {
    for (let retry = 0; retry < PARENT_OTP_MAX_ATTEMPTS; retry += 1) {
      const current = await this.challenge(id);
      assertChallengeUsable(current, at);
      const next = current.attempt_count + 1;
      const result = await this.db.prepare(`UPDATE parent_auth_challenges SET
        attempt_count=?,
        cancelled_at=CASE WHEN ?>=max_attempts THEN ? ELSE NULL END,
        cancellation_reason=CASE WHEN ?>=max_attempts THEN 'ATTEMPTS_EXCEEDED' ELSE NULL END,
        version=version+1
        WHERE id=? AND version=? AND consumed_at IS NULL AND cancelled_at IS NULL AND expires_at>?
          AND EXISTS(SELECT 1 FROM parent_user_identity_view p WHERE p.id=parent_auth_challenges.parent_user_id AND p.status='ACTIVE')
          AND EXISTS(SELECT 1 FROM parent_contact_identifiers c WHERE c.id=parent_auth_challenges.parent_contact_identifier_id AND c.parent_user_id=parent_auth_challenges.parent_user_id AND c.retired_at IS NULL)`)
        .bind(next, next, at, next, id, current.version, at).run();
      if (Number(result.meta.changes ?? 0) === 1) return next;
    }
    assertChallengeUsable(await this.challenge(id), at);
    challengeInvalid();
  }

  private challenge(id: ParentAuthChallengeId): Promise<ChallengeRow | null> {
    return this.db.prepare(`SELECT c.*,p.status parent_status,i.parent_user_id contact_parent_user_id,i.retired_at contact_retired_at,i.verified_at contact_verified_at
      FROM parent_auth_challenges c JOIN parent_user_identity_view p ON p.id=c.parent_user_id
      JOIN parent_contact_identifiers i ON i.id=c.parent_contact_identifier_id WHERE c.id=?`).bind(id).first<ChallengeRow>();
  }

  private session(id: ParentAuthSessionId): Promise<SessionRow | null> {
    return this.db.prepare(`SELECT s.*,p.status parent_status,h.student_profile_id selected_student_id FROM parent_auth_sessions s JOIN parent_user_identity_view p ON p.id=s.parent_user_id LEFT JOIN piner_handoffs h ON h.id=s.source_piner_handoff_id WHERE s.id=?`)
      .bind(id).first<SessionRow>();
  }
}

function assertChallengeUsable(challenge: ChallengeRow | null, at: string): asserts challenge is ChallengeRow {
  if (!challenge) challengeInvalid();
  if (challenge.consumed_at) retryRequiresNewChallenge();
  if (challenge.cancellation_reason === "ATTEMPTS_EXCEEDED" || challenge.attempt_count >= challenge.max_attempts) attemptsExceeded();
  if (challenge.cancelled_at) challengeInvalid();
  if (at >= challenge.expires_at) challengeExpired();
  if (challenge.parent_status !== "ACTIVE" || challenge.contact_retired_at || challenge.contact_parent_user_id !== challenge.parent_user_id) challengeInvalid();
}

function generateOtp(): string {
  const values = new Uint32Array(1);
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  do crypto.getRandomValues(values); while (values[0]! >= limit);
  return String(values[0]! % 1_000_000).padStart(6, "0");
}

function randomToken(): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function deriveParentOtpVerifier(otp: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(otp), "PBKDF2", false, ["deriveBits"]);
  const saltBuffer = new ArrayBuffer(salt.byteLength);
  new Uint8Array(saltBuffer).set(salt);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: saltBuffer, iterations }, key, 256);
  return new Uint8Array(bits);
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index]! ^ right[index]!;
  return difference === 0;
}

function encodeBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

function instant(value: string): string { return canonicalEffectiveInstant(value, "effectiveAt"); }
function challengeInvalid(): never { throw authError(ErrorCode.ParentAuthChallengeInvalid, "Parent authentication challenge is invalid", 401); }
function challengeExpired(): never { throw authError(ErrorCode.ParentAuthChallengeExpired, "Parent authentication challenge is expired", 401); }
function attemptsExceeded(): never { throw authError(ErrorCode.ParentAuthChallengeAttemptsExceeded, "Parent authentication challenge cannot be verified", 401); }
function retryRequiresNewChallenge(): never { throw authError(ErrorCode.ParentAuthRetryRequiresNewChallenge, "A new Parent authentication challenge is required", 409); }
function sessionInvalid(): never { throw authError(ErrorCode.ParentAuthSessionInvalid, "Parent authentication session is invalid", 401); }
function sessionExpired(): never { throw authError(ErrorCode.ParentAuthSessionExpired, "Parent authentication session is expired", 401); }
function sessionRevoked(): never { throw authError(ErrorCode.ParentAuthSessionRevoked, "Parent authentication session is revoked", 401); }
function authError(code: typeof ErrorCode.ParentAuthChallengeInvalid | typeof ErrorCode.ParentAuthChallengeExpired | typeof ErrorCode.ParentAuthChallengeAttemptsExceeded | typeof ErrorCode.ParentAuthRetryRequiresNewChallenge | typeof ErrorCode.ParentAuthSessionInvalid | typeof ErrorCode.ParentAuthSessionExpired | typeof ErrorCode.ParentAuthSessionRevoked, message: string, httpStatus: number): DomainError {
  return new DomainError({ code, message, category: httpStatus === 409 ? "conflict" : "unauthorized", httpStatus });
}
function requiredReason(value: string): string { const result = value.trim(); if (!result || result.length > 500) throw new DomainError({ code: ErrorCode.InvalidInput, message: "Parent session revocation reason is invalid", category: "validation", httpStatus: 400 }); return result; }
function validateReplay(input: ReplayEvidence): void { if (!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash) || !/^[0-9a-f]{64}$/.test(input.requestFingerprint)) throw new DomainError({ code: ErrorCode.InvalidInput, message: "Parent session revocation replay evidence is invalid", category: "validation", httpStatus: 400 }); }
function requireParentActor(context: RequestContext, principal: ParentPrincipal): void { if (context.actor?.actorType !== "parent_user" || context.actor.actorId !== principal.parentUserId || context.actor.sessionId !== principal.sessionId) sessionInvalid(); }
async function replay<T>(db: D1Database, scope: string, input: ReplayEvidence): Promise<T | null> { const row = await db.prepare("SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?").bind(scope, input.idempotencyKeyHash).first<{ request_fingerprint: string; result_json: string }>(); if (!row) return null; if (row.request_fingerprint !== input.requestFingerprint) throw new DomainError({ code: ErrorCode.Conflict, message: "Idempotency key conflicts with another Parent session command", category: "conflict", httpStatus: 409 }); return JSON.parse(row.result_json) as T; }
function receipt(db: D1Database, scope: string, input: ReplayEvidence, subjectId: CanonicalId, result: unknown, at: string): D1PreparedStatement { return db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)").bind(createCanonicalId(), scope, input.idempotencyKeyHash, input.requestFingerprint, subjectId, JSON.stringify(result), at); }
