/** PAP-1668 / Epic PAP-1665 PLT-ATTR — private Founder-only definition routes. */
import type { FounderRequest, FounderResponse } from "./founder-transport";
import type { FounderActorContext, RequestContext } from "../../app/request-context";
import { AttributeDefinitionService } from "../../modules/custom-attributes/application/attribute-definition-service";
import { commandReplayEvidence } from "../command-replay-evidence";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { isCanonicalId } from "../../platform/ids/canonical-id";

function reject(code:string,status:400|403|404|405):never {
  throw new DomainError({code:status===403?ErrorCode.AccessPermissionDenied:
    status===404?ErrorCode.NotFound:status===405?ErrorCode.MethodNotAllowed:ErrorCode.InvalidInput,
    message:code,category:status===403?"forbidden":status===404?"not_found":"validation",httpStatus:status});
}
function page(q:URLSearchParams,key:"limit"|"offset",fallback:number):number {
  const raw=q.get(key);
  if(raw===null)return fallback;
  if(!/^\d{1,5}$/.test(raw))reject("ATTRIBUTE_PAGE_INVALID",400);
  return Number(raw);
}
export async function dispatchFounderAttributeDefinitions(
  env:Env, request:FounderRequest, actor:FounderActorContext, context:RequestContext
):Promise<FounderResponse|null> {
  const url=new URL(request.path.replace(/^\/+/, ""),"https://internal.invalid/");
  const path=url.pathname.replace(/^\/+|\/+$/g,"");
  if(path!=="custom-attributes/definitions"&&!path.startsWith("custom-attributes/definitions/"))return null;
  if(actor.actorType!=="founder"||!isCanonicalId(actor.subject)||
    context.actor?.actorType!=="founder"||context.actor.subject!==actor.subject)
    reject("ATTRIBUTE_FOUNDER_REQUIRED",403);
  // Reverify the live active GLOBAL system Founder, even for direct transport calls.
  const now=new Date().toISOString();
  const live=await env.DB.prepare(`SELECT 1 AS ok FROM access_users u
    JOIN access_role_assignments a ON a.user_id=u.id
    JOIN access_roles r ON r.id=a.role_id
    WHERE u.id=? AND u.status='active' AND a.status='active'
      AND r.status='active' AND r.role_key='founder' AND r.role_type='system'
      AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
      AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?)
    LIMIT 1`).bind(actor.subject,now,now).first<{ok:number}>();
  if(!live)reject("ATTRIBUTE_FOUNDER_REQUIRED",403);
  const service=new AttributeDefinitionService(env.DB);
  const method=request.method.toUpperCase();
  if(path==="custom-attributes/definitions") {
    if(method==="GET") {
      if([...url.searchParams.keys()].some(k=>k!=="limit"&&k!=="offset"))
        reject("ATTRIBUTE_FILTER_NOT_SUPPORTED",400);
      return {status:200,body:{data:await service.list(page(url.searchParams,"limit",50),
        page(url.searchParams,"offset",0))},requestId:context.requestId};
    }
    if(method==="POST") {
      if(url.search)reject("ATTRIBUTE_CREATE_QUERY_FORBIDDEN",400);
      if(!request.body||typeof request.body!=="object"||Array.isArray(request.body))
        reject("ATTRIBUTE_BODY_INVALID",400);
      const key=request.idempotencyKey?.trim();
      const proof=await commandReplayEvidence({method,path,
        idempotencyKey:key?actor.subject+":"+key:undefined,
        body:request.body as Record<string,unknown>});
      const result=await service.create(request.body,actor.subject,proof);
      return {status:result.replayed?200:201,
        body:{data:{...result.definition,replayed:result.replayed}},requestId:context.requestId};
    }
    reject("ATTRIBUTE_METHOD_NOT_ALLOWED",405);
  }
  const id=path.slice("custom-attributes/definitions/".length);
  if(!isCanonicalId(id))reject("ATTRIBUTE_DEFINITION_NOT_FOUND",404);
  if(method!=="GET")reject("ATTRIBUTE_METHOD_NOT_ALLOWED",405);
  if(url.search)reject("ATTRIBUTE_FILTER_NOT_SUPPORTED",400);
  return {status:200,body:{data:await service.get(id)},requestId:context.requestId};
}
