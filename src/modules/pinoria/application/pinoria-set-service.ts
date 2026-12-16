/** PAP-1226 / PAP-1120: SET is an Item with revision-bound references, never a second catalog. */
import type { RequestContext } from "../../../app/request-context";
import {preparePinoriaItemTombstoneCleanup,prepareTagRecordCasFence} from "../../global-tags/application/pinoria-item-tombstone-cleanup";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { assertAcyclicVariantLink, assertPublishableSetMembers, ItemRelationError, type ItemRelation, type ItemSlot } from "../domain/pinoria-item-s2-relations";
import type { CommandEvidence } from "./pinoria-item-service";
import { R2MediaStorage } from "../../media/infrastructure/r2/r2-media-storage";

export interface PinoriaSetInput {
  key:string; displayName:string; type:"SET"; starterEligible:boolean; description?:string|null;
  memberItemIds:CanonicalId<"pinoria_item">[];
  variantOfItemId?:CanonicalId<"pinoria_item">|null;
}
type Status="DRAFT"|"PUBLISHED"|"UNPUBLISHED";
type SetRow={id:CanonicalId<"pinoria_item">;item_key:string;display_name:string;item_type:string;status:Status;revision:number;
  starter_eligible:number;published_membership_revision:number|null;variant_of_item_id:string|null;
  created_at:string;updated_at:string;published_at:string|null;unpublished_at:string|null;};
type MemberRow={id:string;ordinal:number;item_type:"WEARABLE"|"ACCESSORY"|"SET";status:Status;slot:ItemSlot|null;
  asset_key:string|null;asset_mime_type:string|null;asset_byte_size:number|null;asset_sha256:string|null;
  position_x:number;position_y:number;scale:number;rotation_degrees:number|null;variant_of_item_id:string|null;};
type Receipt={request_fingerprint:string;result_json:string};

export class PinoriaSetService {
  constructor(private readonly db:D1Database,private readonly media:R2Bucket,private readonly clock:()=>Date=()=>new Date()){}
  async get(id:CanonicalId<"pinoria_item">){
    const row=await this.row(id),published=row.status==="PUBLISHED";
    const revision=row.status==="DRAFT"?row.revision:row.published_membership_revision;
    const members=revision===null?[]:await this.members(id,revision);
    const revisions=(await this.db.prepare("SELECT revision,action,snapshot_json,actor_user_id,request_id,created_at FROM pinoria_item_revisions WHERE item_id=? ORDER BY revision DESC").bind(id).all<{revision:number;action:string;snapshot_json:string;actor_user_id:string;request_id:string;created_at:string}>()).results;
    const effective=published?revisions.find(r=>r.action==="PUBLISHED"):revisions[0];
    const description=effective?((JSON.parse(effective.snapshot_json) as {description?:string|null}).description??null):null;
    const history=revisions.map(r=>({revision:r.revision,action:r.action,actorUserId:r.actor_user_id,requestId:r.request_id,createdAt:r.created_at}));
    const projection={id:row.id,key:row.item_key,displayName:row.display_name,type:"SET" as const,status:row.status,
      slot:null,asset:null,positionX:0,positionY:0,scale:1,rotationDegrees:null,revision:row.revision,
      starterEligible:row.starter_eligible===1,variantOfItemId:row.variant_of_item_id,
      description,memberCount:members.length,createdByUserId:revisions.at(-1)?.actor_user_id??null,updatedByUserId:revisions[0]?.actor_user_id??null,history,members,createdAt:row.created_at,updatedAt:row.updated_at,publishedAt:row.published_at,unpublishedAt:row.unpublished_at,
      pendingDraft:undefined as (PinoriaSetInput&{revision:number})|undefined};
    if(!published)return projection;
    const pending=await this.db.prepare("SELECT action,snapshot_json FROM pinoria_item_revisions WHERE item_id=? AND revision=?")
      .bind(id,row.revision).first<{action:string;snapshot_json:string}>();
    if(pending?.action!=="UPDATED")return projection;
    const value=JSON.parse(pending.snapshot_json) as PinoriaSetInput&{status:string;pending:boolean};
    if(value.status!=="DRAFT"||value.pending!==true)conflict("Invalid pending SET draft");
    return {...projection,pendingDraft:{...value,revision:row.revision}};
  }
  async create(context:RequestContext,actor:CanonicalId<"access_user">,evidence:CommandEvidence,input:PinoriaSetInput){
    validate(input);const replay=await this.receipt("CREATE",evidence);if(replay)return this.get(replay);
    const id=createCanonicalId<"pinoria_item">(),at=this.clock().toISOString();
    await this.checkVariant(id,input.variantOfItemId??null);
    const write=this.db.prepare(`INSERT INTO pinoria_items(
      id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,asset_sha256,
      position_x,position_y,scale,rotation_degrees,revision,created_by_user_id,created_at,updated_at,
      published_at,unpublished_at,variant_of_item_id,starter_eligible,published_membership_revision)
      VALUES(?,?,?,'SET',NULL,'DRAFT',NULL,NULL,NULL,NULL,0,0,1,NULL,1,?,?,?,NULL,NULL,?,?,NULL)`)
      .bind(id,input.key,input.displayName,actor,at,at,input.variantOfItemId??null,input.starterEligible?1:0);
    await this.commit(context,actor,"CREATED",id,1,"CREATE",evidence,{...input,description:input.description??null,status:"DRAFT"},write,input.memberItemIds,at);
    return this.get(id);
  }
  async update(context:RequestContext,actor:CanonicalId<"access_user">,id:CanonicalId<"pinoria_item">,
    expectedRevision:number,evidence:CommandEvidence,input:PinoriaSetInput){
    validate(input);const replay=await this.receipt("UPDATE",evidence);if(replay)return this.get(replay);
    const row=await this.row(id);if(row.status==="UNPUBLISHED")conflict("Unpublished SET cannot be edited");
    const current=await this.get(id);const target=input.variantOfItemId===undefined
      ? (current.pendingDraft?.variantOfItemId===undefined?row.variant_of_item_id:current.pendingDraft.variantOfItemId)
      : input.variantOfItemId;
    await this.checkVariant(id,target??null);
    const effective={...input,description:input.description===undefined?(current.pendingDraft?.description===undefined?current.description:current.pendingDraft.description):input.description,variantOfItemId:target??null},at=this.clock().toISOString(),next=expectedRevision+1;
    const published=row.status==="PUBLISHED";
    const write=published
      ? this.db.prepare("UPDATE pinoria_items SET revision=revision+1,updated_at=? WHERE id=? AND revision=? AND status='PUBLISHED'")
        .bind(at,id,expectedRevision)
      : this.db.prepare(`UPDATE pinoria_items SET item_key=?,display_name=?,starter_eligible=?,variant_of_item_id=?,
        revision=revision+1,updated_at=? WHERE id=? AND revision=? AND status='DRAFT'`)
        .bind(input.key,input.displayName,input.starterEligible?1:0,target??null,at,id,expectedRevision);
    await this.commit(context,actor,"UPDATED",id,next,"UPDATE",evidence,
      {...effective,status:"DRAFT",...(published?{pending:true}:{})},write,input.memberItemIds,at);
    return this.get(id);
  }
  async transition(context:RequestContext,actor:CanonicalId<"access_user">,id:CanonicalId<"pinoria_item">,
    expectedRevision:number,evidence:CommandEvidence,action:"PUBLISH"|"UNPUBLISH"){
    const replay=await this.receipt(action,evidence);if(replay)return this.get(replay);
    const row=await this.row(id),current=await this.get(id);
    if(row.revision!==expectedRevision)conflict("SET revision is stale");
    if(action==="UNPUBLISH"){
      if(row.status!=="PUBLISHED"||current.pendingDraft)conflict("SET must have a stable Published revision to unpublish");
      const at=this.clock().toISOString(),next=expectedRevision+1;
      const write=this.db.prepare(`UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,
        unpublished_at=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? AND status='PUBLISHED'`)
        .bind(at,at,id,expectedRevision);
      await this.commit(context,actor,"UNPUBLISHED",id,next,"UNPUBLISH",evidence,{type:"SET",key:current.key,displayName:current.displayName,description:current.description,starterEligible:current.starterEligible,memberItemIds:current.members.map(m=>m.id),variantOfItemId:current.variantOfItemId,status:"UNPUBLISHED"},write,[],at,false);
      return this.get(id);
    }
    if(row.status!=="DRAFT"&&!(row.status==="PUBLISHED"&&current.pendingDraft))conflict("No publishable SET draft");
    const shape:PinoriaSetInput=current.pendingDraft??{
      type:"SET",key:row.item_key,displayName:row.display_name,description:current.description,starterEligible:row.starter_eligible===1,
      memberItemIds:current.members.map(m=>m.id as CanonicalId<"pinoria_item">),
      variantOfItemId:row.variant_of_item_id as CanonicalId<"pinoria_item">|null};
    const members=await this.members(id,expectedRevision);
    try{assertPublishableSetMembers(members.map(m=>({id:m.id,type:m.item_type,status:m.status,
        slot:m.slot,assetKey:m.asset_key,variantOfItemId:m.variant_of_item_id})),shape.starterEligible);}
    catch(error){if(error instanceof ItemRelationError)invalid(error.message);throw error;}
    const storage=new R2MediaStorage(this.media);
    for(const member of members){
      const asset=await storage.head(member.asset_key!);
      if(!asset||asset.mimeType!==member.asset_mime_type||asset.byteSize!==member.asset_byte_size
        ||asset.customMetadata.source!=="PNR-ITEM/V1"||asset.customMetadata.contentSha256!==member.asset_sha256)
        invalid("SET member media must be a valid published Item upload");
    }
    await this.checkVariant(id,shape.variantOfItemId??null);
    const at=this.clock().toISOString(),next=expectedRevision+1;
    const write=row.status==="DRAFT"
      ?this.db.prepare(`UPDATE pinoria_items SET status='PUBLISHED',published_at=?,unpublished_at=NULL,
        published_membership_revision=?,revision=revision+1,updated_at=?
        WHERE id=? AND revision=? AND status='DRAFT'`).bind(at,expectedRevision,at,id,expectedRevision)
      :this.db.prepare(`UPDATE pinoria_items SET item_key=?,display_name=?,starter_eligible=?,
        variant_of_item_id=?,published_membership_revision=?,published_at=?,revision=revision+1,updated_at=?
        WHERE id=? AND revision=? AND status='PUBLISHED'`)
        .bind(shape.key,shape.displayName,shape.starterEligible?1:0,shape.variantOfItemId??null,expectedRevision,at,at,id,expectedRevision);
    await this.commit(context,actor,"PUBLISHED",id,next,"PUBLISH",evidence,{...shape,status:"PUBLISHED"},write,[],at,false);
    return this.get(id);
  }
  /** Logical deletion only: the canonical Item and immutable membership history remain. */
  async deleteDraft(context:RequestContext,actor:CanonicalId<"access_user">,id:CanonicalId<"pinoria_item">,
    expectedRevision:number,evidence:CommandEvidence){
    // Reuse the existing retirement receipt scope; the precise path + body is fingerprinted.
    const replay=await this.receipt("UNPUBLISH",evidence);
    if(replay){
      if(replay!==id)conflict("Starter Draft deletion receipt mismatch");
      const marker=await this.db.prepare(`SELECT i.revision FROM pinoria_items i JOIN pinoria_item_revisions r
        ON r.item_id=i.id AND r.revision=i.revision WHERE i.id=? AND json_extract(r.snapshot_json,'$.deletedDraft')=1`)
        .bind(id).first<{revision:number}>();
      if(!marker||marker.revision!==expectedRevision+1)conflict("Starter Draft deletion receipt mismatch");
      return {id,revision:marker.revision,deleted:true};
    }
    const row=await this.row(id);
    if(row.status!=="DRAFT"||row.starter_eligible!==1||row.published_membership_revision!==null||row.revision!==expectedRevision)
      conflict("Only a never-published Starter Draft at the exact revision can be deleted");
    const at=this.clock().toISOString(),next=expectedRevision+1;
    const write=this.db.prepare(`UPDATE pinoria_items SET status='UNPUBLISHED',starter_eligible=0,
      unpublished_at=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? AND status='DRAFT'
      AND starter_eligible=1 AND published_membership_revision IS NULL
      AND NOT EXISTS(SELECT 1 FROM pinoria_item_revisions r WHERE r.item_id=pinoria_items.id AND r.action='PUBLISHED')
      AND NOT EXISTS(SELECT 1 FROM pinoria_items i WHERE i.variant_of_item_id=pinoria_items.id)
      AND NOT EXISTS(SELECT 1 FROM pinoria_item_revisions r WHERE r.item_id<>pinoria_items.id AND json_extract(r.snapshot_json,'$.variantOfItemId')=pinoria_items.id)
      AND NOT EXISTS(SELECT 1 FROM pinoria_item_set_members m WHERE m.member_item_id=pinoria_items.id)
      AND NOT EXISTS(SELECT 1 FROM pinoria_self_set_command_receipts r WHERE r.set_item_id=pinoria_items.id)
      AND NOT EXISTS(SELECT 1 FROM pinoria_self_active_sets a WHERE a.set_item_id=pinoria_items.id)
      AND NOT EXISTS(SELECT 1 FROM pinoria_self_set_events e WHERE e.before_set_item_id=pinoria_items.id)
      AND NOT EXISTS(SELECT 1 FROM pinoria_self_item_ownership o WHERE o.item_id=pinoria_items.id)`)
      .bind(at,at,id,expectedRevision);
    const current=await this.get(id);
    await this.commit(context,actor,"UNPUBLISHED",id,next,"UNPUBLISH",evidence,
      {type:"SET",key:row.item_key,displayName:row.display_name,description:current.description,
       starterEligible:false,memberItemIds:current.members.map(m=>m.id),status:"UNPUBLISHED",deletedDraft:true},
      write,[],at,false,"PINORIA_ITEM_DRAFT_DELETED");
    return {id,revision:next,deleted:true};
  }
  private async row(id:CanonicalId<"pinoria_item">):Promise<SetRow>{
    const row=await this.db.prepare("SELECT * FROM pinoria_items WHERE id=? AND item_type='SET' AND NOT EXISTS(SELECT 1 FROM pinoria_item_revisions tomb WHERE tomb.item_id=pinoria_items.id AND tomb.revision=pinoria_items.revision AND json_extract(tomb.snapshot_json,'$.deletedDraft')=1)")
      .bind(id).first<SetRow>();
    if(!row)throw new DomainError({code:ErrorCode.NotFound,message:"SET Item not found",category:"not_found",httpStatus:404});
    return row;
  }
  private async members(id:string,revision:number):Promise<MemberRow[]>{
    const rows=await this.db.prepare(`SELECT m.ordinal,i.id,i.item_type,i.status,i.slot,i.asset_key,i.asset_mime_type,
      i.asset_byte_size,i.asset_sha256,i.position_x,i.position_y,i.scale,i.rotation_degrees,i.variant_of_item_id
      FROM pinoria_item_set_members m JOIN pinoria_items i ON i.id=m.member_item_id
      WHERE m.set_item_id=? AND m.set_revision=? ORDER BY m.ordinal`).bind(id,revision).all<MemberRow>();
    return rows.results;
  }
  private async checkVariant(id:string,target:string|null){
    try{await assertAcyclicVariantLink(id,target,async(key):Promise<ItemRelation|null>=>{
      const row=await this.db.prepare("SELECT id,item_type,status,slot,asset_key,variant_of_item_id FROM pinoria_items WHERE id=? AND NOT EXISTS(SELECT 1 FROM pinoria_item_revisions tomb WHERE tomb.item_id=pinoria_items.id AND tomb.revision=pinoria_items.revision AND json_extract(tomb.snapshot_json,'$.deletedDraft')=1)")
        .bind(key).first<{id:string;item_type:"WEARABLE"|"ACCESSORY"|"SET";status:Status;slot:ItemSlot|null;asset_key:string|null;variant_of_item_id:string|null}>();
      return row?{id:row.id,type:row.item_type,status:row.status,slot:row.slot,assetKey:row.asset_key,variantOfItemId:row.variant_of_item_id}:null;});}
    catch(e){if(e instanceof ItemRelationError){if(e.kind==="CONFLICT")conflict(e.message);invalid(e.message);}throw e;}
  }
  private async receipt(scope:string,evidence:CommandEvidence):Promise<CanonicalId<"pinoria_item">|null>{
    const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM pinoria_item_command_receipts
      WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope,evidence.idempotencyKeyHash).first<Receipt>();
    if(!row)return null;
    if(row.request_fingerprint!==evidence.requestFingerprint)conflict("Idempotency key reused with different SET input");
    const result=JSON.parse(row.result_json) as {id:CanonicalId<"pinoria_item">};
    return result.id;
  }
  private async commit(context:RequestContext,actor:CanonicalId<"access_user">,
    action:"CREATED"|"UPDATED"|"PUBLISHED"|"UNPUBLISHED",id:CanonicalId<"pinoria_item">,
    revision:number,scope:string,evidence:CommandEvidence,snapshot:unknown,write:D1PreparedStatement,
    members:CanonicalId<"pinoria_item">[],at:string,appendMembers=true,auditAction="PINORIA_ITEM_"+action){
    const revisionWrite=this.db.prepare(`INSERT INTO pinoria_item_revisions(id,item_id,revision,action,snapshot_json,actor_user_id,request_id,created_at)
      VALUES(?,?,?,?,CASE WHEN EXISTS(SELECT 1 FROM pinoria_items target JOIN pinoria_item_revisions tomb ON tomb.item_id=target.id AND tomb.revision=target.revision WHERE target.id=json_extract(?,'$.variantOfItemId') AND json_extract(tomb.snapshot_json,'$.deletedDraft')=1) THEN NULL ELSE ? END,?,?,?)`).bind(createCanonicalId<"pinoria_item_revision">(),id,revision,action,JSON.stringify(snapshot),JSON.stringify(snapshot),actor,context.requestId,at);
    const memberWrites=appendMembers?members.map((member,index)=>this.db.prepare(`INSERT INTO pinoria_item_set_members
      (set_item_id,set_revision,ordinal,member_item_id) VALUES(?,?,?,?)`).bind(id,revision,index+1,member)):[];
    const receipt=this.db.prepare(`INSERT INTO pinoria_item_command_receipts
      (id,command_scope,idempotency_key_hash,request_fingerprint,result_json,actor_user_id,request_id,created_at)
      VALUES(?,?,?,?,?,?,?,?)`).bind(createCanonicalId<"pinoria_item_command_receipt">(),scope,evidence.idempotencyKeyHash,
      evidence.requestFingerprint,JSON.stringify({id,revision,status:action}),actor,context.requestId,at);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,auditAction,"pinoria_item",id,
      {revision,commandScope:scope,itemType:"SET"},{type:"user",id:actor},at));
    const deleting=auditAction==="PINORIA_ITEM_DRAFT_DELETED";
    const cleanup=deleting?await preparePinoriaItemTombstoneCleanup(this.db,context,actor,id,revision,at):[];
    try{await this.db.batch([write,...(deleting?[prepareTagRecordCasFence(this.db)]:[]),revisionWrite,...memberWrites,...cleanup,receipt,audit]);}
    catch(error){const e=String(error);
      if(/integer overflow|PINORIA_ITEM_STALE_REVISION|UNIQUE constraint failed|PINORIA_ITEM_VARIANT_CYCLE|NOT NULL constraint failed: pinoria_item_revisions.snapshot_json/.test(e))conflict("SET revision, relation or receipt conflict");
      if(/FOREIGN KEY constraint failed|PINORIA_SET_|CHECK constraint failed/.test(e))invalid("SET membership or publication invalid");
      throw error;
    }
  }
}
function validate(input:PinoriaSetInput){
  if(input.type!=="SET"||!/^[a-z0-9][a-z0-9._-]{0,119}$/.test(input.key)
    ||!input.displayName.trim()||input.displayName.length>160||typeof input.starterEligible!=="boolean"
    ||(input.description!==undefined&&input.description!==null&&(typeof input.description!=="string"||input.description.length>1000))
    ||!Array.isArray(input.memberItemIds)||input.memberItemIds.length>8
    ||new Set(input.memberItemIds).size!==input.memberItemIds.length)invalid("Invalid SET input");
}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
