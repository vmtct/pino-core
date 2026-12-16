/** PAP-2846 isolated kernel. Not mounted; each native adapter requires admission. */
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { TagCommandContext } from "./global-tag-registry";
import type { TagColor, TagStatus } from "../domain/tag-definition";
import { associationSetVersions } from "./association-set-versions";
export const TAG_RECORD_KINDS = ["learning_mission", "learning_specialty_v2", "mytime_workshop_event", "learning_syllabus", "learning_syllabus_version", "pinoria_item"] as const;
export type TagRecordKind = typeof TAG_RECORD_KINDS[number];
export interface TagRecordRef { readonly kind: TagRecordKind; readonly id: CanonicalId }
type ReadContext = Pick<TagCommandContext, "actorId" | "requestId" | "environment">;
type Mode = "view" | "manage";
export interface AssociationSnapshot { readonly record: TagRecordRef; readonly version: number; readonly tagIds: readonly string[] }
export interface AssociationResult { readonly snapshot: AssociationSnapshot; readonly replayed: boolean }
export interface AssociatedTag { id: string; key: string; label: string; color: TagColor; status: TagStatus; version: number }
type Command = { operation: "attach" | "detach"; expectedVersion: number; tagId: string } |
  { operation: "replace"; expectedVersion: number; tagIds: string[] };
interface Receipt { request_fingerprint: string; record_kind: string; record_id: string; result_json: string }
interface AuthorizedRecord { version: number }
/**
 * Trusted server-registered record owner, never selected from a client table/path.
 * authorizedRecord returns one current authorized record/version or no rows.
 * commitFence MUST abort on revoked permission/existence/lifecycle. In native-record mode,
 * recordCas MUST update exactly one native record with expected version and owning-record
 * constraints. afterCas contains native audit/event statements immediately
 * following CAS and its SELECT guard. All statements run in the SAME D1 batch.
 * Association-set mode advances only its own version. Preparation has no side effects.
 */
export interface TagRecordAdapter {
  readonly kind: TagRecordKind;
  authorizedRecord(db: D1Database, ctx: ReadContext, ref: TagRecordRef, mode: Mode): D1PreparedStatement;
  commitFence(db: D1Database, ctx: TagCommandContext, ref: TagRecordRef): D1PreparedStatement;
  prepareRecordMutation(db: D1Database, ctx: TagCommandContext, before: AssociationSnapshot,
    after: AssociationSnapshot, at: string): { recordCas: D1PreparedStatement; afterCas: readonly D1PreparedStatement[] };
}
export class TagAssociationError extends Error {
  constructor(readonly code: string, readonly httpStatus: 400 | 403 | 409) { super(code); }
}
function fail(code: string, status: 400 | 403 | 409): never { throw new TagAssociationError(code,status); }
function id(value: unknown): CanonicalId {
  if (typeof value !== "string") fail("TAG_ASSOCIATION_ID_INVALID",400);
  try { return parseCanonicalId(value); } catch { return fail("TAG_ASSOCIATION_ID_INVALID",400); }
}
function kind(value: unknown): TagRecordKind {
  if (typeof value !== "string" || !TAG_RECORD_KINDS.some(k=>k===value)) fail("TAG_RECORD_KIND_UNADMITTED",400);
  return value as TagRecordKind;
}
function record(ref: TagRecordRef): TagRecordRef {
  if (!ref || typeof ref !== "object") fail("TAG_RECORD_INVALID",400);
  return {kind:kind(ref.kind),id:id(ref.id)};
}
function checkContext(ctx: ReadContext): void {
  if (ctx.environment!=="development" && ctx.environment!=="staging") fail("TAG_ASSOCIATION_ENVIRONMENT_DENIED",403);
  id(ctx.actorId); id(ctx.requestId);
}
function version(value: unknown, minimum: number): number {
  if (typeof value!=="number" || !Number.isSafeInteger(value) || value<minimum || value>=Number.MAX_SAFE_INTEGER)
    fail("TAG_RECORD_VERSION_INVALID",400);
  return value;
}
function command(raw: unknown, minimumVersion: number): Command {
  if (!raw || typeof raw!=="object" || Array.isArray(raw)) fail("TAG_ASSOCIATION_COMMAND_INVALID",400);
  const x=raw as Record<string,unknown>;
  const expectedVersion=version(x.expectedVersion,minimumVersion);
  if (x.operation==="attach" || x.operation==="detach") {
    if (Object.keys(x).some(k=>!["operation","expectedVersion","tagId"].includes(k))) fail("TAG_ASSOCIATION_COMMAND_INVALID",400);
    return {operation:x.operation,expectedVersion,tagId:id(x.tagId)};
  }
  if (x.operation==="replace") {
    // Bounded replacement request, not a product-wide record tag limit.
    if (Object.keys(x).some(k=>!["operation","expectedVersion","tagIds"].includes(k)) ||
      !Array.isArray(x.tagIds) || x.tagIds.length>50) fail("TAG_ASSOCIATION_COMMAND_INVALID",400);
    const tagIds=x.tagIds.map(id).sort();
    if (new Set(tagIds).size!==tagIds.length) fail("TAG_ASSOCIATION_DUPLICATE",409);
    return {operation:"replace",expectedVersion,tagIds};
  }
  return fail("TAG_ASSOCIATION_COMMAND_INVALID",400);
}
function plan(before: AssociationSnapshot, c: Command): AssociationSnapshot {
  if (before.version!==c.expectedVersion) fail("TAG_RECORD_VERSION_CONFLICT",409);
  let next: string[];
  if (c.operation==="replace") next=c.tagIds;
  else if(c.operation==="attach") {
    if(before.tagIds.includes(c.tagId)) fail("TAG_ASSOCIATION_DUPLICATE",409);
    next=[...before.tagIds,c.tagId].sort();
  } else {
    if(!before.tagIds.includes(c.tagId)) fail("TAG_ASSOCIATION_MISSING",409);
    next=before.tagIds.filter(t=>t!==c.tagId);
  }
  if (JSON.stringify(next)===JSON.stringify(before.tagIds)) fail("TAG_ASSOCIATION_NO_CHANGE",409);
  return {record:before.record,version:before.version+1,tagIds:next};
}
async function fingerprint(ctx: TagCommandContext, ref: TagRecordRef, c: Command, associationSet: boolean): Promise<string> {
  if (!/^[a-f0-9]{64}$/.test(ctx.replay?.idempotencyKeyHash??"") ||
      !/^[a-f0-9]{64}$/.test(ctx.replay?.requestFingerprint??"")) fail("TAG_ASSOCIATION_REPLAY_INVALID",400);
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify({native:ctx.replay.requestFingerprint,ref,c,...(associationSet?{versionKind:"association-set"}:{})})));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
}
async function hash(value:string):Promise<string>{
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
}
function rows<T>(result: D1Result<unknown> | undefined): T[] {
  if (!result?.success || !Array.isArray(result.results)) throw new Error("TAG_ASSOCIATION_READ_UNVERIFIED");
  return result.results as T[];
}
function setFence(db:D1Database, snapshot:AssociationSnapshot):D1PreparedStatement {
  const {kind,id}=snapshot.record, tags=JSON.stringify(snapshot.tagIds);
  return db.prepare(`SELECT CASE WHEN
    (SELECT count(*) FROM global_tag_associations WHERE record_kind=? AND record_id=?)=json_array_length(?)
    AND NOT EXISTS(SELECT 1 FROM global_tag_associations WHERE record_kind=? AND record_id=?
      AND tag_id NOT IN(SELECT value FROM json_each(?)))
    THEN 1 ELSE abs(-9223372036854775808) END AS exact_association_set`).bind(kind,id,tags,kind,id,tags);
}
/** Immediately follow owning native CAS in the same batch. SELECT preserves changes(). */
export function prepareTagRecordCasFence(db:D1Database):D1PreparedStatement {
  return db.prepare("SELECT CASE WHEN changes()=1 THEN 1 ELSE abs(-9223372036854775808) END AS record_cas");
}
/** Trusted owning record DELETE transaction only; no independently executable endpoint. */
export function prepareTagRecordDeleteCleanup(db:D1Database, target:TagRecordRef):D1PreparedStatement {
  const ref=record(target);
  return db.prepare("DELETE FROM global_tag_associations WHERE record_kind=? AND record_id=?").bind(ref.kind,ref.id);
}
/** Native authorized-record query (alias tag_record), BEFORE pagination. No global feed/count. */
export function tagRecordFilter(recordKind:TagRecordKind, tagId:unknown) {
  return {sql:"EXISTS(SELECT 1 FROM global_tag_associations a WHERE a.record_kind=? AND a.record_id=tag_record.id AND a.tag_id=?)",
    params:[kind(recordKind),id(tagId)] as const};
}
export class TagAssociationKernel {
  private readonly adapters = new Map<TagRecordKind,TagRecordAdapter>();
  constructor(private readonly db:D1Database, adapters:readonly TagRecordAdapter[], private readonly clock=()=>new Date(),
    private readonly versionKind:"native-record"|"association-set"="native-record") {
    for(const adapter of adapters) {
      const k=kind(adapter.kind);
      if(this.adapters.has(k)) fail("TAG_RECORD_ADAPTER_DUPLICATE",400);
      this.adapters.set(k,adapter);
    }
  }
  private adapter(ref:TagRecordRef):TagRecordAdapter {
    const a=this.adapters.get(ref.kind);
    if(!a) fail("TAG_RECORD_KIND_UNADMITTED",400);
    return a;
  }
  private get associationSet():boolean { return this.versionKind==="association-set"; }
  private versionRead(ref:TagRecordRef):D1PreparedStatement[] {
    return this.associationSet?[associationSetVersions.read(this.db,ref)]:[];
  }
  private readVersion(native:AuthorizedRecord,result:D1Result<unknown>|undefined):number {
    if(!this.associationSet)return native.version;
    const found=rows<AuthorizedRecord>(result);
    if(found.length!==1||!Number.isSafeInteger(found[0]!.version)||found[0]!.version<0)
      throw new Error("TAG_ASSOCIATION_VERSION_UNVERIFIED");
    return found[0]!.version;
  }
  private links(ref:TagRecordRef):D1PreparedStatement {
    return this.db.prepare("SELECT tag_id FROM global_tag_associations WHERE record_kind=? AND record_id=? ORDER BY tag_id").bind(ref.kind,ref.id);
  }
  async read(ctx:ReadContext,target:TagRecordRef):Promise<{version:number;tags:AssociatedTag[]}> {
    checkContext(ctx);const ref=record(target),a=this.adapter(ref);
    const result=await this.db.batch([a.authorizedRecord(this.db,ctx,ref,"view"),this.db.prepare(`SELECT t.id,t.tag_key AS key,t.label,t.color,t.status,t.version
      FROM global_tag_associations l JOIN global_tag_definitions t ON t.id=l.tag_id
      WHERE l.record_kind=? AND l.record_id=? ORDER BY t.tag_key,t.id`).bind(ref.kind,ref.id),...this.versionRead(ref)]);
    const allowed=rows<AuthorizedRecord>(result[0]);
    if(allowed.length!==1) fail("TAG_RECORD_DENIED",403);
    return {version:this.readVersion(allowed[0]!,result[2]),tags:rows<AssociatedTag>(result[1])};
  }
  private async snapshot(ctx:TagCommandContext,ref:TagRecordRef,fp:string):Promise<{before:AssociationSnapshot; replay:AssociationResult|null}> {
    const result=await this.db.batch([this.adapter(ref).authorizedRecord(this.db,ctx,ref,"manage"),this.links(ref),
      this.db.prepare(`SELECT request_fingerprint,record_kind,record_id,result_json FROM global_tag_association_receipts
        WHERE actor_user_id=? AND idempotency_key_hash=?`).bind(ctx.actorId,ctx.replay.idempotencyKeyHash),...this.versionRead(ref)]);
    const allowed=rows<AuthorizedRecord>(result[0]);
    if(allowed.length!==1) fail("TAG_RECORD_DENIED",403);
    const before={record:ref,version:this.readVersion(allowed[0]!,result[3]),tagIds:rows<{tag_id:string}>(result[1]).map(r=>r.tag_id)};
    const prior=rows<Receipt>(result[2])[0];
    if(!prior) return {before,replay:null};
    if(prior.request_fingerprint!==fp || prior.record_kind!==ref.kind || prior.record_id!==ref.id)
      fail("TAG_ASSOCIATION_IDEMPOTENCY_CONFLICT",409);
    return {before,replay:{snapshot:JSON.parse(prior.result_json) as AssociationSnapshot,replayed:true}};
  }
  private async checkNewTags(ids:readonly string[]):Promise<void> {
    if(!ids.length) return;
    const result=await this.db.prepare(`SELECT count(*) AS n FROM global_tag_definitions WHERE status='ACTIVE'
      AND id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).first<{n:number}>();
    if(result?.n!==ids.length) fail("TAG_ASSOCIATION_TAG_NOT_ACTIVE",409);
  }
  private async prepareChange(ctx:TagCommandContext,before:AssociationSnapshot,c:Command,fp:string,central=false) {
    const ref=before.record,a=this.adapter(ref);
    const after=plan(before,c),added=after.tagIds.filter(t=>!before.tagIds.includes(t));
    await this.checkNewTags(added);
    const at=this.clock().toISOString(),auditId=createCanonicalId<"audit_event">();
    const own=this.associationSet
      ? {recordCas:associationSetVersions.advance(this.db,ref,before.version),afterCas:[]}
      : a.prepareRecordMutation(this.db,ctx,before,after,at);
    const tags=JSON.stringify(after.tagIds);
    const remove=this.db.prepare(`DELETE FROM global_tag_associations WHERE record_kind=? AND record_id=?
      AND tag_id NOT IN(SELECT value FROM json_each(?))`).bind(ref.kind,ref.id,tags);
    const insert=this.db.prepare(`INSERT INTO global_tag_associations(record_kind,record_id,tag_id,created_at,created_by_user_id)
      SELECT ?,?,j.value,?,? FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM global_tag_associations l
      WHERE l.record_kind=? AND l.record_id=? AND l.tag_id=j.value)`).bind(ref.kind,ref.id,at,ctx.actorId,tags,ref.kind,ref.id);
    const audit=this.db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
      VALUES(?,?,?,'user',?,'global_tag.associations_changed',?,?,'succeeded',?,?,1)`).bind(auditId,at,ctx.requestId,ctx.actorId,ref.kind,ref.id,ctx.environment,
      JSON.stringify({previousVersion:before.version,resultingVersion:after.version,before:before.tagIds,after:after.tagIds,...(this.associationSet?{versionKind:"association-set"}:{})}));
    const receipt=this.db.prepare(`INSERT INTO global_tag_association_receipts(actor_user_id,idempotency_key_hash,request_fingerprint,record_kind,record_id,audit_event_id,result_json,completed_at)
      VALUES(?,?,?,?,?,?,?,?)`).bind(ctx.actorId,ctx.replay.idempotencyKeyHash,fp,ref.kind,ref.id,auditId,JSON.stringify(after),at);
    const beginPermit=central?[this.db.prepare("INSERT INTO global_tag_write_permits VALUES (?,?)").bind(ref.kind,ref.id)]:[];
    const endPermit=central?[this.db.prepare("DELETE FROM global_tag_write_permits WHERE record_kind=? AND record_id=?").bind(ref.kind,ref.id)]:[];
    return {after,added,statements:[a.commitFence(this.db,ctx,ref),setFence(this.db,before),
      own.recordCas,prepareTagRecordCasFence(this.db),...own.afterCas,...beginPermit,remove,insert,setFence(this.db,after),audit,receipt,...endPermit]};
  }

  async execute(ctx:TagCommandContext,target:TagRecordRef,raw:unknown):Promise<AssociationResult> {
    checkContext(ctx);
    const ref=record(target), c=command(raw,this.associationSet?0:1);
    const fp=await fingerprint(ctx,ref,c,this.associationSet);
    const {before,replay}=await this.snapshot(ctx,ref,fp);
    if(replay) return replay;
    const prepared=await this.prepareChange(ctx,before,c,fp);
    try {
      await new D1AtomicWriter(this.db).commit(prepared.statements);
      return {snapshot:prepared.after,replayed:false};
    } catch(error) {
      const current=await this.snapshot(ctx,ref,fp);
      if(current.replay) return current.replay;
      if(current.before.version!==before.version) fail("TAG_RECORD_VERSION_CONFLICT",409);
      await this.checkNewTags(prepared.added);
      throw error;
    }
  }

  /** Every item commits together. There is no partial-success contract. */
  async executeBulk(ctx:TagCommandContext,items:readonly {target:TagRecordRef;command:unknown}[]):Promise<AssociationResult[]> {
    checkContext(ctx);
    if(!this.associationSet || items.length<1 || items.length>8)
      fail("TAG_ASSOCIATION_BULK_SIZE_INVALID",400);
    if(!/^[a-f0-9]{64}$/.test(ctx.replay?.idempotencyKeyHash??"") ||
       !/^[a-f0-9]{64}$/.test(ctx.replay?.requestFingerprint??"")) fail("TAG_ASSOCIATION_REPLAY_INVALID",400);
    const parsed=items.map(item=>({ref:record(item.target),command:command(item.command,0)}));
    const targets=parsed.map(({ref})=>ref.kind+":"+ref.id);
    if(new Set(targets).size!==targets.length) fail("TAG_ASSOCIATION_BULK_DUPLICATE_RECORD",400);
    const requestFingerprint=await hash(JSON.stringify({mode:"tag-bulk-v2",items:parsed}));
    const entries=await Promise.all(parsed.map(async ({ref,command},index)=>{
      const idempotencyKeyHash=await hash(JSON.stringify({mode:"tag-bulk-v2",key:ctx.replay.idempotencyKeyHash,index}));
      const itemContext={...ctx,replay:{idempotencyKeyHash,requestFingerprint}};
      return {ref,command,ctx:itemContext,fp:await fingerprint(itemContext,ref,command,true)};
    }));
    const snapshots=()=>Promise.all(entries.map(e=>this.snapshot(e.ctx,e.ref,e.fp)));
    const replays=(states:Awaited<ReturnType<typeof snapshots>>):AssociationResult[]|null=>{
      const results=states.flatMap(state=>state.replay?[state.replay]:[]);
      if(results.length===states.length)return results;
      if(results.length)fail("TAG_ASSOCIATION_BULK_REPLAY_INCOMPLETE",409);
      return null;
    };
    const before=await snapshots(), prior=replays(before);
    if(prior)return prior;
    const prepared=await Promise.all(entries.map((e,i)=>this.prepareChange(e.ctx,before[i]!.before,e.command,e.fp,true)));
    try {
      await new D1AtomicWriter(this.db).commit(prepared.flatMap(item=>item.statements));
      return prepared.map(item=>({snapshot:item.after,replayed:false}));
    } catch(error) {
      const current=await snapshots(), replay=replays(current);
      if(replay)return replay;
      if(current.some((state,i)=>state.before.version!==before[i]!.before.version))
        fail("TAG_RECORD_VERSION_CONFLICT",409);
      for(const item of prepared)await this.checkNewTags(item.added);
      throw error;
    }
  }
}
