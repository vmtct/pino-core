import type { QuoteDraftRepository, QuoteDraftCreate, QuoteDraftUpdate, QuoteDraftProjection, QuoteDraftDetail, QuoteDraftResult } from "../application/quote-draft-service";
import type { QuoteLeaderScope } from "../../workforce/application/quote-leader-admission";
import { quoteLeaderReadFence, quoteLeaderWriteFence } from "../../workforce/application/quote-leader-admission";
import { QUOTE_DRAFT_PERMISSION_COMMIT_PREDICATE, QUOTE_DRAFT_VIEW_COMMIT_PREDICATE } from "../../access-control/application/quote-draft-commit-fence";
import { quoteRecipientCommitFence, quoteStoredRecipientCommitFence } from "../../identity/application/quote-recipient-admission";
import { isCanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

type Row = {id:string;status:"draft";revision:number;created_at:number;updated_at:number};
type DetailRow = Row & {recipient_json:string;draft_json:string;policy_version:string};
const projection="core_id AS id,status,revision,created_at,updated_at";
const detailProjection=projection+",recipient_json,draft_json,policy_version";
const visible="center_id=? AND core_id IS NOT NULL AND status='draft' AND locked_json IS NULL";
const intent="json_extract(draft_json,'$._createIntent.id')";
const fingerprint="json_extract(draft_json,'$._createIntent.fingerprint')";
const deny=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Quote draft action unavailable",category:"forbidden",httpStatus:403});};
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid canonical draft payload",category:"validation",httpStatus:400});};
const project=(r:Row):QuoteDraftProjection=>({id:r.id,status:r.status,revision:r.revision,createdAt:new Date(r.created_at*1000).toISOString(),updatedAt:new Date(r.updated_at*1000).toISOString()});
function payload(c:QuoteDraftCreate|QuoteDraftUpdate){
 const p=c.draft.payload;
 if(!p||typeof p!=="object"||Array.isArray(p)||Object.hasOwn(p,"_createIntent"))return invalid();
 return p;
}
function access(scope:QuoteLeaderScope,action:"list"|"read"|"create"|"update"){
 if(scope.action!==action)return deny();
 const reading=action==="list"||action==="read",w=reading?quoteLeaderReadFence(scope):quoteLeaderWriteFence(scope);
 return {sql:(reading?QUOTE_DRAFT_VIEW_COMMIT_PREDICATE:QUOTE_DRAFT_PERMISSION_COMMIT_PREDICATE)+" AND "+w.sql,bindings:[scope.userId,scope.centerId,...w.bindings]};
}
function write(c:QuoteDraftCreate|QuoteDraftUpdate,action:"create"|"update"){
 const a=access(c.scope,action),r=quoteRecipientCommitFence(c.recipient,c.scope.centerId);
 return {sql:a.sql+" AND "+r.sql,bindings:[...a.bindings,...r.bindings]};
}
/** PAP-2733: storage adapter for the transferred single IAP Quote authority in Core D1.
 * Requires the qualified schema and exact transfer/admission; not wired in serving app.
 * No alternate DB, capability issuance, grant or live migration in this increment. */
export class D1QuoteDraftRepository implements QuoteDraftRepository {
 constructor(private readonly db:D1Database){}
 async list(scope:QuoteLeaderScope,limit:number):Promise<readonly QuoteDraftProjection[]>{
  if(!Number.isSafeInteger(limit)||limit<1||limit>100)return invalid();
  const a=access(scope,"list"),r=quoteStoredRecipientCommitFence(scope.centerId);
  const rows=await this.db.prepare("SELECT "+projection+" FROM quotes WHERE "+visible+" AND "+a.sql+" AND "+r.sql+" ORDER BY updated_at DESC,core_id DESC LIMIT ?").bind(scope.centerId,...a.bindings,...r.bindings,limit).all<Row>();
  return rows.results.map(project);
 }
 async read(scope:QuoteLeaderScope,id:string):Promise<QuoteDraftDetail|null>{
  if(!isCanonicalId(id))return invalid();
  const a=access(scope,"read"),r=quoteStoredRecipientCommitFence(scope.centerId);
  const row=await this.db.prepare("SELECT "+detailProjection+" FROM quotes WHERE core_id=? AND "+visible+" AND "+a.sql+" AND "+r.sql).bind(id,scope.centerId,...a.bindings,...r.bindings).first<DetailRow>();
  if(!row)return null;
  const stored=JSON.parse(row.draft_json) as Record<string,unknown>;
  if(!stored||typeof stored!=="object"||Array.isArray(stored)||!row.policy_version)return invalid();
  // Never return internal intent, token/slug hashes, audit fields or legacy snapshots.
  const {_createIntent:discarded,...payload}=stored;
  void discarded;
  return {...project(row),recipient:JSON.parse(row.recipient_json) as QuoteDraftDetail["recipient"],draft:{policyVersion:row.policy_version,payload:payload as QuoteDraftDetail["draft"]["payload"]}};
 }
 async create(c:QuoteDraftCreate):Promise<QuoteDraftResult|null>{
  if(!isCanonicalId(c.id))return invalid();
  const w=write(c,"create"),d=JSON.stringify({...payload(c),_createIntent:{id:c.intentId,fingerprint:c.fingerprint}});
  const row=await this.db.prepare("INSERT INTO quotes(core_id,center_id,creator_actor_id,creator_session_id,last_actor_id,last_session_id,last_responsibility_id,recipient_json,policy_version,created_at,updated_at,draft_json,status,event) SELECT ?,?,?,?,?,?,?,?,?,unixepoch(),unixepoch(),?,'draft','CREATE' WHERE "+w.sql+" AND NOT EXISTS(SELECT 1 FROM quotes WHERE "+intent+"=?) RETURNING "+projection)
   .bind(c.id,c.scope.centerId,c.scope.userId,c.scope.sessionId,c.scope.userId,c.scope.sessionId,c.scope.responsibilityId,JSON.stringify(c.recipient),c.draft.policyVersion,d,...w.bindings,c.intentId).first<Row>();
  if(row)return {outcome:"created",row:project(row)};
  const recovered=await this.recover(c);
  return recovered?{outcome:"recovered",row:recovered}:null;
 }
 async recover(c:QuoteDraftCreate):Promise<QuoteDraftProjection|null>{
  const w=write(c,"create"),r=quoteStoredRecipientCommitFence(c.scope.centerId);
  const row=await this.db.prepare("SELECT "+projection+" FROM quotes WHERE "+intent+"=? AND "+fingerprint+"=? AND creator_actor_id=? AND "+visible+" AND "+w.sql+" AND "+r.sql)
   .bind(c.intentId,c.fingerprint,c.scope.userId,c.scope.centerId,...w.bindings,...r.bindings).first<Row>();
  return row?project(row):null;
 }
 async update(c:QuoteDraftUpdate):Promise<QuoteDraftProjection|null>{
  if(!isCanonicalId(c.id)||!Number.isSafeInteger(c.expectedRevision)||c.expectedRevision<1)return invalid();
  const w=write(c,"update"),r=quoteStoredRecipientCommitFence(c.scope.centerId);
  const row=await this.db.prepare("UPDATE quotes SET draft_json=json_set(?,'$._createIntent',json_extract(draft_json,'$._createIntent')),policy_version=?,recipient_json=?,revision=revision+1,draft_version=draft_version+1,event='UPDATE',updated_at=unixepoch(),last_actor_id=?,last_session_id=?,last_responsibility_id=? WHERE core_id=? AND revision=? AND "+visible+" AND "+w.sql+" AND "+r.sql+" RETURNING "+projection)
   .bind(JSON.stringify(payload(c)),c.draft.policyVersion,JSON.stringify(c.recipient),c.scope.userId,c.scope.sessionId,c.scope.responsibilityId,c.id,c.expectedRevision,c.scope.centerId,...w.bindings,...r.bindings).first<Row>();
  return row?project(row):null;
 }
}
