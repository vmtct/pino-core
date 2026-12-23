// PAP-2952 Sky Garden workshop and PAP-2953 Discovery Journal. Private BO adapter.
import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {resolveAvatarWorldLearner,type AvatarWorldSubject} from "../../modules/pinoria/application/world-avatar-learner-eligibility";
import {parseCanonicalId} from "../../platform/ids/canonical-id";
import {confirmGardenCreation} from "../../modules/pinoria/application/pinoria-garden-creation";
import {readGardenJournal} from "../../modules/pinoria/application/pinoria-garden-journal";
import {projectScene} from "../../modules/pinoria/application/pinoria-garden-showcase";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
type Order=Parameters<typeof confirmGardenCreation>[3];
type Scene=Parameters<typeof projectScene>[0];
type Action="journal"|"create"|"snapshot"|"legacy";
type Host={
 authorize:(principal:AccessPrincipal,center:string,self:string,action:Action)=>Promise<{surface:"BO";role:"Manager"|"Founder";centerId:string;selfId:string;actorId:string}>;
 confirm:(s:AvatarWorldSubject,c:Order)=>Promise<string>;
 scene:(s:AvatarWorldSubject,season:string)=>Promise<Scene>;
};
function deny():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Garden workshop unavailable",category:"forbidden",httpStatus:403});}
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Garden request",category:"validation",httpStatus:400});}
function str(v:unknown){if(typeof v!=="string"||!v.trim()||v.length>160)invalid();return v;}
function num(v:unknown){if(typeof v!=="number"||!Number.isSafeInteger(v)||v<1)invalid();return v;}
export async function dispatchGardenWorkshop(db:D1Database,ctx:RequestContext,p:AccessPrincipal,
 req:{method:string;path:string;resource?:unknown;body?:unknown},host:Host,enabled=false,clock=Date.now){
 const m=/^pinoria\/garden\/learners\/([^/]+)\/(journal|create|snapshot|legacy)$/.exec(req.path);
 if(!enabled||ctx.environment!=="staging"||!m)return null;
 if(!host||p.externalProvider!=="local_password"||ctx.actor?.actorType!=="user"||ctx.actor.support||ctx.actor.actorId!==p.userId)deny();
 const action=m[2] as Action;
 const read=action==="journal"||action==="legacy";
 if(req.method!==(read?"GET":"POST")||read&&req.body!=null)invalid();
 const r=req.resource as Record<string,unknown>;
 const b=(read?{}:req.body??{}) as Record<string,unknown>;
 if(!r||!b||typeof b!=="object"||Array.isArray(b))invalid();
 const fields=action==="journal"?["centerId","seasonId","after"]:action==="create"?["centerId"]:["centerId","seasonId"];
 if(Object.keys(r).some(k=>!fields.includes(k)))invalid();
 const keys=action==="create"?["world","worldVersion","expected","windowId","recipe","revision","key"]:[];
 if(Object.keys(b).some(k=>!keys.includes(k)))invalid();
 const center=parseCanonicalId<"center">(str(r.centerId)), self=parseCanonicalId<"pinoria_self">(str(m[1]));
 const proof=await host.authorize(p,center,self,action);
 if(proof?.surface!=="BO"||proof.centerId!==center||proof.selfId!==self||proof.actorId!==p.userId||!["Founder","Manager"].includes(proof.role))deny();
 const s=await resolveAvatarWorldLearner(db,self,center);
 const ok=(data:unknown)=>({status:200,body:{data}});
 if(action==="journal")return ok(await readGardenJournal(db,ctx,s,()=>Promise.resolve(proof),r.seasonId===undefined?null:str(r.seasonId),r.after===undefined?"":str(r.after)));
 if(action==="create"){
  const c:Order={world:parseCanonicalId<"pinoria_world_instance">(str(b.world)),worldVersion:num(b.worldVersion),expected:num(b.expected),windowId:str(b.windowId),recipe:str(b.recipe),revision:num(b.revision),key:str(b.key)};
  return ok(await confirmGardenCreation(db,ctx,s,c,async()=>({...proof,assigned:false,consentRef:await host.confirm(s,c)}),clock));
 }
 const season=str(r.seasonId);
 const readLegacy=async()=>{
  const row=await db.prepare("SELECT captured_ms,scene FROM pinoria_garden_legacy WHERE center_id=? AND self_id=? AND season_id=?")
   .bind(center,self,season).first<{captured_ms:number;scene:string}>();
  return row?{seasonId:season,capturedAt:row.captured_ms,scene:projectScene(JSON.parse(row.scene) as Scene)}:null;
 };
 const existing=await readLegacy();
 if(action==="legacy"||existing)return ok(existing);
 const scene=projectScene(await host.scene(s,season));
 await db.batch([db.prepare(`INSERT INTO pinoria_garden_legacy(center_id,self_id,season_id,captured_ms,actor_id,scene)
  VALUES(?,?,?,?,?,?) ON CONFLICT(center_id,self_id,season_id) DO NOTHING`)
  .bind(center,self,season,clock(),p.userId,JSON.stringify(scene))]);
 return ok(await readLegacy());
}
