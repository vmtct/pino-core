// PAP-2951. Dormant private BO environment adapter. Server selects actor and scope.
import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import type {BoAccessRequest} from "./bo-transport";
import {createCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";
import {AuditRepository} from "../../platform/audit/audit-repository";
import {createAuditEvent} from "../../platform/audit/audit-factory";
import {gardenEnvironmentAt,planGardenEvent} from "../../modules/pinoria/application/pinoria-garden-environment";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";

type Row=Parameters<typeof planGardenEvent>[2];
type Admission=(p:AccessPrincipal,center:string,action:"read"|"manage")=>Promise<{surface:"BO";role:"Manager"|"Founder";actorId:string;centerId:string}>;
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Garden event",category:"validation",httpStatus:400});}
function deny():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Garden Center denied",category:"forbidden",httpStatus:403});}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Refresh season, event or catalog revision",category:"conflict",httpStatus:409});}
function id(v:unknown){if(typeof v!=="string")invalid();try{return parseCanonicalId(v);}catch{invalid();}}
function number(v:unknown,min=1){if(typeof v!=="number"||!Number.isSafeInteger(v)||v<min)invalid();return v;}
export async function dispatchGardenEnvironment(db:D1Database,ctx:RequestContext,p:AccessPrincipal,req:BoAccessRequest,
 admit:Admission,options:{enabled:boolean;encounterCap:number},clock=Date.now){
 if(req.path!=="pinoria/garden/environment"||!options.enabled||ctx.environment!=="staging")return null;
 if(ctx.actor?.actorType!=="user"||ctx.actor.support||ctx.actor.actorId!==p.userId||p.externalProvider!=="local_password"||!admit)deny();
 if(!req.resource||Object.keys(req.resource).join(",")!=="centerId"||!["GET","POST"].includes(req.method))invalid();
 const center=id(req.resource.centerId),actor=p.userId;
 const proof=await admit(p,center,req.method==="GET"?"read":"manage");
 if(proof?.actorId!==actor||proof.centerId!==center||proof.surface!=="BO"||!["Manager","Founder"].includes(proof.role))deny();
 const now=number(clock(),0);
 if(!await db.prepare("SELECT id FROM centers WHERE id=? AND status='active'").bind(center).first())deny();
 const records=(await db.prepare(`SELECT e.id,e.version,e.center_id AS center,e.kind,e.season_id AS seasonId,e.root_id AS definition,
 e.revision,e.start_ms AS start,COALESCE(n.start_ms,e.end_ms) AS end FROM pinoria_garden_events e
 LEFT JOIN pinoria_garden_events n ON n.replaces=e.id WHERE e.center_id=? ORDER BY e.version DESC`).bind(center).all<Row & {version:number}>()).results;
 const version=records[0]?.version??0;
 const history=records.filter(r=>String(r.kind)!=="STOP");
 if(req.method==="GET")return {status:200,body:{data:{version,...gardenEnvironmentAt(center,history,now,options.encounterCap)}}};
 const key=req.idempotencyKey?.trim();
 if(!key||key.length>160||!req.body||typeof req.body!=="object"||Array.isArray(req.body))invalid();
 const b=req.body as Record<string,unknown>,kind=b.kind,reason=b.reason;
 if(typeof reason!=="string"||!reason.trim()||reason.length>1000||!["SEASON","WEATHER","ENCOUNTER","STOP"].includes(String(kind))||typeof kind!=="string")invalid();
 const fields=["kind","expected","reason",...(kind==="STOP"?["target"]:["rootId","revision","endMs","startMs",...(kind==="SEASON"?[]:["seasonId"]),...(kind==="WEATHER"?["replaceId"]:[])])];
 if(Object.keys(b).some(k=>!fields.includes(k)))invalid();
 const expected=number(b.expected,0),fingerprint=JSON.stringify(fields.map(k=>b[k]));
 const replay=async()=>{
  const prior=await db.prepare("SELECT id,version,fingerprint FROM pinoria_garden_events WHERE center_id=? AND actor_id=? AND request_key=?").bind(center,actor,key).first<{id:string;version:number;fingerprint:string}>();
  if(!prior)return null;
  if(prior.fingerprint!==fingerprint)conflict();
  return {status:200,body:{data:{id:prior.id,version:prior.version}}};
 };
 const prior=await replay();if(prior)return prior;
 if(expected!==version)conflict();
 const eventId=createCanonicalId<"garden_event">();
 const start=b.startMs===undefined?now:number(b.startMs,0);
 const end=kind==="STOP"?null:number(b.endMs);
 const root=kind==="STOP"?null:id(b.rootId),revision=kind==="STOP"?null:number(b.revision);
 const replaces=kind==="STOP"?id(b.target):b.replaceId===undefined?null:id(b.replaceId);
 let season=String(eventId);
 if(kind==="STOP"){
  const target=history.find(r=>r.id===replaces);
  if(!target||target.kind==="SEASON"||target.start>=now||target.end<=now)conflict();
  season=target.seasonId;
 }else{
  if(kind!=="SEASON")season=id(b.seasonId);
  if(kind!=="SEASON"&&kind!=="WEATHER"&&kind!=="ENCOUNTER")invalid();
  if(!root||!revision||!end||start<now||end<=start)invalid();
  try{planGardenEvent(center,history,{id:eventId,center,kind,definition:root,revision,start,end,seasonId:season},now,replaces??undefined);}
  catch{conflict();}
 }
 const write=db.prepare("INSERT INTO pinoria_garden_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
  .bind(eventId,center,version+1,kind,root,revision,season,start,end,replaces,actor,key,fingerprint,now);
 const audit=new AuditRepository(db).prepareAppend(createAuditEvent(ctx,"GARDEN_EVENT_"+kind,"garden_event",eventId,
  {center,version:version+1,root,revision,season,start,end,replaces,reason},undefined,new Date(now).toISOString()));
 try{await db.batch([write,audit]);}catch(error){
  const raced=await replay();if(raced)return raced;
  if(error instanceof Error&&/GARDEN_EVENT_|UNIQUE constraint failed/.test(error.message))conflict();
  throw error;
 }
 return {status:200,body:{data:{id:eventId,version:version+1}}};
}
