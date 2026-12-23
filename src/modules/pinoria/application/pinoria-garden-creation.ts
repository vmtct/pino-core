// PAP-2952 Sky Garden. Trusted host verifies consent for this exact preview and assignment.
import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {createCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {prepareAvatarWorldScopeGuard,resolveAvatarWorldLearner,type AvatarWorldSubject} from "./world-avatar-learner-eligibility";
type Order={world:CanonicalId<"pinoria_world_instance">;worldVersion:number;expected:number;windowId:string;recipe:string;revision:number;key:string};
type Proof={surface:"TOS"|"BO";role:"PA"|"Manager"|"Founder";actorId:string;centerId:string;selfId:string;consentRef:string;assigned:boolean};
export async function confirmGardenCreation(db:D1Database,ctx:RequestContext,s:AvatarWorldSubject,c:Order,
 verify:(subject:AvatarWorldSubject,order:Order)=>Promise<Proof>,clock=Date.now){
 const actor=ctx.actor;
 if(actor?.actorType!=="user"||actor.support||!c.key.trim()||c.key.length>160||
   ![c.expected,c.worldVersion,c.revision].every(n=>Number.isSafeInteger(n)&&n>0))throw Error("GARDEN_ORDER_INVALID");
 const proof=await verify(s,c);
 if(!proof?.consentRef?.trim()||proof.selfId!==s.selfId||proof.actorId!==actor.actorId||proof.centerId!==s.centerId||
  !(proof.surface==="BO"&&["Founder","Manager"].includes(proof.role)||proof.surface==="TOS"&&proof.role==="PA"&&proof.assigned===true))throw Error("GARDEN_ORDER_DENIED");
 const current=await resolveAvatarWorldLearner(db,s.selfId,s.centerId);
 if(current.personId!==s.personId||current.studentProfileId!==s.studentProfileId||current.selfVersion!==s.selfVersion||current.affiliationVersion!==s.affiliationVersion)throw Error("GARDEN_ORDER_DENIED");
 const fingerprint=JSON.stringify([s.centerId,actor.actorId,c.world,c.worldVersion,c.expected,c.windowId,c.recipe,c.revision,proof.consentRef]);
 async function replay(){
  const row=await db.prepare("SELECT id,fingerprint FROM pinoria_garden_creations WHERE self_id=? AND request_key=?").bind(s.selfId,c.key).first<{id:string;fingerprint:string}>();
  if(!row)return null;
  if(row.fingerprint!==fingerprint)throw Error("GARDEN_ORDER_CONFLICT");
  return {id:row.id,version:c.expected+1};
 }
 const prior=await replay();if(prior)return prior;
 const id=createCanonicalId<"garden_creation">(),now=clock();
 const [guard,clear]=prepareAvatarWorldScopeGuard(db,s,{kind:"configure",instanceId:c.world,expectedVersion:c.worldVersion},createCanonicalId<"pinoria_world_write_token">());
 const write=db.prepare("INSERT INTO pinoria_garden_creations VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
 .bind(id,c.world,s.selfId,s.centerId,actor.actorId,c.windowId,c.recipe,c.revision,c.expected,now,c.key,fingerprint,proof.consentRef);
 const audit=new AuditRepository(db).prepareAppend(createAuditEvent(ctx,"GARDEN_CREATION","garden_creation",id,
 {centerId:s.centerId,world:c.world,recipe:c.recipe,revision:c.revision,surface:proof.surface},undefined,new Date(now).toISOString()));
 try{await db.batch([guard,write,audit,clear]);}catch(error){const raced=await replay();if(raced)return raced;throw error;}
 return {id,version:c.expected+1};
}
