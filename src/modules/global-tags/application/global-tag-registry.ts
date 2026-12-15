/** PAP-2839 — internal persistence service. Authenticated ACL admission belongs to PAP-2840. */
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CommandReplayEvidence } from "../../../transport/command-replay-evidence";
import {
  parseTagDraft, parseTagPatch, parseTagArchive, assertActiveTagVersion,
  TagContractError, type TagDefinition, type TagId, type TagColor, type TagStatus
} from "../domain/tag-definition";

interface TagRow {
  id: string; tag_key: string; label: string; description: string | null; color: TagColor;
  status: TagStatus; version: number; created_at: string; created_by_user_id: string;
  updated_at: string; updated_by_user_id: string;
}
export interface TagCommandContext {
  readonly actorId: CanonicalId<"access_user">;
  readonly requestId: CanonicalId<"request">;
  readonly environment: "development" | "staging";
  readonly replay: CommandReplayEvidence;
}
export interface TagWriteResult { definition: TagDefinition; replayed: boolean }
function fail(message: string, status: 400 | 403 | 404 | 409 | 422): never {
  throw new DomainError({ code: status === 404 ? ErrorCode.NotFound : status === 409 ? ErrorCode.Conflict :
    status === 403 ? ErrorCode.AccessPermissionDenied : ErrorCode.InvalidInput,
    message, httpStatus: status, category: status === 404 ? "not_found" : status === 409 ? "conflict" :
      status === 403 ? "forbidden" : "validation" });
}
function parse<T>(fn: () => T): T {
  try { return fn(); } catch (e) { if (e instanceof TagContractError) fail(e.code,e.status); throw e; }
}
function map(row: TagRow): TagDefinition {
  return { id: parseCanonicalId<"global_tag">(row.id), key:row.tag_key, label:row.label, description:row.description,
    color:row.color,status:row.status,version:row.version,createdAt:row.created_at,
    createdByUserId:parseCanonicalId<"access_user">(row.created_by_user_id),updatedAt:row.updated_at,
    updatedByUserId:parseCanonicalId<"access_user">(row.updated_by_user_id) };
}
function validateContext(ctx: TagCommandContext): void {
  if (ctx.environment !== "staging" && ctx.environment !== "development") fail("TAG_ENVIRONMENT_DENIED",403);
  try { parseCanonicalId<"access_user">(ctx.actorId); parseCanonicalId<"request">(ctx.requestId); }
  catch { fail("TAG_CONTEXT_INVALID",400); }
  if (!/^[a-f0-9]{64}$/.test(ctx.replay.idempotencyKeyHash) || !/^[a-f0-9]{64}$/.test(ctx.replay.requestFingerprint))
    fail("TAG_REPLAY_EVIDENCE_INVALID",400);
}
export class GlobalTagRegistry {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date(), private readonly prepareWriteAdmission?: (ctx: TagCommandContext) => D1PreparedStatement) {}
  async get(id: TagId): Promise<TagDefinition | null> {
    const row = await this.db.prepare("SELECT * FROM global_tag_definitions WHERE id=?").bind(id).first<TagRow>();
    return row ? map(row) : null;
  }
  async listActive(limit = 50, offset = 0): Promise<TagDefinition[]> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0 || offset > 10000)
      fail("TAG_PAGE_INVALID",400);
    const rows = await this.db.prepare("SELECT * FROM global_tag_definitions WHERE status='ACTIVE' ORDER BY tag_key,id LIMIT ? OFFSET ?")
      .bind(limit,offset).all<TagRow>();
    return rows.results.map(map);
  }
  private async replay(ctx: TagCommandContext): Promise<TagWriteResult | null> {
    const r = await this.db.prepare("SELECT request_fingerprint,result_json FROM global_tag_command_receipts WHERE actor_user_id=? AND idempotency_key_hash=?")
      .bind(ctx.actorId,ctx.replay.idempotencyKeyHash).first<{request_fingerprint:string;result_json:string}>();
    if (!r) return null;
    if (r.request_fingerprint !== ctx.replay.requestFingerprint) fail("TAG_IDEMPOTENCY_CONFLICT",409);
    return {definition:JSON.parse(r.result_json) as TagDefinition,replayed:true};
  }
  private async commit(ctx: TagCommandContext, next: TagDefinition, action: "created"|"updated"|"archived",
    statement: D1PreparedStatement, expectedVersion?: number): Promise<TagWriteResult> {
    const auditId = createCanonicalId<"audit_event">();
    // changes() is read immediately after the state statement in the same D1 batch.
    // A losing CAS produces invalid JSON and rolls back ALL effects.
    const audit = this.db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
      VALUES(?,?,?,'user',?,?, 'global_tag',?, 'succeeded',?,CASE WHEN changes()=1 THEN ? ELSE '!' END,1)`)
      .bind(auditId,next.updatedAt,ctx.requestId,ctx.actorId,"global_tag."+action,next.id,ctx.environment,
        JSON.stringify({key:next.key,resultingVersion:next.version,status:next.status}));
    const receipt = this.db.prepare(`INSERT INTO global_tag_command_receipts(actor_user_id,idempotency_key_hash,request_fingerprint,tag_id,audit_event_id,result_json,completed_at)
      VALUES(?,?,?,?,?,?,?)`).bind(ctx.actorId,ctx.replay.idempotencyKeyHash,ctx.replay.requestFingerprint,next.id,auditId,JSON.stringify(next),next.updatedAt);
    try {
      await new D1AtomicWriter(this.db).commit([...(this.prepareWriteAdmission ? [this.prepareWriteAdmission(ctx)] : []),statement,audit,receipt]);
      return {definition:next,replayed:false};
    } catch (error) {
      const replay = await this.replay(ctx);
      if (replay) return replay;
      if (expectedVersion !== undefined) {
        const current = await this.get(next.id);
        if (!current) fail("TAG_NOT_FOUND",404);
        parse(() => assertActiveTagVersion(current,expectedVersion));
      }
      if (String(error).includes("global_tag_definitions.tag_key")) fail("TAG_KEY_CONFLICT",409);
      throw error;
    }
  }
  async create(ctx: TagCommandContext, raw: unknown): Promise<TagWriteResult> {
    validateContext(ctx);
    const draft = parse(() => parseTagDraft(raw));
    const replay = await this.replay(ctx);
    if (replay) return replay;
    const now = this.clock();
    const at = now.toISOString();
    const next: TagDefinition = {...draft,id:createCanonicalId<"global_tag">(now.valueOf()),status:"ACTIVE",version:1,
      createdAt:at,createdByUserId:ctx.actorId,updatedAt:at,updatedByUserId:ctx.actorId};
    const statement = this.db.prepare(`INSERT INTO global_tag_definitions(id,tag_key,label,description,color,status,version,created_at,created_by_user_id,updated_at,updated_by_user_id)
      VALUES(?,?,?,?,?,'ACTIVE',1,?,?,?,?)`).bind(next.id,next.key,next.label,next.description,next.color,at,ctx.actorId,at,ctx.actorId);
    return this.commit(ctx,next,"created",statement);
  }
  async patch(ctx: TagCommandContext, id: TagId, raw: unknown): Promise<TagWriteResult> {
    validateContext(ctx);
    const patch = parse(() => parseTagPatch(raw));
    const replay = await this.replay(ctx);
    if (replay) return replay;
    const current = await this.get(id);
    if (!current) fail("TAG_NOT_FOUND",404);
    parse(() => assertActiveTagVersion(current,patch.expectedVersion));
    const next: TagDefinition = {...current,label:patch.label??current.label,
      description:patch.description === undefined ? current.description : patch.description,
      color:patch.color??current.color,version:current.version+1,updatedAt:this.clock().toISOString(),updatedByUserId:ctx.actorId};
    const statement = this.db.prepare(`UPDATE global_tag_definitions SET label=?,description=?,color=?,version=version+1,updated_at=?,updated_by_user_id=?
      WHERE id=? AND status='ACTIVE' AND version=?`).bind(next.label,next.description,next.color,next.updatedAt,ctx.actorId,id,patch.expectedVersion);
    return this.commit(ctx,next,"updated",statement,patch.expectedVersion);
  }
  async archive(ctx: TagCommandContext, id: TagId, raw: unknown): Promise<TagWriteResult> {
    validateContext(ctx);
    const {expectedVersion} = parse(() => parseTagArchive(raw));
    const replay = await this.replay(ctx);
    if (replay) return replay;
    const current = await this.get(id);
    if (!current) fail("TAG_NOT_FOUND",404);
    parse(() => assertActiveTagVersion(current,expectedVersion));
    const next: TagDefinition = {...current,status:"ARCHIVED",version:current.version+1,updatedAt:this.clock().toISOString(),updatedByUserId:ctx.actorId};
    const statement = this.db.prepare(`UPDATE global_tag_definitions SET status='ARCHIVED',version=version+1,updated_at=?,updated_by_user_id=?
      WHERE id=? AND status='ACTIVE' AND version=?`).bind(next.updatedAt,ctx.actorId,id,expectedVersion);
    return this.commit(ctx,next,"archived",statement,expectedVersion);
  }
}
