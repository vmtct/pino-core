import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { AccessService } from "./access-service";
import { AccessRepository } from "../infrastructure/d1/access-repository";
import type { AccessPrincipal, StaffMemberAccessProof } from "../domain/types";

const SUPPORT_SESSION_MS = 15 * 60 * 1000;
const TOKEN_VERSION = 1;
const TOKEN_CONTEXT = "pino-support-session-v1";
export type SupportSessionMode = "VIEW" | "ACT";

export interface SupportStaffProofProvider {
  getProof(id: CanonicalId<"staff_member">): Promise<StaffMemberAccessProof | null>;
}

interface SupportTokenPayload {
  v: 1;
  sid: string;
  actorUserId: string;
  subjectUserId: string;
  mode: SupportSessionMode;
  reason: string;
  issuedAt: string;
  expiresAt: string;
}

interface SupportAuditRow {
  actor_id: string | null;
  subject_id: string | null;
  payload_json: string;
}

export interface SupportSessionResolution {
  sessionId: CanonicalId<"support_session">;
  mode: SupportSessionMode;
  reason: string;
  expiresAt: string;
  actor: AccessPrincipal;
  subject: AccessPrincipal;
}

export interface SupportSessionIssueResult extends SupportSessionResolution {
  token: string;
}

export function supportRequestContext(context: RequestContext, support: SupportSessionResolution): RequestContext {
  return {
    ...context,
    actor: {
      actorType: "user",
      actorId: support.actor.userId,
      subject: support.actor.externalSubject,
      email: support.actor.email,
      support: {
        sessionId: support.sessionId,
        mode: support.mode,
        subjectUserId: support.subject.userId,
        subjectStaffMemberId: support.subject.staffMemberId,
      },
    },
  };
}

export type SupportRuntimeSurface = "WORKFORCE" | "TOS_LEARNING";

const ACT_WORKFORCE_MUTATIONS = new Set([
  "PATCH profile",
  "POST duty/briefing/acknowledge",
  "POST duty/checkout-exceptions",
  "POST check-in-exceptions",
  "POST timekeeping/check-in",
  "POST timekeeping/check-out",
]);

export function assertSupportRequestAllowed(
  mode: SupportSessionMode,
  method: string,
  path: string,
  surface: SupportRuntimeSurface,
): void {
  const normalizedMethod = method.toUpperCase();
  const normalizedPath = path.replace(/^\/+|\/+$/g, "");
  if (normalizedMethod === "GET" || normalizedMethod === "HEAD") return;
  if (mode === "VIEW") {
    throw new DomainError({
      code: ErrorCode.AccessSupportSessionReadOnly,
      message: "View-as support sessions cannot perform mutations",
      category: "forbidden",
      httpStatus: 403,
    });
  }
  const workforceTrainingMutation =
    surface === "WORKFORCE"
    && normalizedMethod === "POST"
    && /^training\/assignments\/[0-9a-f-]{36}\/(lessons\/complete|assessment)$/.test(normalizedPath);
  if (
    surface !== "WORKFORCE"
    || (!ACT_WORKFORCE_MUTATIONS.has(`${normalizedMethod} ${normalizedPath}`) && !workforceTrainingMutation)
  ) {
    throw new DomainError({
      code: ErrorCode.AccessSupportSessionActionNotAllowed,
      message: "Act-as support sessions are limited to audited Workforce self-service mutations",
      category: "forbidden",
      httpStatus: 403,
    });
  }
}

export class SupportSessionService {
  constructor(
    private readonly db: D1Database,
    private readonly secret: string,
    private readonly staffProofProvider: SupportStaffProofProvider,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async issue(
    context: RequestContext,
    actor: AccessPrincipal,
    input: { subjectUserId: CanonicalId<"access_user">; mode: SupportSessionMode; reason: string },
  ): Promise<SupportSessionIssueResult> {
    this.assertConfigured();
    const access = new AccessService(this.db);
    await access.authorize(actor, "access.support.impersonate", {});
    if (actor.userId === input.subjectUserId) denied("A support session cannot target the acting user");
    const mode = supportMode(input.mode);
    const reason = supportReason(input.reason);
    const at = this.clock().toISOString();
    const sessionId = createCanonicalId<"support_session">();
    const subject = await this.principal(input.subjectUserId, "subject", sessionId);
    await this.assertTargetEligible(subject, at);
    const expiresAt = new Date(Date.parse(at) + SUPPORT_SESSION_MS).toISOString();
    const payload: SupportTokenPayload = {
      v: TOKEN_VERSION,
      sid: sessionId,
      actorUserId: actor.userId,
      subjectUserId: subject.userId,
      mode,
      reason,
      issuedAt: at,
      expiresAt,
    };
    const token = await this.sign(payload);
    await this.db.batch([new AuditRepository(this.db).prepareAppend(createAuditEvent(
      context,
      "ACCESS_SUPPORT_SESSION_STARTED",
      "access_user",
      subject.userId,
      { supportSessionId: sessionId, mode, reason, expiresAt, subjectStaffMemberId: subject.staffMemberId },
      { type: "user", id: actor.userId },
      at,
    ))]);
    return { token, sessionId, mode, reason, expiresAt, actor, subject };
  }

  async resolve(token: string): Promise<SupportSessionResolution> {
    this.assertConfigured();
    const bound = await this.boundToken(token, true);
    if (await this.endAuditExists(bound.sessionId, bound.subjectUserId)) invalid();

    const actor = await this.principal(bound.actorUserId, "actor", bound.sessionId);
    const subject = await this.principal(bound.subjectUserId, "subject", bound.sessionId);
    await new AccessService(this.db).authorize(actor, "access.support.impersonate", {});
    await this.assertTargetEligible(subject, this.clock().toISOString());

    return {
      sessionId: bound.sessionId,
      mode: bound.payload.mode,
      reason: bound.payload.reason,
      expiresAt: bound.payload.expiresAt,
      actor,
      subject,
    };
  }

  async revoke(context: RequestContext, token: string, reason = "Support session exited"): Promise<{ revoked: true }> {
    if (!token) return { revoked: true };
    this.assertConfigured();
    let bound: Awaited<ReturnType<SupportSessionService["boundToken"]>>;
    try {
      bound = await this.boundToken(token, false);
    } catch (error) {
      if (error instanceof DomainError && error.code === ErrorCode.AccessSupportSessionInvalid) return { revoked: true };
      throw error;
    }
    if (await this.endAuditExists(bound.sessionId, bound.subjectUserId)) return { revoked: true };

    const at = this.clock().toISOString();
    const normalizedReason = reason.trim().slice(0, 240) || "Support session exited";
    await this.db.batch([new AuditRepository(this.db).prepareAppend(createAuditEvent(
      {
        ...context,
        actor: {
          actorType: "user",
          actorId: bound.actorUserId,
          subject: `support-actor:${bound.actorUserId}`,
        },
      },
      "ACCESS_SUPPORT_SESSION_ENDED",
      "access_user",
      bound.subjectUserId,
      { supportSessionId: bound.sessionId, mode: bound.payload.mode, reason: normalizedReason },
      { type: "user", id: bound.actorUserId },
      at,
    ))]);
    return { revoked: true };
  }

  private async boundToken(token: string, requireUnexpired: boolean): Promise<{
    payload: SupportTokenPayload;
    sessionId: CanonicalId<"support_session">;
    actorUserId: CanonicalId<"access_user">;
    subjectUserId: CanonicalId<"access_user">;
  }> {
    const payload = await this.verify(token);
    const now = this.clock().getTime();
    const issued = Date.parse(payload.issuedAt);
    const expires = Date.parse(payload.expiresAt);
    if (
      !Number.isFinite(issued)
      || !Number.isFinite(expires)
      || expires - issued !== SUPPORT_SESSION_MS
      || now < issued - 60_000
      || (requireUnexpired && now >= expires)
    ) invalid();

    const sessionId = parseCanonicalId<"support_session">(payload.sid);
    const actorUserId = parseCanonicalId<"access_user">(payload.actorUserId);
    const subjectUserId = parseCanonicalId<"access_user">(payload.subjectUserId);
    const start = await this.startAudit(sessionId, subjectUserId);
    if (!start || start.actor_id !== actorUserId || start.subject_id !== subjectUserId) invalid();
    const startPayload = parseAuditPayload(start.payload_json);
    if (
      startPayload.supportSessionId !== sessionId
      || startPayload.mode !== payload.mode
      || startPayload.reason !== payload.reason
      || startPayload.expiresAt !== payload.expiresAt
    ) invalid();
    return { payload, sessionId, actorUserId, subjectUserId };
  }

  private async assertTargetEligible(subject: AccessPrincipal, at: string): Promise<void> {
    if (!subject.staffMemberId) denied("Support impersonation is Staff-only");
    const staffProof = await this.staffProofProvider.getProof(subject.staffMemberId);
    if (!staffProof || staffProof.staffMemberId !== subject.staffMemberId || !staffProof.active) {
      denied("Only active Staff can be impersonated");
    }
    const grants = await new AccessRepository(this.db).listEffectiveGrants(subject.userId, at);
    if (grants.some((grant) => grant.permissionKey === "team.bo.access" || grant.permissionKey === "access.support.impersonate")) {
      denied("Manager, Founder, and support-capable identities cannot be impersonated");
    }
  }

  private async principal(
    userId: CanonicalId<"access_user">,
    kind: "actor" | "subject",
    sessionId: CanonicalId<"support_session">,
  ): Promise<AccessPrincipal> {
    const row = await this.db.prepare(`SELECT
      u.id,u.staff_member_id,u.status,
      COALESCE(
        p.login_identifier,
        (SELECT MIN(e.normalized_email) FROM access_user_external_identities e WHERE e.user_id=u.id),
        (SELECT normalized_email FROM access_bootstrap_state b WHERE b.founder_user_id=u.id LIMIT 1)
      ) email
      FROM access_users u
      LEFT JOIN access_staff_password_credentials p ON p.user_id=u.id
      WHERE u.id=?`).bind(userId).first<{ id: string; staff_member_id: string | null; status: string; email: string | null }>();
    if (!row || row.status !== "active" || !row.email) invalid();
    if (kind === "subject" && !row.staff_member_id) invalid();
    return {
      userId: parseCanonicalId<"access_user">(row.id),
      staffMemberId: row.staff_member_id ? parseCanonicalId<"staff_member">(row.staff_member_id) : null,
      externalProvider: "support",
      externalSubject: kind === "actor" ? `support-actor:${row.id}` : `support-subject:${sessionId}:${row.id}`,
      email: row.email,
    };
  }

  private startAudit(sessionId: CanonicalId<"support_session">, subjectUserId: CanonicalId<"access_user">): Promise<SupportAuditRow | null> {
    return this.db.prepare(`SELECT actor_id,subject_id,payload_json
      FROM audit_events
      WHERE action='ACCESS_SUPPORT_SESSION_STARTED'
        AND subject_type='access_user' AND subject_id=?
        AND json_extract(payload_json,'$.supportSessionId')=?
      ORDER BY occurred_at DESC LIMIT 1`).bind(subjectUserId, sessionId).first<SupportAuditRow>();
  }

  private async endAuditExists(sessionId: CanonicalId<"support_session">, subjectUserId: CanonicalId<"access_user">): Promise<boolean> {
    const row = await this.db.prepare(`SELECT 1 present FROM audit_events
      WHERE action='ACCESS_SUPPORT_SESSION_ENDED'
        AND subject_type='access_user' AND subject_id=?
        AND json_extract(payload_json,'$.supportSessionId')=?
      LIMIT 1`).bind(subjectUserId, sessionId).first<{ present: number }>();
    return Boolean(row);
  }

  private async sign(payload: SupportTokenPayload): Promise<string> {
    const encoded = base64url(new TextEncoder().encode(JSON.stringify(payload)));
    const key = await supportKey(this.secret, ["sign"]);
    const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${TOKEN_CONTEXT}.${encoded}`));
    return `${encoded}.${base64url(new Uint8Array(signature))}`;
  }

  private async verify(token: string): Promise<SupportTokenPayload> {
    if (!token || token.length > 4096) invalid();
    const [encoded, signature, extra] = token.split(".");
    if (!encoded || !signature || extra !== undefined) invalid();
    let payload: unknown;
    try { payload = JSON.parse(new TextDecoder().decode(base64urlDecode(encoded))); }
    catch { invalid(); }
    let signatureBytes: ArrayBuffer;
    try { signatureBytes = base64urlDecode(signature); }
    catch { invalid(); }
    const key = await supportKey(this.secret, ["verify"]);
    const valid = await crypto.subtle.verify("HMAC", key, signatureBytes, new TextEncoder().encode(`${TOKEN_CONTEXT}.${encoded}`));
    if (!valid || !isPayload(payload)) invalid();
    return payload;
  }

  private assertConfigured(): void {
    if (this.secret.trim().length < 32) {
      throw new DomainError({
        code: ErrorCode.AccessStaffPasswordConfigurationUnavailable,
        message: "Support session signing key is unavailable",
        category: "infrastructure",
        httpStatus: 503,
      });
    }
  }
}

function isPayload(value: unknown): value is SupportTokenPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return row.v === TOKEN_VERSION
    && typeof row.sid === "string"
    && typeof row.actorUserId === "string"
    && typeof row.subjectUserId === "string"
    && (row.mode === "VIEW" || row.mode === "ACT")
    && typeof row.reason === "string"
    && typeof row.issuedAt === "string"
    && typeof row.expiresAt === "string";
}

function parseAuditPayload(value: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch { return {}; }
}

function supportMode(value: string): SupportSessionMode {
  if (value === "VIEW" || value === "ACT") return value;
  denied("Support session mode must be VIEW or ACT");
}

function supportReason(value: string): string {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (normalized.length < 3 || normalized.length > 500) denied("Support session reason must be between 3 and 500 characters");
  return normalized;
}

function denied(message: string): never {
  throw new DomainError({ code: ErrorCode.AccessSupportSessionDenied, message, category: "forbidden", httpStatus: 403 });
}

function invalid(): never {
  throw new DomainError({ code: ErrorCode.AccessSupportSessionInvalid, message: "Support session is invalid or expired", category: "unauthorized", httpStatus: 401 });
}

async function supportKey(secret: string, usages: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, usages);
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

function base64urlDecode(value: string): ArrayBuffer {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - value.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0)).buffer;
}
