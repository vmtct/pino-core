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
