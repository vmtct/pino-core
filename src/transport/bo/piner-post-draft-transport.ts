/** PAP-2133 / PNR-APP-HUB: private BO draft dispatcher, registered only in BO. */
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {resolvePayrollVerifiedNames} from "../../modules/workforce/application/payroll-verified-name";
import {PostDraftService} from "../../modules/piner-post/application/post-draft-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "./bo-transport";
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function unsupported():never{throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Post draft operation not allowed",category:"validation",httpStatus:405});}
function uid(value:unknown){if(typeof value!=="string"||!isCanonicalId(value))invalid("Canonical identifier required");return value;}
function body(value:unknown,allowed:readonly string[]){if(!value||typeof value!=="object"||Array.isArray(value))invalid("Expected object");const input=value as Record<string,unknown>;if(Object.keys(input).some(k=>!allowed.includes(k)))invalid("Unexpected Post draft field");return input;}
export async function dispatchBoPostDraft(env:Env,ctx:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest,injected?:PostDraftService){
 const raw=request.path.replace(/^\/+/,""),base="learning/piner-posts",rawPath=raw.split("?")[0]!;
 if(rawPath!==base&&!rawPath.startsWith(base+"/"))return null;
 const match=/^learning\/piner-posts\/([0-9a-f-]{36})$/.exec(rawPath);
 if(rawPath!==base&&!match)unsupported();
 const url=new URL(raw,"https://local.invalid/");
 if(url.pathname!=="/"+rawPath||url.hash)invalid("Invalid Post draft route");
 const method=request.method.toUpperCase(), allowedQuery=method==="GET"&&!match?["centerId","limit","beforeId"]:["centerId"];
 for(const name of url.searchParams.keys())if(!allowedQuery.includes(name)||url.searchParams.getAll(name).length!==1)invalid("Unexpected query field");
 const centerId=uid(url.searchParams.get("centerId"));
 if(request.resource&&(request.resource.centerId!==centerId||request.resource.pathId!==undefined||request.resource.runningClassId!==undefined))invalid("Resource scope mismatch");
 const service=injected??new PostDraftService(env.DB,access,undefined,async ids=>(await resolvePayrollVerifiedNames(env.DB,[],ids)).actors);
 if(method==="GET"){
  if(request.body!==undefined&&request.body!==null)invalid("GET body is not supported");
  if(match)return {status:200,body:{data:await service.detail(ctx,principal,centerId,uid(match[1]))}};
  const opts:{limit?:number;beforeId?:string}={};
  const limit=url.searchParams.get("limit"),before=url.searchParams.get("beforeId");
  if(limit!==null){if(!/^[1-9][0-9]{0,2}$/.test(limit))invalid("Invalid list limit");opts.limit=Number(limit);}
  if(before!==null)opts.beforeId=uid(before);
  return {status:200,body:{data:await service.list(ctx,principal,centerId,opts)}};
 }
 if(method==="POST"&&!match){
  const input=body(request.body,["studentId","caption"]);
  if(typeof request.idempotencyKey!=="string")invalid("Idempotency key required");
  const result=await service.create(ctx,principal,{centerId,studentId:uid(input.studentId),caption:input.caption,idempotencyKey:request.idempotencyKey});
  return {status:result.replayed?200:201,body:{data:result}};
 }
 if(method==="PATCH"&&match){
  const input=body(request.body,["caption","expectedVersion"]);
  if(typeof request.idempotencyKey!=="string"||typeof input.expectedVersion!=="number"||typeof input.caption!=="string")invalid("Caption, version and idempotency key required");
  return {status:200,body:{data:await service.edit(ctx,principal,{centerId,postId:uid(match[1]),caption:input.caption,expectedVersion:input.expectedVersion,idempotencyKey:request.idempotencyKey})}};
 }
 unsupported();
}
