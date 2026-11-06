import type { RequestContext } from "../../../app/request-context";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { ParentContactCenterEligibilityService } from "./parent-contact-center-eligibility-service";
import { currentParentCenterSql } from "./parent-contact-atomic-center-guard";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import {
  normalizeParentContact,
  type ParentContactIdentifierId,
  type ParentContactIdentifierType,
  type ParentUserId,
} from "../domain/parent-user";
import { conditionalIdentityAudit, identityAudit, identityNotFound, identityStale, mapIdentityError } from "./identity-support";

/** PAP-1549: internal atomic contact-add primitive. No public BO transport/PII-reveal grant yet. */
export interface ParentContactAddCommand {
  parentUserId: ParentUserId;
  selectedCenterId: CanonicalId<"center">;
  expectedParentVersion: number;
  identifierType: ParentContactIdentifierType;
  value: string;
  isPrimary: boolean;
  idempotencyKeyHash: string;
  requestFingerprint: string;
}
export interface ParentContactAddReceipt {
  parentUserId: ParentUserId;
  selectedCenterId: CanonicalId<"center">;
  parentVersion: number;
  contactIdentifierId: ParentContactIdentifierId;
}

const SCOPE = "identity.parent_contact.add";

function conflict(message: string): never {
  throw new DomainError({code: ErrorCode.Conflict, message, category: "conflict", httpStatus: 409});
}
function invalid(message: string): never {
  throw new DomainError({code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400});
}

export class ParentContactCommandService {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  private async replay(input: ParentContactAddCommand): Promise<ParentContactAddReceipt | null> {
    const row = await this.db.prepare(
      "SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?"
    ).bind(SCOPE,input.idempotencyKeyHash).first<{request_fingerprint:string;result_json:string}>();
    if (!row) return null;
    if (row.request_fingerprint !== input.requestFingerprint) conflict("Parent contact replay key was used for a different request");
    const receipt = JSON.parse(row.result_json) as ParentContactAddReceipt;
    if (receipt.parentUserId !== input.parentUserId || receipt.selectedCenterId !== input.selectedCenterId) conflict("Parent contact replay key was used for a different Parent or Center");
    if (receipt.parentVersion !== input.expectedParentVersion + 1) conflict("Parent contact replay expected version changed");
    return receipt;
  }

  async add(context: RequestContext, input: ParentContactAddCommand): Promise<ParentContactAddReceipt> {
    if (!Number.isSafeInteger(input.expectedParentVersion) || input.expectedParentVersion < 1 ||
        !/^[a-f0-9]{64}$/.test(input.idempotencyKeyHash) ||
        !/^[a-f0-9]{64}$/.test(input.requestFingerprint) ||
        typeof input.isPrimary !== "boolean" || !input.selectedCenterId) invalid("Invalid Parent Contact command");
    const prior = await this.replay(input);
    if (prior) return prior;
    const now = this.clock();
    await new ParentContactCenterEligibilityService(this.db).requireVisibleCurrentParent({
      parentUserId: input.parentUserId, centerId: input.selectedCenterId, now: now.toISOString(),
    });
    const scope = currentParentCenterSql(input.parentUserId, input.selectedCenterId, now);
    const normalized = normalizeParentContact(input.identifierType, input.value);
    const parent = await this.db.prepare("SELECT version,status FROM parent_users WHERE id=?")
      .bind(input.parentUserId).first<{version:number;status:string}>();
    if (!parent) identityNotFound("Parent User");
    if (parent.status !== "ACTIVE" || parent.version !== input.expectedParentVersion) identityStale("Parent User");

    const at = now.toISOString();
    const contactId = createCanonicalId<"parent_contact_identifier">();
    const receipt: ParentContactAddReceipt = {
      parentUserId: input.parentUserId,
      selectedCenterId: input.selectedCenterId,
      parentVersion: input.expectedParentVersion + 1,
      contactIdentifierId: contactId,
    };
    // D1.batch is atomic. Conditional INSERT runs BEFORE the version UPDATE, so a stale
    // writer inserts nothing. Audit and receipt both depend on this exact new contact id.
    // A concurrent writer cannot interleave inside the batch; duplicate contact/primary
    // index failure rolls back every statement, including the version increment.
    const statements: D1PreparedStatement[] = [
      this.db.prepare(
        "INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at,retired_at) " +
        "SELECT ?,?,?,?,?,NULL,?,NULL WHERE EXISTS (SELECT 1 FROM parent_users WHERE id=? AND status='ACTIVE' AND version=?) AND " + scope.sql
      ).bind(contactId,input.parentUserId,input.identifierType,normalized,input.isPrimary?1:0,at,input.parentUserId,input.expectedParentVersion,...scope.binds),
      conditionalIdentityAudit(this.db,
        identityAudit(context,"identity.parent_contact_identifier_added","parent_contact_identifier",contactId,{
          parentUserId:input.parentUserId,identifierType:input.identifierType,isPrimary:input.isPrimary
        },at),
        "EXISTS(SELECT 1 FROM parent_contact_identifiers WHERE id=?)", [contactId]),
      this.db.prepare(
        "INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) " +
        "SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM parent_contact_identifiers WHERE id=?)"
      ).bind(createCanonicalId<"command_receipt">(),SCOPE,input.idempotencyKeyHash,input.requestFingerprint,contactId,JSON.stringify(receipt),at,contactId),
      this.db.prepare(
        "UPDATE parent_users SET version=version+1,updated_at=? WHERE id=? AND status='ACTIVE' AND version=? " +
        "AND EXISTS(SELECT 1 FROM parent_contact_identifiers WHERE id=?)"
      ).bind(at,input.parentUserId,input.expectedParentVersion,contactId),
    ];
    try { await new D1AtomicWriter(this.db).commit(statements); }
    catch (error) {
      const raced = await this.replay(input);
      if (raced) return raced;
      mapIdentityError(error);
    }
    const committed = await this.replay(input);
    if (!committed) identityStale("Parent User");
    const updated = await this.db.prepare("SELECT version FROM parent_users WHERE id=?")
      .bind(input.parentUserId).first<{version:number}>();
    if (!updated || updated.version !== receipt.parentVersion) identityStale("Parent User");
    return committed;
  }
}
