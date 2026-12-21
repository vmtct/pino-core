// PAP-2945 Sky Garden. Private HO binding only, dormant until host admission.
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {gardenCatalog} from "../../modules/pinoria/application/pinoria-garden-catalog";
import type {BoAccessRequest} from "../bo/bo-transport";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";

function invalid():never{
 throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Garden catalog request",category:"validation",httpStatus:400});
}
export async function dispatchGardenCatalog(db:D1Database,ctx:RequestContext,access:AccessService,
 principal:AccessPrincipal,req:BoAccessRequest,enabled=false){
 const route=/^pinoria\/garden\/(items|roots)(?:\/([a-z0-9-]+)(?:\/(publish|retire))?)?$/.exec(req.path);
 if(!route||!enabled||ctx.environment!=="staging")return null;
 const actor=ctx.actor;
 if(principal.externalProvider!=="local_password"||actor?.actorType!=="user"||actor.support||actor.actorId!==principal.userId)
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Founder HO required",category:"forbidden",httpStatus:403});
 await access.authorizeFounderHo(principal);
 const api=gardenCatalog(db,ctx,async()=>{
  await access.authorizeFounderHo(principal);
  return {surface:"HO",role:"Founder",actorId:principal.userId};
 },route[1]==="roots"?"roots":"items");
 const [, ,itemId,operation]=route;
 const ok=(data:unknown)=>({status:200,body:{data}});
 if(itemId&&!/^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(itemId))invalid();
 if(req.method==="GET"&&!operation){
  if(!itemId)return ok(await api.list());
  const record=await api.detail(itemId);
  if(!record)throw new DomainError({code:ErrorCode.NotFound,message:"Unknown Garden record",category:"not_found",httpStatus:404});
  return ok(record);
 }
 if(!req.body||typeof req.body!=="object"||Array.isArray(req.body))invalid();
 const b=req.body as Record<string,unknown>;
 const keys=(...allowed:string[])=>{if(Object.keys(b).some(k=>!allowed.includes(k)))invalid();};
 if(!itemId&&req.method==="POST"&&"after" in b){
  keys("after");if(typeof b.after!=="string"||b.after.length>120)invalid();
  return ok(await api.list(b.after));
 }
 const requestKey=req.idempotencyKey?.trim(),reason=b.reason;
 if(!requestKey||requestKey.length>160||typeof reason!=="string"||!reason.trim())invalid();
 const base={requestKey,reason};
 const expected=b.expected;
 try{
  if(itemId&&operation&&req.method==="POST"&&(operation==="publish"||operation==="retire")){
   keys("expected","reason");
   if(typeof expected!=="number"||!Number.isSafeInteger(expected)||expected<1)invalid();
   return ok(await api.write({...base,itemId,expected,action:operation}));
  }
  const {name,config,key,kind}=b;
  if(typeof name!=="string"||!name.trim()||name.trim().length>160||!config||typeof config!=="object"||Array.isArray(config))invalid();
  const draft={...base,name,config:config as Record<string,unknown>};
  if(!itemId&&req.method==="POST"){
   keys("reason","name","config","key","kind");
   if(typeof kind!=="string"||typeof key!=="string")invalid();
   return ok(await api.write({...draft,key,kind,action:"create"}));
  }
  if(itemId&&!operation&&req.method==="PATCH"&&typeof expected==="number"&&Number.isSafeInteger(expected)&&expected>0){
   keys("reason","name","config","expected");
   return ok(await api.write({...draft,itemId,expected,action:"update"}));
  }
  invalid();
 }catch(error){
  if(error instanceof DomainError)throw error;
  if(error instanceof Error&&/GARDEN_(ROOT|CATALOG|CROP)|UNIQUE constraint failed/.test(error.message))
   throw new DomainError({code:ErrorCode.Conflict,message:"Check Garden definition and revision",category:"conflict",httpStatus:409});
  throw error;
 }
}
