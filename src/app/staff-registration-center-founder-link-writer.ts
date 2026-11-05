/**
 * PAP-1406 / PAP-220 — Founder-only Center Staff registration link command.
 *
 * This Core service is not exposed by a transport until MIG-0168 is admitted.
 * Founder authorization happens before D1 reads, HMAC derivation or writes.
 * Link mutation, exactly-once audit and CAS share one atomic D1 batch.
 * NO Access account, credential or legacy global registration writer.
 */
import type { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, parseCanonicalId } from "../platform/ids/canonical-id";
import { D1AtomicWriter } from "../platform/persistence/atomic-writer";
import {
  deriveCenterRegistrationToken,
  digestCenterRegistrationToken,
  importCenterRegistrationSigningKey,
  type CenterLinkToken,
  type RegistrationCenterId,
} from "./staff-registration-center-contract";

interface LinkRow { token_sha256: string; enabled: number; version: number }
interface AuditRow {
  center_id: string;
  actor_user_id: string;
  next_enabled: number;
  resulting_version: number;
}
export interface FounderCenterLinkCommand {
  readonly enabled: boolean;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
}
export interface FounderCenterLinkCommandResult {
  readonly centerId: RegistrationCenterId;
  readonly token: CenterLinkToken;
  readonly enabled: boolean;
  readonly version: number;
  readonly replayed: boolean;
}

export class StaffCenterRegistrationFounderLinkWriter {
  constructor(
    private readonly db: D1Database,
    private readonly access: Pick<AccessService,"authorizeFounderHo">,
    private readonly signingKeyBase64Url: string,
  ) {}

  async setEnabled(
    principal: AccessPrincipal,
    centerIdInput: unknown,
    input: FounderCenterLinkCommand,
  ): Promise<FounderCenterLinkCommandResult> {
    await this.access.authorizeFounderHo(principal);

    if(typeof centerIdInput!=="string" || !isCanonicalId(centerIdInput))
      invalid("Invalid Center ID");
    if(!input || typeof input.enabled!=="boolean" ||
      !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion<0 ||
      typeof input.idempotencyKey!=="string" ||
      input.idempotencyKey.trim().length<8 || input.idempotencyKey.length>128)
      invalid("Invalid Staff link command or idempotency key");

    const centerId=parseCanonicalId<"center">(centerIdInput);
    const key=await importCenterRegistrationSigningKey(this.signingKeyBase64Url);
    const token=await deriveCenterRegistrationToken(centerId,key);
    const tokenHash=await digestCenterRegistrationToken(token);
    const identity=principal.userId;
    const replayHash=await digest("pino.staff-center-link-command.v1:"+identity+":"+centerId+":"+input.idempotencyKey.trim());
    const target=input.enabled ? 1 : 0;
    const replay=await this.receipt(replayHash);
    if(replay) return this.replayResult(replay,centerId,identity,target,token);

    const center=await this.db.prepare("SELECT id FROM centers WHERE id=? LIMIT 1").bind(centerId).first<{id:string}>();
    if(!center || center.id!==centerId) notFound("Center not found");

    const current=await this.db.prepare(`SELECT token_sha256,enabled,version
      FROM workforce_staff_center_registration_links WHERE center_id=? LIMIT 1`)
      .bind(centerId).first<LinkRow>();
    if(current && (current.token_sha256!==tokenHash ||
      (current.enabled!==0 && current.enabled!==1) ||
      !Number.isSafeInteger(current.version) || current.version<1))
      conflict("Registration link state needs reconciliation");
    if((current?.version ?? 0)!==input.expectedVersion)
      conflict("Stale Center registration link version");

    // Already OFF, without initialization: avoid unnecessary new D1 state.
    if(!current && !input.enabled)
      return {centerId,token,enabled:false,version:0,replayed:false};
    // No-op: real state changes alone are recorded in the immutable audit.
    if(current && current.enabled===target)
      return {centerId,token,enabled:input.enabled,version:current.version,replayed:false};

    const at=new Date().toISOString();
    const nextVersion=(current?.version ?? 0)+1;
    const eventId=createCanonicalId<"staff_center_link_event">();
    const stateStatement=current
      ? this.db.prepare(`UPDATE workforce_staff_center_registration_links
          SET enabled=?,version=?,updated_at=?,updated_by_user_id=?
          WHERE center_id=? AND version=? AND enabled=? AND token_sha256=?`)
          .bind(target,nextVersion,at,identity,centerId,current.version,current.enabled,tokenHash)
      : this.db.prepare(`INSERT OR IGNORE INTO workforce_staff_center_registration_links
          (center_id,token_sha256,enabled,version,created_at,updated_at,updated_by_user_id)
          VALUES(?,?,?,1,?,?,?)`)
          .bind(centerId,tokenHash,target,at,at,identity);

    // SQLite changes() refers to preceding state INSERT/UPDATE in this SAME
    // atomic batch. A stale CAS creates no event; never audit a failed update.
    const eventStatement=this.db.prepare(`INSERT INTO workforce_staff_center_registration_link_events
      (id,center_id,actor_user_id,previous_enabled,next_enabled,resulting_version,idempotency_key_hash,changed_at)
      SELECT ?,?,?,?,?,?,?,? WHERE changes()=1`)
      .bind(eventId,centerId,identity,current?.enabled ?? 0,target,nextVersion,replayHash,at);

    try {
      await new D1AtomicWriter(this.db).commit([stateStatement,eventStatement]);
    } catch(error) {
      // Concurrent identical commands may lose a UNIQUE race. Return the
      // committed receipt only when actor, Center and desired state match.
      const raced=await this.receipt(replayHash);
      if(raced) return this.replayResult(raced,centerId,identity,target,token);
      throw error;
    }
    const committed=await this.receipt(replayHash);
    if(!committed) conflict("Registration link changed concurrently");
    return this.replayResult(committed,centerId,identity,target,token,false);
  }

  private async receipt(hash:string):Promise<AuditRow|null> {
    return this.db.prepare(`SELECT center_id,actor_user_id,next_enabled,resulting_version
      FROM workforce_staff_center_registration_link_events WHERE idempotency_key_hash=? LIMIT 1`)
      .bind(hash).first<AuditRow>();
  }

  private replayResult(
    row:AuditRow,centerId:RegistrationCenterId,actorId:string,target:number,
    token:CenterLinkToken,replayed=true,
  ):FounderCenterLinkCommandResult {
    if(row.center_id!==centerId || row.actor_user_id!==actorId ||
      row.next_enabled!==target || !Number.isSafeInteger(row.resulting_version) || row.resulting_version<1)
      conflict("Idempotency key used for different link command");
    return {centerId,token,enabled:target===1,version:row.resulting_version,replayed};
  }
}

async function digest(value:string):Promise<string> {
  const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));
  return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
}
function invalid(message:string):never {
  throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});
}
function notFound(message:string):never {
  throw new DomainError({code:ErrorCode.NotFound,message,category:"not_found",httpStatus:404});
}
function conflict(message:string):never {
  throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});
}
