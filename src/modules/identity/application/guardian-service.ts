import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { GuardianRelationshipKind } from "../domain/models";
import { IdentityRepository } from "../infrastructure/d1/identity-repository";

export class GuardianService {
  constructor(private readonly db: D1Database) {}
  async add(context: RequestContext, parentId: CanonicalId<"parent">, studentId: CanonicalId<"student">, kind: GuardianRelationshipKind, now = new Date()): Promise<CanonicalId<"guardian_relationship">> {
    const id = createCanonicalId<"guardian_relationship">();
    const occurredAt = now.toISOString();
    await new D1AtomicWriter(this.db).commit([
      new IdentityRepository(this.db).prepareAddGuardian(id, parentId, studentId, kind, occurredAt),
      new AuditRepository(this.db).prepareAppendWhenRecordExists(createAuditEvent(context, "guardian_relationship.granted", "guardian_relationship", id, { parentId, studentId, kind }, undefined, occurredAt), "guardian_relationships", id),
    ]);
    return id;
  }
  async revoke(context: RequestContext, id: CanonicalId<"guardian_relationship">, reason: string | null, now = new Date()): Promise<void> {
    const occurredAt = now.toISOString();
    await new D1AtomicWriter(this.db).commit([
      new IdentityRepository(this.db).prepareRevokeGuardian(id, occurredAt, reason),
      new AuditRepository(this.db).prepareAppendWhenRecordExists(createAuditEvent(context, "guardian_relationship.revoked", "guardian_relationship", id, { reason }, undefined, occurredAt), "guardian_relationships", id),
    ]);
  }
}
