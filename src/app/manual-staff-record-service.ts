// PAP-2358 · HO Manual Staff Creation / WFM-STAFF.
// Record-only slice, not mounted until receipt migration and transport admission.
import type { RequestContext } from "./request-context";
import { normalizeManualStaffProfile, type ManualStaffProfile } from "./manual-staff-profile";
import { resolveManualStaffPersonIntent, type ManualStaffPersonSnapshot } from "./manual-staff-person-intent";
import { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { preparePersonBootstrap, prepareExplicitPersonRoleLink } from "../modules/identity/application/person-actor-bootstrap";
import { prepareStaffRecordCreation } from "../modules/workforce/application/staff-record-creation";
import { AuditRepository } from "../platform/audit/audit-repository";
import { createAuditEvent } from "../platform/audit/audit-factory";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";
import { D1AtomicWriter, type AtomicWriter } from "../platform/persistence/atomic-writer";
import { commandReplayEvidence } from "../transport/command-replay-evidence";

export interface ManualStaffRecordResult {
  staffMemberId: CanonicalId<"staff_member">;
  personId: CanonicalId<"person">;
  membershipId: CanonicalId<"staff_center_membership">;
  centerId: CanonicalId<"center">;
  accessState: "NOT_PROVISIONED";
}
interface Receipt extends ManualStaffRecordResult {
  fingerprint: string;
  scheme: string;
}
type PersonRow = ManualStaffPersonSnapshot["person"] & { staffLink: number };

function conflict(): never {
  throw new DomainError({ code: ErrorCode.Conflict, message: "Manual Staff creation conflicts with canonical state", category: "conflict", httpStatus: 409 });
}
function denied(): never {
  throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Actual Founder identity required", category: "forbidden", httpStatus: 403 });
}

export class ManualStaffRecordService {
  private readonly access: AccessService;
  constructor(private readonly db: D1Database, private readonly writer: AtomicWriter = new D1AtomicWriter(db)) {
    this.access = new AccessService(db);
  }
  private async authorize(principal: AccessPrincipal, centerId: CanonicalId<"center">): Promise<void> {
    if (principal.externalProvider === "support") denied();
    await this.access.authorizeFounderHo(principal);
    if (!await this.access.hasFounderCenterAuthority(principal, centerId)) denied();
  }
  async execute(context: RequestContext, principal: AccessPrincipal, input: unknown, idempotencyKey: string): Promise<ManualStaffRecordResult> {
    if (principal.externalProvider === "support") denied();
    await this.access.authorizeFounderHo(principal);
    const profile = normalizeManualStaffProfile(input);
    await this.authorize(principal, profile.centerId);
    const evidence = await commandReplayEvidence({
      method: "POST", path: "ho/workforce/manual-staff-record",
      idempotencyKey, body: { actorUserId: principal.userId, profile },
    });
    const prior = await this.receipt(principal, profile, evidence.idempotencyKeyHash);
    if (prior) return this.replay(prior, evidence.requestFingerprint);
    const row = await this.db.prepare(
      "SELECT p.id,p.mobile,p.full_name fullName,p.gender,p.birth_year birthYear,p.birth_month birthMonth,p.birth_day birthDay,p.birth_precision birthPrecision,p.version, EXISTS(SELECT 1 FROM person_staff_member_links l WHERE l.person_id=p.id) staffLink FROM persons p WHERE " +
      (profile.existingPersonId === null ? "p.mobile=?" : "p.id=?"),
    ).bind(profile.existingPersonId ?? profile.mobile).first<PersonRow>();
    const intent = resolveManualStaffPersonIntent(profile, row ? { person: row, hasStaffLink: Boolean(row.staffLink) } : null);
    const at = new Date().toISOString(), staffMemberId = createCanonicalId<"staff_member">();
    const membershipId = createCanonicalId<"staff_center_membership">(), receiptId = createCanonicalId<"manual_staff_creation_receipt">();
    const auditContext: RequestContext = { requestId: context.requestId, environment: context.environment,
      actor: { actorType: "user", actorId: principal.userId, subject: principal.externalSubject } };
    // Commit-time equivalent of the actual Founder predicate, including principal linkage.
    const guard = this.db.prepare(`SELECT CASE WHEN EXISTS(
      SELECT 1 FROM access_users u JOIN access_role_assignments a ON a.user_id=u.id JOIN access_roles r ON r.id=a.role_id
      WHERE u.id=? AND u.status='active' AND u.staff_member_id IS ?
      AND a.status='active' AND r.status='active' AND r.role_key='founder' AND r.role_type='system'
      AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
      AND julianday(a.effective_from)<=julianday('now') AND (a.effective_until IS NULL OR julianday(a.effective_until)>julianday('now'))
      ) THEN 1 ELSE abs(-9223372036854775808) END AS founder_commit_guard`).bind(principal.userId, principal.staffMemberId);
    const staff = prepareStaffRecordCreation(this.db, auditContext, principal, {
      displayLabel: profile.displayLabel, email: profile.email, mobile: profile.mobile, gender: profile.gender,
      dateOfBirth: profile.dateOfBirth, personBootstrap: false,
    }, staffMemberId, at);
    const actor = { kind: "STAFF" as const, actorId: staffMemberId };
    const person = intent.kind === "CREATE_NEW" ? preparePersonBootstrap(this.db, auditContext, actor, at, profile.mobile, profile.personDemographics)
      : { personId: intent.personId, statements: [
          this.db.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM persons p WHERE p.id=? AND p.version=? AND p.mobile=?
            AND NOT EXISTS(SELECT 1 FROM person_staff_member_links l WHERE l.person_id=p.id))
            THEN 1 ELSE abs(-9223372036854775808) END AS person_commit_guard`).bind(intent.personId, intent.expectedVersion, profile.mobile),
          ...prepareExplicitPersonRoleLink(this.db, auditContext, actor, intent.personId, at),
        ] };
    const result: ManualStaffRecordResult = { staffMemberId, personId: person.personId, membershipId, centerId: profile.centerId, accessState: "NOT_PROVISIONED" };
    const statements = [
      guard, ...staff.statements, ...person.statements,
      this.db.prepare(`INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id)
        VALUES(?,?,?,'ACTIVE','HO_MANUAL_CREATE',?,?,?,?,?)`).bind(membershipId,staffMemberId,profile.centerId,receiptId,at,principal.userId,at,principal.userId),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(auditContext,"WORKFORCE_MANUAL_STAFF_CREATED","staff_member",staffMemberId,
        { personId: person.personId, membershipId, centerId: profile.centerId, accessState: result.accessState, receiptId },{type:"user",id:principal.userId},at)),
      this.db.prepare(`INSERT INTO workforce_manual_staff_creation_receipts(id,actor_user_id,center_id,key_hash,request_fingerprint,fingerprint_scheme,staff_member_id,person_id,membership_id,access_user_id,assignment_id,committed_at)
        VALUES(?,?,?,?,?,'PROFILE_SHA256_V1',?,?,?,NULL,NULL,?)`).bind(receiptId,principal.userId,profile.centerId,evidence.idempotencyKeyHash,evidence.requestFingerprint,staffMemberId,person.personId,membershipId,at),
    ];
    try {
      await this.writer.commit(statements);
      return result;
    } catch (cause) {
      await this.authorize(principal, profile.centerId);
      const raced = await this.receipt(principal, profile, evidence.idempotencyKeyHash);
      if (raced) return this.replay(raced, evidence.requestFingerprint);
      // Recheck current state without leaking database statements or profile values.
      if (/unique|constraint|foreign key|integer overflow|MANUAL_STAFF_RECEIPT|STAFF_CENTER_MEMBERSHIP/i.test(String(cause))) conflict();
      throw new DomainError({ code: ErrorCode.DatabaseUnavailable, message: "Manual Staff persistence is unavailable", category: "infrastructure", httpStatus: 503 });
    }
  }
  private receipt(principal: AccessPrincipal, profile: ManualStaffProfile, keyHash: string): Promise<Receipt | null> {
    return this.db.prepare(`SELECT staff_member_id staffMemberId,person_id personId,membership_id membershipId,center_id centerId,
      'NOT_PROVISIONED' accessState,request_fingerprint fingerprint,fingerprint_scheme scheme
      FROM workforce_manual_staff_creation_receipts WHERE actor_user_id=? AND center_id=? AND key_hash=?`)
      .bind(principal.userId,profile.centerId,keyHash).first<Receipt>();
  }
  private replay(receipt: Receipt, fingerprint: string): ManualStaffRecordResult {
    if (receipt.scheme !== "PROFILE_SHA256_V1" || receipt.fingerprint !== fingerprint) conflict();
    const { staffMemberId, personId, membershipId, centerId, accessState } = receipt;
    return { staffMemberId, personId, membershipId, centerId, accessState };
  }
}
