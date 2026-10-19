import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {createCanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {CanonicalId} from "../../../platform/ids/canonical-id";

export type PinoriaPresentationKind="WISH_REVEAL"|"EGG_HATCH"|"COMPANION_RITUAL"|"ONBOARDING_CEREMONY";
interface Row{id:string;center_id:string;event_kind:PinoriaPresentationKind;payload_json:string;claimed_at:string|null;completed_at:string|null;}
export interface ClaimedPinoriaPresentation{id:string;kind:PinoriaPresentationKind;projection:Record<string,unknown>;claimedAt:string;}

export class PinoriaTvPresentationService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  /**
   * Read-only operator queue projection. Never claims, completes, replays or
   * re-publishes domain events. Queue payloads remain private until claimed;
   * only active snapshot content may be displayed by an authorized caller.
   * The Core transport is responsible for operator ACL and audit.
   */
  /** Minimal TV status read; no payload/queue/aggregate reads or mutation. */
  async activePresentationId(centerId:CanonicalId<"center">):Promise<string|null>{
    const row=await this.db.prepare(
      "SELECT id FROM pinoria_tv_presentation_events WHERE center_id=? AND claimed_at IS NOT NULL AND completed_at IS NULL ORDER BY sequence LIMIT 1",
    ).bind(centerId).first<{id:string}>();
    return row?.id??null;
  }  async inspect(centerId:CanonicalId<"center">):Promise<{
    current:ClaimedPinoriaPresentation|null;
    queued:readonly {id:string;kind:PinoriaPresentationKind}[];
    hasMore:boolean;
    revision:number;
  }>{
    // One D1 batch keeps the queue and monotonic persisted revision coherent.
    const [activeResult,pendingResult,revisionResult]=await this.db.batch([
      this.db.prepare(`${selectSql()} WHERE center_id=? AND claimed_at IS NOT NULL AND completed_at IS NULL ORDER BY sequence LIMIT 1`).bind(centerId),
      this.db.prepare(`SELECT id,event_kind FROM pinoria_tv_presentation_events WHERE center_id=? AND claimed_at IS NULL AND completed_at IS NULL ORDER BY sequence LIMIT 51`).bind(centerId),
      // Insert, claim, completion each add one irrevocable revision step.
      this.db.prepare(`SELECT COALESCE(SUM(1 + CASE WHEN claimed_at IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN completed_at IS NOT NULL THEN 1 ELSE 0 END),0) AS revision FROM pinoria_tv_presentation_events WHERE center_id=?`).bind(centerId),
    ]);
    const active=activeResult?.results?.[0] as Row|undefined;
    const pending=(pendingResult?.results??[]) as Pick<Row,"id"|"event_kind">[];
    const revision=Number((revisionResult?.results?.[0] as {revision:number|string}|undefined)?.revision??0);
    if(!Number.isSafeInteger(revision)||revision<0)conflict("Presentation queue revision is invalid");
    return {
      current:active?project(active):null,
      queued:pending.slice(0,50).map((row)=>({id:row.id,kind:row.event_kind})),
      hasMore:pending.length>50,
      revision,
    };
  }  /** Replay reads only the active singleton's immutable projection; no claim, complete, or domain effects. */
  async snapshotForReplay(centerId:CanonicalId<"center">,presentationId:string):Promise<ClaimedPinoriaPresentation>{
    const row=await this.active(centerId);
    if(!row||row.id!==presentationId)conflict("Presentation is not active for this Center");
    return project(row);
  }  async claim(centerId:CanonicalId<"center">,expectedKind?:PinoriaPresentationKind):Promise<ClaimedPinoriaPresentation|null>{
    const current=await this.active(centerId);
    if(current)return expectedKind&&current.event_kind!==expectedKind?null:project(current);
    const next=await this.db.prepare(`${selectSql()} WHERE center_id=? AND claimed_at IS NULL AND completed_at IS NULL ORDER BY sequence LIMIT 1`).bind(centerId).first<Row>();
    if(!next||expectedKind&&next.event_kind!==expectedKind)return null;
    const claimedAt=this.clock().toISOString();
    const updates=[this.db.prepare(`UPDATE pinoria_tv_presentation_events SET claimed_at=? WHERE id=? AND center_id=? AND claimed_at IS NULL AND completed_at IS NULL`).bind(claimedAt,next.id,centerId)];
    if(next.event_kind==="WISH_REVEAL")updates.push(this.db.prepare(`UPDATE pinoria_wish_outbox_events SET published_at=? WHERE id=? AND center_id=? AND published_at IS NULL AND completed_at IS NULL`).bind(claimedAt,next.id,centerId));
    try{
      const results=await this.db.batch(updates);
      if(Number(results[0]?.meta.changes??0)!==1)return this.claim(centerId,expectedKind);
    }catch(error){if(String(error).includes("UNIQUE constraint failed"))return this.claim(centerId,expectedKind);throw error;}
    const claimed=await this.active(centerId);
    if(!claimed)conflict("Claimed Pinoria presentation is unavailable");
    if(expectedKind&&claimed.event_kind!==expectedKind)return null;
    return project(claimed);
  }
  async complete(centerId:CanonicalId<"center">,presentationId:string,expectedKind?:PinoriaPresentationKind){
    const row=await this.db.prepare(`${selectSql()} WHERE id=? AND center_id=?`).bind(presentationId,centerId).first<Row>();
    if(!row)conflict("Pinoria presentation was not found");
    if(expectedKind&&row.event_kind!==expectedKind)conflict("Pinoria presentation kind does not match the requested completion");
    if(row.completed_at)return{presentationId,completedAt:row.completed_at};
    if(!row.claimed_at)conflict("Pinoria presentation is not active for this Center");
    const completedAt=this.clock().toISOString();
    const updates=[this.db.prepare(`UPDATE pinoria_tv_presentation_events SET completed_at=? WHERE id=? AND center_id=? AND claimed_at IS NOT NULL AND completed_at IS NULL`).bind(completedAt,presentationId,centerId)];
    if(row.event_kind==="WISH_REVEAL")updates.push(this.db.prepare(`UPDATE pinoria_wish_outbox_events SET completed_at=? WHERE id=? AND center_id=? AND published_at IS NOT NULL AND completed_at IS NULL`).bind(completedAt,presentationId,centerId));
    const results=await this.db.batch(updates);
    if(Number(results[0]?.meta.changes??0)!==1)conflict("Pinoria presentation completion conflicted");
    return{presentationId,completedAt};
  }
  /**
   * Internal operator close primitive: the claimedAt token is a persisted CAS
   * fence against stale operators. A TOS mutation endpoint MUST enforce role,
   * audited command receipts and replay idempotency before calling this.
   */
  async closeActiveWithClaimToken(centerId:CanonicalId<"center">,presentationId:string,expectedClaimedAt:string){
    const row=await this.db.prepare(`${selectSql()} WHERE id=? AND center_id=?`).bind(presentationId,centerId).first<Row>();
    if(!row||!row.claimed_at||row.claimed_at!==expectedClaimedAt)conflict("Presentation claim token is stale");
    if(row.completed_at)return{presentationId,completedAt:row.completed_at};
    const active=await this.active(centerId);
    if(!active||active.id!==presentationId)conflict("Presentation is not the active Center singleton");
    const completedAt=this.clock().toISOString();
    // For mirrored Wishes, fail the primary CAS unless its dependent outbox is
    // still eligible in the same D1 transaction; never complete only the TV row.
    const wishGuard=row.event_kind==="WISH_REVEAL"
      ?` AND EXISTS (SELECT 1 FROM pinoria_wish_outbox_events w WHERE w.id=pinoria_tv_presentation_events.id AND w.center_id=pinoria_tv_presentation_events.center_id AND w.published_at=pinoria_tv_presentation_events.claimed_at AND w.completed_at IS NULL)`
      :"";
    const updates=[this.db.prepare(`UPDATE pinoria_tv_presentation_events SET completed_at=? WHERE id=? AND center_id=? AND claimed_at=? AND completed_at IS NULL${wishGuard}`)
      .bind(completedAt,presentationId,centerId,expectedClaimedAt)];
    if(row.event_kind==="WISH_REVEAL")updates.push(this.db.prepare(`UPDATE pinoria_wish_outbox_events SET completed_at=? WHERE id=? AND center_id=? AND published_at=? AND completed_at IS NULL`)
      .bind(completedAt,presentationId,centerId,expectedClaimedAt));
    const results=await this.db.batch(updates);
    if(Number(results[0]?.meta.changes??0)!==1)conflict("Presentation close CAS conflicted");
    return{presentationId,completedAt};
  }  /**
   * Internal durable close replay lookup. This never executes a command.
   * The future writer must insert this receipt atomically with CAS + audit.
   */
  async readCloseReceipt(presentationId:string,idempotencyKeyHash:string,requestFingerprint:string):Promise<{presentationId:string;completedAt:string}|null>{
    const hash=/^[0-9a-f]{64}$/;
    if(!hash.test(idempotencyKeyHash)||!hash.test(requestFingerprint))conflict("Invalid operator command idempotency evidence");
    const row=await this.db.prepare(`SELECT subject_id,request_fingerprint,result_json FROM command_receipts WHERE command_scope='pinoria.presentation.close' AND idempotency_key_hash=?`)
      .bind(idempotencyKeyHash).first<{subject_id:string;request_fingerprint:string;result_json:string}>();
    if(!row)return null;
    if(row.subject_id!==presentationId||row.request_fingerprint!==requestFingerprint)conflict("Presentation command idempotency collision");
    const result:unknown=JSON.parse(row.result_json);
    if(!result||typeof result!=="object"||Array.isArray(result))conflict("Presentation command receipt is invalid");
    const value=result as Record<string,unknown>;
    if(value.presentationId!==presentationId||typeof value.completedAt!=="string"||!value.completedAt)conflict("Presentation command receipt is invalid");
    return{presentationId,completedAt:value.completedAt};
  }
  /** Internal non-Wish close. CAS, receipt and audit share one D1 transaction. */
  async closeWithReceipt(context:RequestContext,centerId:CanonicalId<"center">,presentationId:string,
    expectedClaimedAt:string,idempotencyKeyHash:string,requestFingerprint:string){
    const scoped=await this.db.prepare(`SELECT 1 AS found FROM pinoria_tv_presentation_events WHERE id=? AND center_id=?`).bind(presentationId,centerId).first<{found:number}>();
    if(!scoped)conflict("Presentation does not belong to this Center");
    const existing=await this.readCloseReceipt(presentationId,idempotencyKeyHash,requestFingerprint);
    if(existing)return existing;
    const row=await this.db.prepare(`${selectSql()} WHERE id=? AND center_id=?`).bind(presentationId,centerId).first<Row>();
    if(!row||row.claimed_at!==expectedClaimedAt||row.completed_at)conflict("Presentation close is stale");
    const active=await this.active(centerId);
    if(!active||active.id!==presentationId)conflict("Presentation is not active for Center");
    if(row.event_kind==="WISH_REVEAL"){
      const mirror=await this.db.prepare("SELECT published_at,completed_at FROM pinoria_wish_outbox_events WHERE id=? AND center_id=?")
        .bind(presentationId,centerId).first<{published_at:string|null;completed_at:string|null}>();
      if(!mirror||mirror.published_at!==expectedClaimedAt||mirror.completed_at)conflict("Wish mirror is unavailable for operator close");
    }
    const completedAt=this.clock().toISOString();
    const audit=createAuditEvent(context,"PINORIA_PRESENTATION_OPERATOR_CLOSED","center",centerId,{presentationId,kind:row.event_kind,completedAt});
    const wish=row.event_kind==="WISH_REVEAL";
    const mirrorFence=wish?` AND EXISTS (SELECT 1 FROM pinoria_wish_outbox_events w WHERE w.id=pinoria_tv_presentation_events.id AND w.center_id=pinoria_tv_presentation_events.center_id AND w.published_at=pinoria_tv_presentation_events.claimed_at AND w.completed_at IS NULL)`:"";
    const updates=[
      this.db.prepare(`UPDATE pinoria_tv_presentation_events SET completed_at=? WHERE id=? AND center_id=? AND claimed_at=? AND completed_at IS NULL AND NOT EXISTS (SELECT 1 FROM command_receipts r WHERE r.command_scope='pinoria.presentation.close' AND r.subject_id=pinoria_tv_presentation_events.id)${mirrorFence}`).bind(completedAt,presentationId,centerId,expectedClaimedAt),
    ];
    if(wish)updates.push(this.db.prepare(`UPDATE pinoria_wish_outbox_events SET completed_at=? WHERE id=? AND center_id=? AND published_at=? AND completed_at IS NULL`).bind(completedAt,presentationId,centerId,expectedClaimedAt));
    // The invalid JSON sentinel aborts the full batch on a lost CAS or missing mirror.
    updates.push(this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,"pinoria.presentation.close",?,?,?,CASE WHEN changes()=1 THEN ? ELSE '!' END,?)`).bind(
      createCanonicalId<"command_receipt">(),idempotencyKeyHash,requestFingerprint,presentationId,JSON.stringify({presentationId,completedAt}),completedAt));
    updates.push(new AuditRepository(this.db).prepareAppend(audit));
    try{
      const results=await this.db.batch(updates);
      if(Number(results[0]?.meta.changes??0)!==1)conflict("Presentation close CAS conflicted");
    }catch(error){
      const raced=await this.readCloseReceipt(presentationId,idempotencyKeyHash,requestFingerprint);
      if(raced)return raced;
      // A competing operator may complete under another key after our preflight.
      // Map only observed competing completions to canonical Conflict.
      const [latest,otherReceipt]=await this.db.batch([
        this.db.prepare(`SELECT completed_at FROM pinoria_tv_presentation_events WHERE id=? AND center_id=?`).bind(presentationId,centerId),
        this.db.prepare(`SELECT id FROM command_receipts WHERE command_scope='pinoria.presentation.close' AND subject_id=? LIMIT 1`).bind(presentationId),
      ]);
      const settled=latest?.results?.[0] as {completed_at:string|null}|undefined;
      if(settled?.completed_at||(otherReceipt?.results?.length??0)>0)conflict("Presentation close CAS conflicted");
      throw error;
    }
    return{presentationId,completedAt};
  }
  private active(centerId:CanonicalId<"center">){return this.db.prepare(`${selectSql()} WHERE center_id=? AND claimed_at IS NOT NULL AND completed_at IS NULL ORDER BY sequence LIMIT 1`).bind(centerId).first<Row>();}
}
function selectSql(){return`SELECT id,center_id,event_kind,payload_json,claimed_at,completed_at FROM pinoria_tv_presentation_events`;}
function project(row:Row):ClaimedPinoriaPresentation{
  if(!row.claimed_at)conflict("Pinoria presentation was not claimed");let raw:unknown;
  try{raw=JSON.parse(row.payload_json);}catch{conflict("Pinoria presentation payload is invalid");}
  if(!raw||typeof raw!=="object"||Array.isArray(raw))conflict("Pinoria presentation payload is invalid");
  const envelope=raw as {kind?:unknown;projection?:unknown};
  if(envelope.kind!==row.event_kind||!envelope.projection||typeof envelope.projection!=="object"||Array.isArray(envelope.projection))conflict("Pinoria presentation envelope is invalid");
  return{id:row.id,kind:row.event_kind,projection:envelope.projection as Record<string,unknown>,claimedAt:row.claimed_at};
}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
