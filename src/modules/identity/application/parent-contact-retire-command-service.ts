import type { RequestContext } from "../../../app/request-context";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { ParentContactCenterEligibilityService } from "./parent-contact-center-eligibility-service";
import { currentParentCenterSql } from "./parent-contact-atomic-center-guard";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { ParentContactIdentifierId, ParentUserId } from "../domain/parent-user";
import { conditionalIdentityAudit, identityAudit, identityNotFound, identityStale, mapIdentityError } from "./identity-support";

/** PAP-1549: fail-closed internal Retire primitive; no BO/PII transport and no new grants. */
export interface ParentContactRetireCommand {
  parentUserId: ParentUserId;
  selectedCenterId: CanonicalId<"center">;
  contactIdentifierId: ParentContactIdentifierId;
  expectedParentVersion: number;
  idempotencyKeyHash: string;
  requestFingerprint: string;
}
export interface ParentContactRetireReceipt {
  parentUserId: ParentUserId;
  selectedCenterId: CanonicalId<"center">;
  contactIdentifierId: ParentContactIdentifierId;
  parentVersion: number;
  retiredAt: string;
}

const SCOPE = "identity.parent_contact.retire";

function conflict(message: string): never {
  throw new DomainError({ code: ErrorCode.Conflict, message, category: "conflict", httpStatus: 409 });
}
function invalid(): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message: "Invalid Parent Contact Retire command", category: "validation", httpStatus: 400 });
}

/** D1.batch statements are one transaction. The receipt insertion checks all guards
 * using the existing command_receipts scope CHECK (length 1..64). A failed guard
 * passes an empty scope and aborts the entire batch, including all other writes.
 * No schema changes and no secondary Parent/Contact writer are introduced.
 */
export class ParentContactRetireCommandService {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  private async replay(input: ParentContactRetireCommand): Promise<ParentContactRetireReceipt | null> {
    const row = await this.db.prepare(
      "SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?"
    ).bind(SCOPE,input.idempotencyKeyHash).first<{request_fingerprint:string;result_json:string}>();
    if (!row) return null;
    if (row.request_fingerprint !== input.requestFingerprint) conflict("Retire replay key was used for another request");
    const receipt = JSON.parse(row.result_json) as ParentContactRetireReceipt;
    if (receipt.selectedCenterId !== input.selectedCenterId || receipt.parentUserId !== input.parentUserId ||
        receipt.contactIdentifierId !== input.contactIdentifierId ||
        receipt.parentVersion !== input.expectedParentVersion + 1) conflict("Retire replay scope changed");
    return receipt;
  }

  async retire(context: RequestContext, input: ParentContactRetireCommand): Promise<ParentContactRetireReceipt> {
    if (!Number.isSafeInteger(input.expectedParentVersion) || input.expectedParentVersion < 1 ||
        !/^[a-f0-9]{64}$/.test(input.idempotencyKeyHash) ||
        !/^[a-f0-9]{64}$/.test(input.requestFingerprint) || !input.selectedCenterId) invalid();
    const previous = await this.replay(input);
    if (previous) return previous;
    const now = this.clock();
    await new ParentContactCenterEligibilityService(this.db).requireVisibleCurrentParent({
      parentUserId: input.parentUserId, centerId: input.selectedCenterId, now: now.toISOString(),
    });
    const scope = currentParentCenterSql(input.parentUserId, input.selectedCenterId, now);
    const parent = await this.db.prepare("SELECT version,status FROM parent_users WHERE id=?")
      .bind(input.parentUserId).first<{version:number;status:string}>();
    if (!parent) identityNotFound("Parent User");
    if (parent.status !== "ACTIVE" || parent.version !== input.expectedParentVersion) identityStale("Parent User");
    const current = await this.db.prepare(
      "SELECT retired_at FROM parent_contact_identifiers WHERE id=? AND parent_user_id=?"
    ).bind(input.contactIdentifierId,input.parentUserId).first<{retired_at:string|null}>();
    if (!current) identityNotFound("Parent Contact Identifier");
    if (current.retired_at) conflict("Parent Contact already retired");
    const eligible = await this.db.prepare(
      "SELECT count(*) AS count FROM parent_contact_identifiers WHERE parent_user_id=? AND id<>? AND retired_at IS NULL AND verified_at IS NOT NULL"
    ).bind(input.parentUserId,input.contactIdentifierId).first<{count:number}>();
    if (!eligible?.count) conflict("Cannot retire the last verified alternative contact");

    const at = now.toISOString();
    const receipt: ParentContactRetireReceipt = {
      parentUserId:input.parentUserId,selectedCenterId:input.selectedCenterId,
      contactIdentifierId:input.contactIdentifierId,
      parentVersion:input.expectedParentVersion+1,retiredAt:at
    };
    const receiptId = createCanonicalId<"command_receipt">();
    const guard = "EXISTS(SELECT 1 FROM parent_users p " +
      "JOIN parent_contact_identifiers c ON c.parent_user_id=p.id " +
      "WHERE p.id=? AND p.status='ACTIVE' AND p.version=? AND c.id=? AND c.retired_at IS NULL " +
      "AND EXISTS(SELECT 1 FROM parent_contact_identifiers alt WHERE alt.parent_user_id=p.id " +
      "AND alt.id<>c.id AND alt.retired_at IS NULL AND alt.verified_at IS NOT NULL) " +
      "AND " + scope.sql + ")";
    const statements: D1PreparedStatement[] = [
      this.db.prepare(
        "INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) " +
        "SELECT ?,CASE WHEN "+guard+" THEN ? ELSE '' END,?,?,?,?,?"
      ).bind(receiptId,input.parentUserId,input.expectedParentVersion,input.contactIdentifierId,...scope.binds,
        SCOPE,input.idempotencyKeyHash,input.requestFingerprint,input.contactIdentifierId,JSON.stringify(receipt),at),
      this.db.prepare(
        "UPDATE parent_contact_identifiers SET retired_at=?,is_primary=0 WHERE id=? AND parent_user_id=? AND retired_at IS NULL " +
        "AND EXISTS(SELECT 1 FROM command_receipts WHERE id=? AND command_scope=?)"
      ).bind(at,input.contactIdentifierId,input.parentUserId,receiptId,SCOPE),
      // A pending OTP for this contact must not remain usable after Retire.
      this.db.prepare(
        "UPDATE parent_auth_challenges SET cancelled_at=?,cancellation_reason='CONTACT_RETIRED',version=version+1 " +
        "WHERE parent_contact_identifier_id=? AND parent_user_id=? AND consumed_at IS NULL AND cancelled_at IS NULL AND issued_at<=?"
      ).bind(at,input.contactIdentifierId,input.parentUserId,at),
      // An OTP session issued from the retired contact must not remain usable.
      // PIN and HANDOFF sessions have different credential authorities and remain untouched.
      this.db.prepare(
        "UPDATE parent_auth_sessions SET revoked_at=?,revocation_reason='CONTACT_RETIRED',version=version+1 "
        + "WHERE parent_user_id=? AND auth_method='OTP' AND revoked_at IS NULL AND issued_at<=? "
        + "AND source_auth_challenge_id IN (SELECT c.id FROM parent_auth_challenges c "
        + "WHERE c.parent_user_id=? AND c.parent_contact_identifier_id=?)"
      ).bind(at,input.parentUserId,at,input.parentUserId,input.contactIdentifierId),
      this.db.prepare(
        "UPDATE parent_users SET updated_at=?,version=version+1 WHERE id=? AND status='ACTIVE' AND version=? " +
        "AND EXISTS(SELECT 1 FROM command_receipts WHERE id=? AND command_scope=?)"
      ).bind(at,input.parentUserId,input.expectedParentVersion,receiptId,SCOPE),
      conditionalIdentityAudit(this.db,
        identityAudit(context,"identity.parent_contact_identifier_retired","parent_contact_identifier",
          input.contactIdentifierId,{parentUserId:input.parentUserId,retired:true},at),
        "EXISTS(SELECT 1 FROM command_receipts WHERE id=? AND command_scope=?) " +
        "AND EXISTS(SELECT 1 FROM parent_users WHERE id=? AND version=?) " +
        "AND EXISTS(SELECT 1 FROM parent_contact_identifiers WHERE id=? AND parent_user_id=? AND retired_at=?)",
        [receiptId,SCOPE,input.parentUserId,receipt.parentVersion,input.contactIdentifierId,input.parentUserId,at])
    ];
    try {
      const results = await new D1AtomicWriter(this.db).commit(statements);
      if (Number(results[1]?.meta.changes ?? 0) !== 1 ||
          Number(results[4]?.meta.changes ?? 0) !== 1) conflict("Parent Contact Retire did not commit");
    } catch (error) {
      const raced = await this.replay(input);
      if (raced) return raced;
      if (String(error).includes("CHECK constraint failed") || String(error).includes("command_scope"))
        conflict("Parent Contact Retire preconditions changed");
      mapIdentityError(error);
    }
    const committed = await this.replay(input);
    if (!committed) identityStale("Parent User");
    return committed;
  }
}
