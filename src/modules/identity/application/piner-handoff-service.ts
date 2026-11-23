import type { RequestContext } from "../../../app/request-context";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { PARENT_SESSION_LIFETIME_MS } from "../domain/parent-auth";
import { PINER_HANDOFF_LIFETIME_MS, type PinerHandoffIssueInput, type PinerHandoffIssuance, type PinerHandoffRedemption } from "../domain/piner-handoff";
import { ParentStudentAccessService } from "./parent-student-access-service";
import { canonicalEffectiveInstant, conditionalIdentityAudit, identityAudit } from "./identity-support";

interface HandoffRow {
  id: string;
  parent_user_id: string;
  student_profile_id: string;
  issued_at: string;
  expires_at: string;
  redeemed_at: string | null;
  version: number;
}

export class PinerHandoffService {
  private readonly destinationOrigin: string;

  constructor(private readonly db: D1Database, destinationBaseUrl: string, private readonly clock: () => Date = () => new Date()) {
    this.destinationOrigin = validateDestinationOrigin(destinationBaseUrl);
  }

  async issueToppiParentHandoff(context: RequestContext, input: PinerHandoffIssueInput): Promise<PinerHandoffIssuance> {
    const issuedAt = canonicalEffectiveInstant(input.effectiveAt ?? this.clock().toISOString(), "effectiveAt");
    await new ParentStudentAccessService(this.db).requireParentCanAccessStudent(input.parentUserId, input.studentProfileId, issuedAt);
    const id = createCanonicalId<"piner_handoff">(Date.parse(issuedAt));
    const token = randomToken();
    const tokenHash = await sha256(token);
    const expiresAt = new Date(Date.parse(issuedAt) + PINER_HANDOFF_LIFETIME_MS).toISOString();
    const event = identityAudit(context, "identity.piner_handoff_issued", "piner_handoff", id, {
      parentUserId: input.parentUserId,
      studentProfileId: input.studentProfileId,
      expiresAt,
    }, issuedAt);
    const authorized = authorizedStudentExistsSql();
    const results = await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`INSERT INTO piner_handoffs(id,parent_user_id,student_profile_id,token_hash,issued_at,expires_at,created_at,version)
        SELECT ?,?,?,?,?,?,?,1 WHERE ${authorized}`)
        .bind(id, input.parentUserId, input.studentProfileId, tokenHash, issuedAt, expiresAt, issuedAt,
          input.parentUserId, issuedAt, issuedAt, input.studentProfileId),
      conditionalIdentityAudit(this.db, event, "EXISTS(SELECT 1 FROM piner_handoffs WHERE id=? AND token_hash=?)", [id, tokenHash]),
    ]);
    if (Number(results[0]?.meta.changes ?? 0) !== 1) accessDenied();
    return { href: `${this.destinationOrigin}/handoff/${token}`, expiresAt };
  }

  async redeemPinerHandoff(context: RequestContext, rawToken: string, effectiveAt?: string): Promise<PinerHandoffRedemption> {
    const at = canonicalEffectiveInstant(effectiveAt ?? this.clock().toISOString(), "effectiveAt");
    if (!/^[A-Za-z0-9_-]{43}$/.test(rawToken)) invalidHandoff();
    const tokenHash = await sha256(rawToken);
    const handoff = await this.db.prepare("SELECT id,parent_user_id,student_profile_id,issued_at,expires_at,redeemed_at,version FROM piner_handoffs WHERE token_hash=?")
      .bind(tokenHash).first<HandoffRow>();
    if (!handoff) invalidHandoff();
    if (handoff.redeemed_at) replayedHandoff();
    if (at >= handoff.expires_at) expiredHandoff();
    const parentUserId = parseCanonicalId<"parent_user">(handoff.parent_user_id);
    const studentProfileId = parseCanonicalId<"student_profile">(handoff.student_profile_id);
    await new ParentStudentAccessService(this.db).requireParentCanAccessStudent(parentUserId, studentProfileId, at);

    const sessionId = createCanonicalId<"parent_auth_session">(Date.parse(at));
    const sessionToken = randomToken();
    const sessionTokenHash = await sha256(sessionToken);
    const sessionExpiresAt = new Date(Date.parse(at) + PARENT_SESSION_LIFETIME_MS).toISOString();
    const redeemed = identityAudit(context, "identity.piner_handoff_redeemed", "piner_handoff", parseCanonicalId(handoff.id), {
      parentUserId: handoff.parent_user_id,
      studentProfileId: handoff.student_profile_id,
    }, at);
    const sessionIssued = identityAudit(context, "identity.parent_session_issued", "parent_auth_session", sessionId, {
      parentUserId: handoff.parent_user_id,
      authMethod: "HANDOFF",
      sourcePinerHandoffId: handoff.id,
      expiresAt: sessionExpiresAt,
    }, at);
    const authorized = authorizedStudentExistsSql();
    try {
      const results = await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`UPDATE piner_handoffs SET redeemed_at=?,version=version+1 WHERE id=? AND token_hash=? AND version=?
          AND redeemed_at IS NULL AND expires_at>? AND ${authorized}`)
          .bind(at, handoff.id, tokenHash, handoff.version, at, handoff.parent_user_id, at, at, handoff.student_profile_id),
        this.db.prepare(`INSERT INTO parent_auth_sessions(id,parent_user_id,auth_method,source_auth_challenge_id,source_pin_credential_version,source_pin_change_session_id,source_piner_handoff_id,token_hash,issued_at,expires_at,created_at,version)
          SELECT ?,?,'HANDOFF',NULL,NULL,NULL,?,?,?,?,?,1 WHERE EXISTS(
            SELECT 1 FROM piner_handoffs WHERE id=? AND parent_user_id=? AND redeemed_at=? AND version=?
          )`).bind(sessionId, handoff.parent_user_id, handoff.id, sessionTokenHash, at, sessionExpiresAt, at,
            handoff.id, handoff.parent_user_id, at, handoff.version + 1),
        conditionalIdentityAudit(this.db, redeemed, "EXISTS(SELECT 1 FROM piner_handoffs WHERE id=? AND redeemed_at=? AND version=?)", [handoff.id, at, handoff.version + 1]),
        conditionalIdentityAudit(this.db, sessionIssued, "EXISTS(SELECT 1 FROM parent_auth_sessions WHERE id=? AND source_piner_handoff_id=?)", [sessionId, handoff.id]),
      ]);
      if (Number(results[0]?.meta.changes ?? 0) !== 1 || Number(results[1]?.meta.changes ?? 0) !== 1) replayedHandoff();
    } catch (cause) {
      if (String(cause).includes("parent_auth_sessions.source_piner_handoff_id") || String(cause).includes("PINER_HANDOFF_IMMUTABLE")) replayedHandoff();
      throw cause;
    }
    return {
      token: sessionToken,
      expiresAt: sessionExpiresAt,
      parentUserId,
      selectedStudentId: studentProfileId,
    };
  }
}

function authorizedStudentExistsSql(): string {
  return `EXISTS(SELECT 1 FROM parent_user_identity_view p JOIN guardian_relationships g ON g.parent_user_id=p.id
    JOIN student_profile_identity_view s ON s.id=g.student_id WHERE p.id=? AND p.status='ACTIVE' AND s.status='ACTIVE'
      AND g.effective_from<=? AND (g.effective_until_exclusive IS NULL OR ?<g.effective_until_exclusive) AND s.id=?)`;
}

function validateDestinationOrigin(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") configurationUnavailable();
    return url.origin;
  } catch {
    configurationUnavailable();
  }
}
function randomToken(): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}
async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
function encodeBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function accessDenied(): never {
  throw new DomainError({ code: ErrorCode.ParentStudentAccessDenied, message: "Parent is not authorized for the requested Student", category: "forbidden", httpStatus: 403 });
}
function invalidHandoff(): never {
  throw new DomainError({ code: ErrorCode.PinerHandoffInvalid, message: "Piner handoff is invalid", category: "unauthorized", httpStatus: 401 });
}
function expiredHandoff(): never {
  throw new DomainError({ code: ErrorCode.PinerHandoffExpired, message: "Piner handoff is expired", category: "unauthorized", httpStatus: 401 });
}
function replayedHandoff(): never {
  throw new DomainError({ code: ErrorCode.PinerHandoffReplayed, message: "Piner handoff was already redeemed", category: "conflict", httpStatus: 409 });
}
function configurationUnavailable(): never {
  throw new DomainError({ code: ErrorCode.PinerHandoffConfigurationUnavailable, message: "Piner handoff is unavailable", category: "infrastructure", httpStatus: 503 });
}
