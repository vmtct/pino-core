import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {OpenStudioWalkinPassService,type WalkinPath} from "../../modules/open-studio/application/open-studio-walkin-pass-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "./bo-transport";

const fail=(message:string):never=>{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400})};
const required=(v:unknown,max=120):string=>typeof v==="string"&&v.trim()&&v.trim().length<=max?v.trim():fail("Missing or invalid field");
const id=(v:unknown):string=>{try{return parseCanonicalId(required(v,36))}catch{return fail("Canonical ID required")}};
const object=(v:unknown):Record<string,unknown>=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:fail("JSON object required");
const keys=(v:Record<string,unknown>,allowed:string[])=>{if(Object.keys(v).some(k=>!allowed.includes(k)))fail("Unexpected field")};
const pathCode=(v:unknown):WalkinPath=>v==="AC"||v==="LPP"||v==="LPA"||v==="PH"?v:fail("Choose Path");
export async function dispatchBoOpenStudioWalkin(env:Env,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<{status:number;body:{data:unknown}}|null>{
 const [route,q]=request.path.replace(/^\/+|\/+$/g,"").split("?",2);
 if(!route?.startsWith("open-studio/walkin/"))return null;
 await access.authorizeSurfaceEntry(principal,"BO");
 const op=route.slice("open-studio/walkin/".length),method=request.method.toUpperCase();
 const service=new OpenStudioWalkinPassService(env.DB),perm="open_studio.walkin_pass.manage";
 if(op==="inventory"&&method==="GET"){
  const query=new URLSearchParams(q??"");
  if([...query.keys()].some(k=>!["centerId","limit"].includes(k)||query.getAll(k).length!==1))fail("Invalid inventory query");
  const centerId=query.has("centerId")?id(query.get("centerId")):null;
  await access.authorize(principal,perm,centerId?{centerId:parseCanonicalId<"center">(centerId)}:{});
  const limit=query.has("limit")?Number(query.get("limit")):100;
  return{status:200,body:{data:await service.inventory({centerId,limit})}};
 }
 if(op==="history"&&method==="GET"){
  const query=new URLSearchParams(q??"");
  if([...query.keys()].some(k=>!["passId","centerId"].includes(k)||query.getAll(k).length!==1))fail("Invalid Pass history query");
  const passId=id(query.get("passId")),centerId=id(query.get("centerId"));
  await access.authorize(principal,perm,{centerId:parseCanonicalId<"center">(centerId)});
  return{status:200,body:{data:await service.history({passId,centerId})}};
 }
 if(method!=="POST")return fail("Invalid walk-in method");
 const body=object(request.body);
 if(op==="batches"){
  keys(body,["name","quantity"]);await access.authorize(principal,perm,{});
  return{status:201,body:{data:await service.createBatch({name:required(body.name,90),quantity:Number(body.quantity),actorId:principal.userId})}};
 }
 if(op==="parent-contact-lookup"){
  if(env.APP_ENV==="production")fail("Contact recognition is not released for Production");
  keys(body,["centerId","identifierType","contactValue"]);
  const centerId=id(body.centerId);
  await access.authorize(principal,perm,{centerId:parseCanonicalId<"center">(centerId)});
  const identifierType=body.identifierType==="PHONE"||body.identifierType==="EMAIL"?body.identifierType:fail("Invalid contact type");
  return{status:200,body:{data:await service.identifyParentByVerifiedContact({
   centerId,actorId:principal.userId,identifierType,
   contactValue:required(body.contactValue,320),environment:env.APP_ENV
  })}};
 }
 if(op==="assign"){
  keys(body,["parentId","centerId","path"]);
  const centerId=id(body.centerId);
  await access.authorize(principal,perm,{centerId:parseCanonicalId<"center">(centerId)});
  return{status:200,body:{data:await service.assign({parentId:id(body.parentId),centerId,path:pathCode(body.path),actorId:principal.userId})}};
 }
 if(op==="parent-center-proofs"&&method==="POST"){
  keys(body,["parentId","centerId","contactIdentifierId","requestId","confirmedContact"]);
  const centerId=id(body.centerId);
  await access.authorize(principal,perm,{centerId:parseCanonicalId<"center">(centerId)});
  if(body.confirmedContact!==true)fail("Verified holder contact confirmation required");
  await service.requireVerifiedContactLookup({
   centerId,actorId:principal.userId,requestId:id(body.requestId),
   parentId:id(body.parentId),contactIdentifierId:id(body.contactIdentifierId)
  });
  return{status:201,body:{data:await service.verifyParentCenter({
   parentId:id(body.parentId),centerId,contactIdentifierId:id(body.contactIdentifierId),
   actorId:principal.userId,requestId:id(body.requestId),confirmedContact:true
  })}};
 }
 if(op==="parent-center-proofs/revoke"&&method==="POST"){
  keys(body,["proofId","centerId"]);
  const centerId=id(body.centerId);
  await access.authorize(principal,perm,{centerId:parseCanonicalId<"center">(centerId)});
  return{status:200,body:{data:await service.revokeParentCenter({
   proofId:id(body.proofId),centerId,actorId:principal.userId
  })}};
 } if(op==="revoke"){
  keys(body,["passId","centerId"]);
  const passId=id(body.passId);
  // Center-scoped corrections require explicit Center and cannot fall back to GLOBAL.
  // The service additionally binds the same Center to the conditional D1 update.
  const centerId=body.centerId===undefined?null:id(body.centerId);
  await access.authorize(principal,perm,centerId?{centerId:parseCanonicalId<"center">(centerId)}:{});
  return{status:200,body:{data:await service.revoke({passId,actorId:principal.userId,centerId})}};
 }
 return fail("Unknown walk-in command");
}
