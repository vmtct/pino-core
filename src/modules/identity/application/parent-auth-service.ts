import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { normalizeVietnamesePhone } from "../../shared/contact-identifiers";
import { requireDate } from "../../shared/validation";
import { createSessionToken, hashSessionToken, type ParentAuthSession } from "../domain/parent-auth-session";
import { ParentAuthRepository } from "../infrastructure/d1/parent-auth-repository";

export class ParentAuthService {
  private readonly repository: ParentAuthRepository;
  private readonly audit: AuditRepository;
  private readonly writer: D1AtomicWriter;
  constructor(private readonly db: D1Database) { this.repository = new ParentAuthRepository(db); this.audit = new AuditRepository(db); this.writer = new D1AtomicWriter(db); }

  async create(context: RequestContext, input: { phone: string; childDateOfBirth: string }, now = new Date()): Promise<{ session: ParentAuthSession; token: string }> {
    const phone = normalizeVietnamesePhone(input.phone);
    const childDob = requireDate(input.childDateOfBirth, "childDateOfBirth");
    const id = createCanonicalId<"parent_auth_session">();
    const token = await createSessionToken();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.valueOf() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const event = createAuditEvent(context, "parent_auth.session_created", "parent_auth_session", id, {}, undefined, createdAt);
    await this.writer.commit([
      this.repository.prepareCreate({ id, phone, childDob, tokenHash: token.hash, createdAt, expiresAt, requestId: context.requestId }),
      this.audit.prepareAppendWhenRecordExists(event, "parent_auth_sessions", id),
    ]);
    const session = await this.repository.get(id);
    if (session === null) throw new DomainError({ code: ErrorCode.AuthenticationFailed, message: "The supplied credentials could not be verified", category: "unauthorized", httpStatus: 401 });
    return { session, token: token.raw };
  }

  async authenticate(rawToken: string | null, now = new Date()): Promise<ParentAuthSession> {
    if (!rawToken) throw unauthorized();
    const session = await this.repository.getActiveByHash(await hashSessionToken(rawToken), now.toISOString());
    if (session === null) throw unauthorized();
    return session;
  }

  async revoke(context: RequestContext, session: ParentAuthSession, now = new Date()): Promise<void> {
    const occurredAt = now.toISOString();
    await this.writer.commit([
      this.repository.prepareRevoke(session.id, session.parentId, occurredAt, context.requestId),
      this.audit.prepareAppendWhenRecordExists(createAuditEvent(context, "parent_auth.session_revoked", "parent_auth_session", session.id, {}, { type: "parent", id: session.parentId }, occurredAt), "parent_auth_sessions", session.id),
    ]);
  }
}

function unauthorized(): DomainError {
  return new DomainError({ code: ErrorCode.Unauthorized, message: "A valid parent session is required", category: "unauthorized", httpStatus: 401 });
}
