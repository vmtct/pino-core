import type {AccessService} from "../../modules/access-control/application/access-service";
import type {StaffMemberAccessProof} from "../../modules/access-control/domain/types";
import {gardenClassResponsibility} from "./pinoria-garden-classroom";
// PAP-2947 Sky Garden. Private PA adapter. Host must verify active classroom assignment.
import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {executeGardenLifecycle} from "../../modules/pinoria/application/pinoria-garden-lifecycle";
import {eligibleAvatarWorldLearnerSql,resolveAvatarWorldLearner} from "../../modules/pinoria/application/world-avatar-learner-eligibility";
import {parseCanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import type {BoAccessRequest} from "../bo/bo-transport";

type Action="pot"|"plant"|"replace"|"swap"|"harvest"|"formation";
type Scope={centerId:string;selfId:string;world:string;windowId?:string|undefined;kind:Action};
type VerifyAssignment=(principal:AccessPrincipal,scope:Readonly<Scope>)=>Promise<Scope & {
 actorId:string;role:"PA";surface:"TOS";assigned:boolean
}>;
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid garden request",category:"validation",httpStatus:400});}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Garden activity unavailable",category:"forbidden",httpStatus:403});}
function id<T extends string>(s:unknown){if(typeof s!=="string")invalid();try{return parseCanonicalId<T>(s);}catch{invalid();}}
function positive(n:unknown){if(typeof n!=="number"||!Number.isSafeInteger(n)||n<1)invalid();return n;}
function slot(v:unknown){if(typeof v!=="string"||!/^[1-4][.][1-5]$/.test(v))invalid();return v;}

export async function dispatchPaGarden(db:D1Database,ctx:RequestContext,principal:AccessPrincipal,request:BoAccessRequest,
 verify:VerifyAssignment,enabled=false,clock=Date.now){
 const route=/^pinoria\/garden\/learners\/([^/]+)\/worlds\/([^/]+)\/execute$/.exec(request.path);
 if(!route||!enabled||ctx.environment!=="staging")return null;
 if(ctx.actor?.actorType!=="user"||ctx.actor.support||principal.userId!==ctx.actor.actorId||principal.externalProvider!=="local_password"||!verify)denied();
 if(request.method!=="POST"||!request.resource||Object.keys(request.resource).join(",")!=="centerId"||
   !request.body||typeof request.body!=="object"||Array.isArray(request.body))invalid();
 const b=request.body as Record<string,unknown>,kind=b.kind,key=request.idempotencyKey?.trim();
 if(kind!=="pot"&&kind!=="plant"&&kind!=="replace"&&kind!=="swap"&&kind!=="harvest"&&kind!=="formation")invalid();
 const allowed=["kind","windowId","worldVersion","version","reason",...(kind==="formation"?["expectedFormation","desired"]:["slot"])];
 if(kind==="plant"||kind==="replace")allowed.push("seed","revision");
 if(kind==="replace"){allowed.push("confirmLoss");if(b.confirmLoss!==true)invalid();}
 if(kind==="pot")allowed.push("potId","revision");
 if(kind==="swap")allowed.push("to");
 if(Object.keys(b).some(k=>!allowed.includes(k))||!key||key.length>160||typeof b.reason!=="string"||!b.reason.trim()||b.reason.length>1000)invalid();
 const centerId=id<"center">(request.resource.centerId),selfId=id<"pinoria_self">(route[1]),world=id<"pinoria_world_instance">(route[2]);
 const windowId=b.windowId===undefined?undefined:id<"garden_window">(b.windowId);
 const base={world,worldVersion:positive(b.worldVersion),version:positive(b.version),key,reason:b.reason.trim()};
 let command:Parameters<typeof executeGardenLifecycle>[3];
 if(kind==="formation"){
  const expectedFormation=b.expectedFormation;
  if(typeof expectedFormation!=="number"||!Number.isSafeInteger(expectedFormation)||expectedFormation<0||!Array.isArray(b.desired)||b.desired.length>4)invalid();
  const desired=b.desired.map((row:unknown)=>{
   if(!row||typeof row!=="object"||Object.keys(row).sort().join(",")!=="expertId,lane")invalid();
   const entry=row as Record<string,unknown>;
   return {lane:positive(entry.lane),expertId:id<"pinoria_garden_item">(entry.expertId)};
  });
  command={...base,kind,expectedFormation,desired};
 }else{
  const location=slot(b.slot);
  if(kind==="pot"&&b.potId===null&&b.revision!==null)invalid();
  command=kind==="pot"?{...base,kind,slot:location,potId:b.potId===null?null:id<"pinoria_garden_item">(b.potId),revision:b.potId===null?null:positive(b.revision)}:kind==="swap"?{...base,kind,slot:location,to:slot(b.to)}:kind==="harvest"?{...base,kind,slot:location}:
   {...base,kind,slot:location,seed:id<"pinoria_garden_item">(b.seed),revision:positive(b.revision),confirmLoss:kind==="replace"};
 }
 const target=Object.freeze({centerId,selfId,world,windowId,kind});
 async function authorize(){
  const a=await verify(principal,target);
  if(!a||a.assigned!==true||a.role!=="PA"||a.surface!=="TOS"||a.actorId!==principal.userId||
    a.centerId!==centerId||a.selfId!==selfId||a.world!==world||a.windowId!==windowId||a.kind!==kind)denied();
  return {...a,activity:windowId!==undefined};
 }
 await authorize();
 const subject=await resolveAvatarWorldLearner(db,selfId,centerId);
 try{
  const data=await executeGardenLifecycle(db,ctx,subject,command,authorize,clock);
  return {status:200,body:{data}};
 }catch(error){
  if(error instanceof DomainError)throw error;
  if(error instanceof Error&&/GARDEN_ACTIVITY_DENIED/.test(error.message))denied();
  if(error instanceof Error&&/GARDEN_|CHECK constraint failed|UNIQUE constraint failed/.test(error.message))
   throw new DomainError({code:ErrorCode.Conflict,message:"Refresh garden and verify the selected plant",category:"conflict",httpStatus:409});
  throw error;
 }
}

export async function dispatchGardenPasswordRequest(db:D1Database,ctx:RequestContext,access:AccessService,
 principal:AccessPrincipal,proof:StaffMemberAccessProof|null,request:Pick<BoAccessRequest,"method"|"path"|"body"|"idempotencyKey">){
 const gardenPath=request.path.replace(/^\/+|\/+$/g,"");
 const rosterPath=/^pinoria\/garden\/students\/([^/]+)\/snapshot$/.exec(gardenPath);
 if(ctx.environment!=="staging"||(!rosterPath&&!/^pinoria\/garden\/learners\/[^/]+\/worlds\/[^/]+\/(?:execute|snapshot)$/.test(gardenPath)))return null;
 if(!request.body||typeof request.body!=="object"||Array.isArray(request.body))invalid();
 const {centerId:rawCenter,runningClassId:rawClass,teachingContextKey,...body}=request.body as Record<string,unknown>;
 const centerId=id<"center">(rawCenter);
 const stationMode=rawClass===undefined&&teachingContextKey===undefined;
 const runningClassId=stationMode?null:id<"running_class">(rawClass);
 if(!stationMode&&(typeof teachingContextKey!=="string"||!teachingContextKey.trim()))invalid();
 if(gardenPath.endsWith("/snapshot")){
  if(request.method!=="POST"||Object.keys(body).length)invalid();
  if(ctx.actor?.actorType!=="user"||ctx.actor.support||principal.userId!==ctx.actor.actorId||principal.externalProvider!=="local_password")denied();
  const parts=gardenPath.split("/");
  const student=rosterPath?id<"student_profile">(rosterPath[1]):null;
  const targets=student?await db.prepare(`SELECT g.self_id,i.id FROM pinoria_world_instances i
    JOIN pinoria_garden_instances g ON g.world_instance_id=i.id
    JOIN student_center_affiliations a ON a.student_profile_id=i.student_profile_id
    WHERE i.student_profile_id=? AND i.status='LIVE' AND a.center_id=? LIMIT 2`)
    .bind(student,centerId).all<{self_id:string;id:string}>():null;
  if(targets&&targets.results.length!==1)denied();
  const selfId=id<"pinoria_self">(targets?targets.results[0]!.self_id:parts[3]);
  const world=id<"pinoria_world_instance">(targets?targets.results[0]!.id:parts[5]);
  if(stationMode){await access.authorizeGardenPaActor(principal,centerId,proof);}
  else{const duty=await gardenClassResponsibility(db,access,principal,proof,{centerId,runningClassId:runningClassId!,teachingContextKey:teachingContextKey as string,selfId});
  if(duty!=="TEACHER"&&duty!=="TEACHING_ASSISTANT")denied();}
  const now=Date.now();
  const rows=await db.prepare(`SELECT g.version,i.version AS worldVersion,w.id AS windowId,
    json_extract(r.config,'$.actions') AS actions,
    (SELECT json_group_array(lane) FROM pinoria_garden_capacity
     WHERE world_instance_id=i.id AND slot=0) AS lanes,
    (SELECT json_group_array(json_object('id',inv.item_id,'name',rev.display_name))
     FROM pinoria_garden_inventory inv
     JOIN pinoria_garden_items d ON d.id=inv.item_id AND d.kind='EXPERT'
     JOIN pinoria_garden_expert_credits e ON e.self_id=inv.self_id AND e.item_id=inv.item_id
     JOIN pinoria_garden_item_heads h ON h.item_id=inv.item_id AND h.enabled=1
     JOIN pinoria_garden_item_revisions rev ON rev.item_id=h.item_id AND rev.revision=h.revision
     WHERE inv.self_id=g.self_id AND inv.quantity=1) AS experts,
    (SELECT json_extract(state,'$.formation') FROM pinoria_garden_actions
     WHERE world_id=i.id AND self_id=g.self_id ORDER BY expected DESC LIMIT 1) AS formation,
    (SELECT json_group_array(lane||'.'||slot) FROM pinoria_garden_capacity
      WHERE world_instance_id=i.id AND slot>0) AS slots,
    (SELECT json_group_array(json_object('itemId',inv.item_id,'name',rev.display_name,
      'quantity',inv.quantity,'revision',h.revision))
     FROM pinoria_garden_inventory inv
     JOIN pinoria_garden_items d ON d.id=inv.item_id AND d.kind='SEED'
     JOIN pinoria_garden_item_heads h ON h.item_id=inv.item_id AND h.enabled=1
     JOIN pinoria_garden_item_revisions rev ON rev.item_id=h.item_id AND rev.revision=h.revision
     WHERE inv.self_id=g.self_id AND inv.quantity>0) AS seeds,
    (SELECT json_group_array(json_object('itemId',inv.item_id,'name',rev.display_name,
      'quantity',inv.quantity,'revision',h.revision))
     FROM pinoria_garden_inventory inv
     JOIN pinoria_garden_items d ON d.id=inv.item_id AND d.kind='POT'
     JOIN pinoria_garden_item_heads h ON h.item_id=inv.item_id AND h.enabled=1
     JOIN pinoria_garden_item_revisions rev ON rev.item_id=h.item_id AND rev.revision=h.revision
     WHERE inv.self_id=g.self_id AND inv.quantity>0) AS potStock,
    (SELECT json_extract(state,'$.pots') FROM pinoria_garden_actions
     WHERE world_id=i.id AND self_id=g.self_id ORDER BY expected DESC LIMIT 1) AS pots,
    (SELECT json_extract(state,'$.plants') FROM pinoria_garden_actions
     WHERE world_id=i.id AND self_id=g.self_id ORDER BY expected DESC LIMIT 1) AS plants
    FROM pinoria_garden_instances g JOIN pinoria_world_instances i ON i.id=g.world_instance_id
    JOIN pinoria_garden_templates t ON t.world_id=i.world_id AND t.status='ACTIVE'
    JOIN (${eligibleAvatarWorldLearnerSql}) l ON l.student_profile_id=i.student_profile_id AND l.scope_count=1
    LEFT JOIN pinoria_garden_windows w ON w.center_id=? AND w.enabled=1
     AND w.start_ms<=? AND (w.end_ms IS NULL OR ?<w.end_ms)
     AND EXISTS(SELECT 1 FROM pinoria_garden_published_roots p WHERE p.root_id=w.root_id AND p.kind='ACTIVITY')
     AND NOT EXISTS(SELECT 1 FROM pinoria_garden_windows n WHERE n.center_id=w.center_id AND n.root_id=w.root_id AND n.version>w.version)
    LEFT JOIN pinoria_garden_root_versions r ON r.root_id=w.root_id AND r.version=w.revision
    WHERE i.id=? AND (? IS NULL OR i.student_profile_id=?) AND i.status='LIVE' AND g.self_id=?
    ORDER BY w.id`).bind(selfId,centerId,centerId,now,now,world,student,student,selfId)
    .all<{version:number;worldVersion:number;windowId:string;lanes:string;experts:string;formation:string|null;potStock:string;pots:string|null;slots:string;actions:string;seeds:string;plants:string|null}>();
  const first=rows.results[0];
  if(!first)denied();
  const plants=JSON.parse(first.plants??"{}") as Record<string,{id:string;seed:string;locked:boolean;ready:number;lifecycle:string}>;

  const windows=rows.results.filter(w=>w.windowId&&w.actions).map(w=>({windowId:w.windowId,actions:JSON.parse(w.actions) as string[]}));
  if(!stationMode&&!windows.length)denied();
  const harvestAllowed=stationMode||windows.some(w=>w.actions.includes("harvest"));
  const placements=Object.entries(plants).map(([slot,p])=>({slot,id:p.id,seed:p.seed,locked:p.locked,ready:p.ready,
    canHarvest:harvestAllowed&&!p.locked&&p.lifecycle==="single"&&now>=p.ready}));
  const team=stationMode||windows.some(w=>w.actions.includes("formation"))?{
    unlocked:(JSON.parse(first.lanes) as number[]).sort((a,b)=>a-b),
    experts:JSON.parse(first.experts) as {id:string;name:string}[],
    formation:first.formation?JSON.parse(first.formation) as {version:number;lanes:{lane:number;expertId:string;level:number}[]}:{version:0,lanes:[]}
  }:null;
  const potAllowed=stationMode||windows.some(w=>w.actions.includes("pot"));
  const potStock=potAllowed?JSON.parse(first.potStock) as {itemId:string;name:string;quantity:number;revision:number}[]:[];
  const pots=potAllowed?JSON.parse(first.pots??"{}") as Record<string,{itemId:string;revision:number}>:{};
  const emptySlots=(JSON.parse(first.slots) as string[]).filter(slot=>!plants[slot]).sort();
  const seeds=stationMode||windows.some(w=>w.actions.includes("plant")||w.actions.includes("replace"))?
    JSON.parse(first.seeds) as {itemId:string;name:string;quantity:number;revision:number}[]:[];
  return {status:200,body:{data:{team,potStock,pots,emptySlots,seeds,selfId,worldInstanceId:world,version:first.version,worldVersion:first.worldVersion,windows,placements}}};
 }
 return dispatchPaGarden(db,ctx,principal,{...request,path:gardenPath,resource:{centerId},body},async(user,scope)=>{
  if(stationMode){await access.authorizeGardenPaActor(user,centerId,proof);}
  else{const duty=await gardenClassResponsibility(db,access,user,proof,{
   centerId,runningClassId:runningClassId!,teachingContextKey:teachingContextKey as string,selfId:id<"pinoria_self">(scope.selfId)
  });
  if(duty!=="TEACHER"&&duty!=="TEACHING_ASSISTANT")denied();}
  return {...scope,actorId:user.userId,role:"PA",surface:"TOS",assigned:true};
 },true);
}
