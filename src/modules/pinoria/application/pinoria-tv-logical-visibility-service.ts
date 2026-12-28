/** PAP-1751 / Epic PAP-650 PNR-TV — logical TV visibility metadata only.
 * Never retarget the immutable Policy key, read private config, or authorize Viewer.
 */
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";

import {formatHouseAmbientInstanceRef} from "../domain/house-ambient-instance-ref";

export type VisibilityScope="DEFAULT"|"CENTER";
export type LogicalVisibility={
  id:string;originCenterId:CanonicalId<"center">|null;name:string;
  scope:VisibilityScope;assignedCenterIds:CanonicalId<"center">[];
  revision:number;createdAt:string|null;createdByUserId:string|null;
  updatedAt:string|null;updatedByUserId:string|null;
};
type Row={
 policy_ref:string;origin_center_id:string|null;display_name:string;visibility_scope:VisibilityScope;
 assigned_center_ids_json:string;revision:number;created_at:string;created_by_user_id:string;
 updated_at:string;updated_by_user_id:string;
};
export type VisibilityDraft={name:string;scope:VisibilityScope;assignedCenterIds:string[];expectedRevision:number};
const invalid=(message:string):never=>{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});};
const missing=():never=>{throw new DomainError({code:ErrorCode.NotFound,message:"Logical TV Policy is unavailable",category:"not_found",httpStatus:404});};
const conflict=():never=>{throw new DomainError({code:ErrorCode.Conflict,message:"Logical TV visibility changed; refresh and retry",category:"conflict",httpStatus:409});};
export function canonicalCenter(value:string):CanonicalId<"center"> {
 try{return parseCanonicalId<"center">(value);}catch{return invalid("Canonical Center ID is invalid");}
}
export function policyOrigin(policyRef:string):CanonicalId<"center">|null {
 if(policyRef==="tvp1-default")return null;
 if(!policyRef.startsWith("tvp1-center-"))return invalid("TV Policy reference is invalid");
 return canonicalCenter(policyRef.slice("tvp1-center-".length));
}
function project(row:Row):LogicalVisibility {
 return {id:row.policy_ref,originCenterId:row.origin_center_id?canonicalCenter(row.origin_center_id):null,
  name:row.display_name,scope:row.visibility_scope,
  assignedCenterIds:JSON.parse(row.assigned_center_ids_json) as CanonicalId<"center">[],
  revision:row.revision,createdAt:row.created_at,createdByUserId:row.created_by_user_id,
  updatedAt:row.updated_at,updatedByUserId:row.updated_by_user_id};
}
export function validateDraft(value:VisibilityDraft):VisibilityDraft {
 if(typeof value.name!=="string"||value.name!==value.name.trim()||value.name.length<1||value.name.length>200)
  return invalid("TV display name must be trimmed and contain 1–200 characters");
 if(value.scope!=="DEFAULT"&&value.scope!=="CENTER")return invalid("TV visibility scope is invalid");
 if(!Array.isArray(value.assignedCenterIds)||value.assignedCenterIds.length>100)
  return invalid("TV Center assignment must contain at most 100 Centers");
 const ids=value.assignedCenterIds.map(id=>typeof id==="string"?canonicalCenter(id):invalid("Center ID must be a string"));
 if(new Set(ids).size!==ids.length)return invalid("Duplicate TV Center assignment");
 if(value.scope==="DEFAULT"&&ids.length)return invalid("DEFAULT visibility cannot have explicit Center assignments");
 if(!Number.isSafeInteger(value.expectedRevision)||value.expectedRevision<0)
  return invalid("Expected visibility revision is invalid");
 return {...value,assignedCenterIds:ids};
}
export class PinoriaTvLogicalVisibilityService {
 constructor(private readonly db:D1Database){}
 async activeCenter(centerId:CanonicalId<"center">):Promise<{id:CanonicalId<"center">;name:string}> {
  const row=await this.db.prepare("SELECT id,display_name FROM centers WHERE id=? AND status='active' LIMIT 1")
   .bind(centerId).first<{id:string;display_name:string}>();
  if(!row)return missing();
  return {id:canonicalCenter(row.id),name:row.display_name};
 }
 async get(policyRef:string):Promise<LogicalVisibility> {
  const origin=policyOrigin(policyRef);
  const originCenter=origin?await this.activeCenter(origin):null;
  const row=await this.db.prepare(`SELECT policy_ref,origin_center_id,display_name,visibility_scope,
    assigned_center_ids_json,revision,created_at,created_by_user_id,updated_at,updated_by_user_id
    FROM pinoria_tv_logical_visibility WHERE policy_ref=? LIMIT 1`)
   .bind(policyRef).first<Row>();
  if(row)return project(row);
  return {id:policyRef,originCenterId:origin,name:originCenter?"Ambient Welcome · "+originCenter.name:"Ambient Welcome · Mặc định",
   scope:origin?"CENTER":"DEFAULT",assignedCenterIds:origin?[origin]:[],revision:0,
   createdAt:null,createdByUserId:null,updatedAt:null,updatedByUserId:null};
 }
 /** One statement/trigger transaction: CAS and audit append are inseparable. */
 async save(policyRef:string,draft:VisibilityDraft,actorUserId:CanonicalId<"access_user">):Promise<LogicalVisibility> {
  const input=validateDraft(draft);
  const current=await this.get(policyRef);
  for(const id of input.assignedCenterIds)await this.activeCenter(canonicalCenter(id));
  if(current.revision!==input.expectedRevision)return conflict();
  const now=new Date().toISOString(),json=JSON.stringify(input.assignedCenterIds);
  try {
   if(input.expectedRevision===0) {
    await this.db.prepare(`INSERT INTO pinoria_tv_logical_visibility
     (policy_ref,origin_center_id,display_name,visibility_scope,assigned_center_ids_json,
     revision,created_at,updated_at,created_by_user_id,updated_by_user_id)
     VALUES(?,?,?,?,?,1,?,?,?,?)`)
     .bind(policyRef,current.originCenterId,input.name,input.scope,json,now,now,actorUserId,actorUserId).run();
   }else{
    const changed=await this.db.prepare(`UPDATE pinoria_tv_logical_visibility
     SET display_name=?,visibility_scope=?,assigned_center_ids_json=?,
     revision=revision+1,updated_at=?,updated_by_user_id=?
     WHERE policy_ref=? AND revision=? RETURNING policy_ref`)
     .bind(input.name,input.scope,json,now,actorUserId,policyRef,input.expectedRevision).first<{policy_ref:string}>();
    if(!changed)return conflict();
   }
  }catch(error) {
   if(error instanceof DomainError)throw error;
   const message=String(error);
   if(/UNIQUE|CONSTRAINT|PNR_TV_REVISION|PNR_TV_ASSIGNMENT|FOREIGN KEY/i.test(message))return conflict();
   throw error;
  }
  return this.get(policyRef);
 }
 /** PAP-1859 / Epic PAP-650 PNR-TV: one bulk SELECT for an authorized Directory page.
  * Missing rows preserve the implicit logical-slot fallback; never make N queries.
  */
 async persistedForPolicies(policyRefs:readonly string[]):Promise<LogicalVisibility[]> {
  if(policyRefs.length===0)return [];
  if(policyRefs.length>50||new Set(policyRefs).size!==policyRefs.length)
   return invalid("TV Directory visibility page is invalid");
  for(const ref of policyRefs)policyOrigin(ref);
  const placeholders=policyRefs.map(()=>"?").join(",");
  const sql="SELECT policy_ref,origin_center_id,display_name,visibility_scope,"
   +" assigned_center_ids_json,revision,created_at,created_by_user_id,updated_at,updated_by_user_id"
   +" FROM pinoria_tv_logical_visibility WHERE policy_ref IN ("+placeholders+")";
  const rows=await this.db.prepare(sql).bind(...policyRefs).all<Row>();
  return rows.results.map(project);
 }
 /** Authenticated Center-bound metadata only: no config, display, player, or link. */
 async listForCenter(centerId:CanonicalId<"center">):Promise<Array<{id:string;name:string;scope:VisibilityScope}>>{
  const center=await this.activeCenter(centerId);
  const rows=await this.db.prepare(`SELECT policy_ref,display_name,visibility_scope FROM pinoria_tv_logical_visibility
   WHERE visibility_scope='DEFAULT'
    OR EXISTS(SELECT 1 FROM json_each(pinoria_tv_logical_visibility.assigned_center_ids_json) j WHERE j.value=?)
   ORDER BY policy_ref`).bind(centerId)
   .all<{policy_ref:string;display_name:string;visibility_scope:VisibilityScope}>();
  const visible=rows.results.map(row=>({
   id:row.policy_ref==="tvp1-default"&&row.visibility_scope==="CENTER"
    ?formatHouseAmbientInstanceRef(centerId):row.policy_ref,
   name:row.display_name,scope:row.visibility_scope,
  }));
  if(!rows.results.some(row=>row.policy_ref==="tvp1-default")) {
   // A persisted DEFAULT slot switched to CENTER [] must stay hidden everywhere.
   const existing=await this.db.prepare("SELECT 1 AS present FROM pinoria_tv_logical_visibility WHERE policy_ref='tvp1-default' LIMIT 1")
    .first<{present:number}>();
   if(!existing)visible.push({id:"tvp1-default",name:"Ambient Welcome · Mặc định",scope:"DEFAULT"});
  }
  const hasHouseAmbient=visible.some(row=>row.id===formatHouseAmbientInstanceRef(centerId));
  const localRef="tvp1-center-"+centerId;
  if(!hasHouseAmbient&&!rows.results.some(row=>row.policy_ref===localRef)) {
   const own=await this.db.prepare("SELECT 1 AS present FROM pinoria_tv_logical_visibility WHERE policy_ref=? LIMIT 1")
    .bind(localRef).first<{present:number}>();
   if(!own)visible.push({id:localRef,name:"Ambient Welcome · "+center.name,scope:"CENTER"});
  }
  return visible.sort((a,b)=>a.id.localeCompare(b.id));
 }
}
