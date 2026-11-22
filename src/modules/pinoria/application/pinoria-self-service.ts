import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { PersonIdentityService } from "../../identity/application/person-identity-service";
import type { PersonId } from "../../identity/domain/person";
import type { PinoriaSelf, PinoriaSelfId } from "../domain/pinoria-self";

interface SelfRow { id: string; person_id: string; nickname: string | null; status: "ACTIVE" | "ARCHIVED"; created_at: string; updated_at: string; version: number }

export class PinoriaSelfService {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  async get(id: PinoriaSelfId): Promise<PinoriaSelf | null> {
    const row = await this.db.prepare(`SELECT id,person_id,nickname,status,created_at,updated_at,version FROM pinoria_selfs WHERE id=?`).bind(id).first<SelfRow>();
    return row ? mapSelf(row) : null;
  }

  async forPerson(personId: PersonId): Promise<PinoriaSelf | null> {
    const row = await this.db.prepare(`SELECT id,person_id,nickname,status,created_at,updated_at,version FROM pinoria_selfs WHERE person_id=?`).bind(personId).first<SelfRow>();
    return row ? mapSelf(row) : null;
  }

  async ensureForPerson(context: RequestContext, personId: PersonId): Promise<PinoriaSelf> {
    const current = await this.forPerson(personId);
    if (current) {
      if (current.status !== "ACTIVE") archived();
      return current;
    }
    if (!await new PersonIdentityService(this.db, this.clock).get(personId)) notFound("Person was not found");
    const id = createCanonicalId<"pinoria_self">(this.clock().valueOf());
    const at = this.clock().toISOString();
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`INSERT INTO pinoria_selfs(id,person_id,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)`).bind(id, personId, at, at),
        new AuditRepository(this.db).prepareAppend(createAuditEvent(context, "PINORIA_SELF_PROVISIONED", "pinoria_self", id, { personId }, undefined, at)),
      ]);
      return (await this.get(id))!;
    } catch (error) {
      const converged = await this.forPerson(personId);
      if (converged) {
        if (converged.status !== "ACTIVE") archived();
        return converged;
      }
      throw error;
    }
  }

  // PAP-1624: explicit BO Create rejects an existing Self; internal ensure remains unchanged.
  async createForPerson(context: RequestContext, personId: PersonId, actorUserId: CanonicalId<"access_user">, nickname: string | null = null): Promise<PinoriaSelf> {
    if (await this.forPerson(personId)) duplicate();
    if (!await new PersonIdentityService(this.db, this.clock).get(personId)) notFound("Eligible Person not found");
    const id=createCanonicalId<"pinoria_self">(this.clock().valueOf()), at=this.clock().toISOString();
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare("INSERT INTO pinoria_selfs(id,person_id,nickname,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)").bind(id,personId,nickname,at,at),
        new AuditRepository(this.db).prepareAppend(createAuditEvent(context, "PINORIA_SELF_CREATED_BY_BO", "pinoria_self", id, {personId}, {type:"user",id:actorUserId}, at)),
      ]);
    } catch (error) {
      if (await this.forPerson(personId)) duplicate();
      throw error;
    }
    return (await this.get(id))!;
  }


  /**
   * PAP-1846 / PAP-1705 PNR-AVATAR-CRUD: selected-Center Nickname-only CAS.
   * Never update identity, status, item ownership, Loadout or starter.
   */
  async updateNicknameInCenter(context: RequestContext, id: PinoriaSelfId, input: {
    centerId: CanonicalId<"center">;
    expectedSelfVersion: number;
    nickname: string | null;
    actorUserId: CanonicalId<"access_user">;
  }): Promise<PinoriaSelf> {
    if (!Number.isSafeInteger(input.expectedSelfVersion) || input.expectedSelfVersion < 1)
      throw new DomainError({code:ErrorCode.InvalidInput,message:"Expected Avatar version must be positive",category:"validation",httpStatus:400});
    // The same subject/Center admission predicate used by BO Avatar Create.
    // It is evaluated at both initial read and the atomic UPDATE to close TOCTOU.
    const scope = [
      "EXISTS (SELECT 1 FROM person_staff_member_links l",
      "JOIN workforce_staff_members s ON s.id=l.staff_member_id",
      "JOIN access_users u ON u.staff_member_id=s.id",
      "JOIN access_role_assignments a ON a.user_id=u.id",
      "JOIN access_roles r ON r.id=a.role_id JOIN centers c ON c.id=a.scope_id",
      "WHERE l.person_id=pinoria_selfs.person_id AND upper(s.status)='ACTIVE'",
      "AND u.status='active' AND a.scope_type='CENTER' AND a.scope_id=?",
      "AND a.status='active' AND r.status='active' AND c.status='active'",
      "AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?))",
      "OR EXISTS (SELECT 1 FROM person_student_profile_links l",
      "JOIN student_profile_identity_view s ON s.id=l.student_profile_id",
      "JOIN student_center_affiliations a ON a.student_profile_id=s.id",
      "JOIN centers c ON c.id=a.center_id",
      "WHERE l.person_id=pinoria_selfs.person_id AND s.status='ACTIVE'",
      "AND a.center_id=? AND c.status='active')",
    ].join(" ");
    const at=this.clock().toISOString(), center=input.centerId;
    const scopedParams=[center,at,at,center] as const;
    const visible=await this.db.prepare("SELECT id FROM pinoria_selfs WHERE id=? AND ("+scope+") LIMIT 1")
      .bind(id,...scopedParams).first<{id:string}>();
    if(!visible)notFound("Avatar was not found in selected Center");
    const current=await this.get(id);
    if(!current)notFound("Avatar was not found");
    if(current.status!=="ACTIVE"||current.version!==input.expectedSelfVersion)
      throw new DomainError({code:ErrorCode.Conflict,message:"Avatar archived or changed",category:"conflict",httpStatus:409});
    if(current.nickname===input.nickname)return current;
    const event=createAuditEvent(context,"PINORIA_SELF_NICKNAME_UPDATED_BY_BO","pinoria_self",id,
      {centerId:center,personId:current.personId,changedFields:["nickname"],previousNickname:current.nickname,nickname:input.nickname,previousVersion:current.version,nextVersion:current.version+1},
      {type:"user",id:input.actorUserId},at);
    const update=this.db.prepare(
      "UPDATE pinoria_selfs SET nickname=?,version=version+1,updated_at=? WHERE id=? AND status='ACTIVE' AND version=? AND ("+scope+")")
      .bind(input.nickname,at,id,input.expectedSelfVersion,...scopedParams);
    // SQLite changes() observes the preceding guarded UPDATE in D1's atomic batch.
    // A failed CAS must NOT append a successful audit event.
    const conditionalAudit=this.db.prepare(
      "INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) "+
      "SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1")
      .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion);
    const results=await new D1AtomicWriter(this.db).commit([update,conditionalAudit]);
    if(results[0]?.meta?.changes!==1||results[1]?.meta?.changes!==1)
      throw new DomainError({code:ErrorCode.Conflict,message:"Avatar nickname change conflicted",category:"conflict",httpStatus:409});
    const updated=await this.get(id);
    if(!updated||updated.version!==input.expectedSelfVersion+1||updated.nickname!==input.nickname)
      throw new DomainError({code:ErrorCode.Conflict,message:"Avatar nickname readback did not converge",category:"conflict",httpStatus:409});
    return updated;
  }

  async characterId(selfId: PinoriaSelfId): Promise<CanonicalId<"pinoria_character"> | null> {
    const row = await this.db.prepare(`SELECT id FROM pinoria_characters WHERE pinoria_self_id=?`).bind(selfId).first<{ id: string }>();
    return row ? parseCanonicalId<"pinoria_character">(row.id) : null;
  }
}

function mapSelf(row: SelfRow): PinoriaSelf {
  return { id: parseCanonicalId<"pinoria_self">(row.id), personId: parseCanonicalId<"person">(row.person_id), nickname: row.nickname, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at, version: row.version };
}

function duplicate(): never { throw new DomainError({code:ErrorCode.Conflict,message:"Person already has a Pinoria Self",category:"conflict",httpStatus:409}); }
function archived(): never { throw new DomainError({ code: ErrorCode.Conflict, message: "Pinoria Self is archived", category: "conflict", httpStatus: 409 }); }
function notFound(message: string): never { throw new DomainError({ code: ErrorCode.NotFound, message, category: "not_found", httpStatus: 404 }); }
