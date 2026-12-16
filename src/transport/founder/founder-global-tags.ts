/** PAP-2840 — private native Founder Control Plane candidate. No public route. */
import type { FounderActorContext, RequestContext } from "../../app/request-context";
import type { FounderRequest, FounderResponse } from "./founder-transport";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { AccessService } from "../../modules/access-control/application/access-service";
import { GlobalTagRegistry } from "../../modules/global-tags/application/global-tag-registry";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../command-replay-evidence";

import { TagAssociationError, TagAssociationKernel, type TagRecordRef } from "../../modules/global-tags/application/tag-association-kernel";
import { syllabusTagResource } from "../../modules/catalog/application/syllabus-tag-authority";
import { centralTagWriterInstalled } from "../../modules/global-tags/application/association-cutover";
import { resolveFounderTagRecord, type ResolvedFounderTagRecord } from "../../app/founder-tag-record-resolver";

export const GLOBAL_TAG_VIEW = "global_tag.definition.view";
export const GLOBAL_TAG_MANAGE = "global_tag.definition.manage";
const activeFounderSql = `SELECT u.staff_member_id FROM access_users u
 JOIN access_role_assignments a ON a.user_id=u.id
 JOIN access_roles r ON r.id=a.role_id
 WHERE u.id=? AND u.status='active' AND a.status='active' AND r.status='active'
 AND r.role_key='founder' AND r.role_type='system'
 AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
 AND julianday(a.effective_from)<=julianday('now')
 AND (a.effective_until IS NULL OR julianday(a.effective_until)>julianday('now'))
 LIMIT 1`;
function fail(message:string,status:400|403|404|405):never {
  throw new DomainError({code:status===403?ErrorCode.AccessPermissionDenied:
    status===404?ErrorCode.NotFound:status===405?ErrorCode.MethodNotAllowed:ErrorCode.InvalidInput,
    message,httpStatus:status,category:status===403?"forbidden":status===404?"not_found":"validation"});
}
function page(params:URLSearchParams,key:string,fallback:number):number {
  const raw=params.get(key);
  if(raw===null)return fallback;
  if(!/^\d{1,5}$/.test(raw))fail("TAG_PAGE_INVALID",400);
  return Number(raw);
}
async function principalFor(db:D1Database,actor:FounderActorContext,context:RequestContext):Promise<AccessPrincipal>{
  if(actor?.actorType!=="founder" || !isCanonicalId(actor.subject) ||
     context.actor?.actorType!=="founder" || context.actor.subject!==actor.subject)
    fail("TAG_FOUNDER_REQUIRED",403);
  const row=await db.prepare(activeFounderSql).bind(actor.subject).first<{staff_member_id:string|null}>();
  if(!row)fail("TAG_FOUNDER_REQUIRED",403);
  return {userId:parseCanonicalId<"access_user">(actor.subject),
    staffMemberId:row.staff_member_id?parseCanonicalId<"staff_member">(row.staff_member_id):null,
    externalProvider:"support",externalSubject:actor.subject,email:actor.email??""};
}
export async function dispatchFounderGlobalTags(env:Pick<Env,"DB"|"APP_ENV">,request:FounderRequest,
 actor:FounderActorContext,context:RequestContext):Promise<FounderResponse|null>{
  const url=new URL(request.path.replace(/^\/+/, ""),"https://internal.invalid/");
  const path=url.pathname.replace(/^\/+|\/+$/g,"");
  const root="global-tags/definitions";
  const associations=path==="global-tags/associations"||path.startsWith("global-tags/associations/");
  if(!associations&&path!==root&&!path.startsWith(root+"/"))return null;
  if((env.APP_ENV!=="development"&&env.APP_ENV!=="staging")||context.environment!==env.APP_ENV)
    fail("TAG_ENVIRONMENT_DENIED",403);
  if(url.origin!=="https://internal.invalid"||url.hash)fail("TAG_PATH_INVALID",400);
  const principal=await principalFor(env.DB,actor,context);
  if(associations)return dispatchAssociations(env,request,context,principal,url,path);
  const access=new AccessService(env.DB);
  const method=request.method.toUpperCase();
  await access.authorize(principal,method==="GET"?GLOBAL_TAG_VIEW:GLOBAL_TAG_MANAGE,{});
  // Revalidate live protected Founder in the very same write batch.
  // Existing Core commit-guard convention: a false predicate aborts the batch.
  const service=new GlobalTagRegistry(env.DB,undefined,ctx=>env.DB.prepare(
    `SELECT CASE WHEN EXISTS(${activeFounderSql}) THEN 1 ELSE abs(-9223372036854775808) END AS tag_commit_guard`
  ).bind(ctx.actorId));
  const reply=(data:unknown,status=200):FounderResponse=>({status,body:{data},requestId:context.requestId});
  const suffix=path===root?null:path.slice(root.length+1);
  const archive=suffix?.endsWith("/archive")??false;
  const id=suffix===null?null:(archive?suffix.slice(0,-8):suffix);
  if(id!==null&&!isCanonicalId(id))fail("TAG_NOT_FOUND",404);
  if(method==="GET"){
    if(archive)fail("TAG_METHOD_NOT_ALLOWED",405);
    if(id!==null){
      if(url.search)fail("TAG_QUERY_NOT_SUPPORTED",400);
      const row=await service.get(parseCanonicalId<"global_tag">(id));
      if(!row)fail("TAG_NOT_FOUND",404);
      await principalFor(env.DB,actor,context);
      return reply(row);
    }
    for(const key of url.searchParams.keys())
      if(!["limit","offset"].includes(key)||url.searchParams.getAll(key).length!==1)fail("TAG_QUERY_NOT_SUPPORTED",400);
    const rows=await service.listActive(page(url.searchParams,"limit",50),page(url.searchParams,"offset",0));
    await principalFor(env.DB,actor,context);
    return reply({items:rows});
  }
  const create=method==="POST"&&id===null;
  const update=method==="PATCH"&&id!==null&&!archive;
  const retire=method==="POST"&&id!==null&&archive;
  if(!create&&!update&&!retire)fail("TAG_METHOD_NOT_ALLOWED",405);
  if(url.search)fail("TAG_QUERY_NOT_SUPPORTED",400);
  const body=request.body;
  if(body===null||typeof body!=="object"||Array.isArray(body))fail("TAG_BODY_INVALID",400);
  const key=request.idempotencyKey?.trim();
  if(!key||key.length>128)fail("TAG_IDEMPOTENCY_KEY_INVALID",400);
  const replay=await commandReplayEvidence({method,path,idempotencyKey:key,body:body as Record<string,unknown>});
  const ctx={actorId:principal.userId,requestId:context.requestId,environment:env.APP_ENV,replay} as const;
  try {
    const result=create?await service.create(ctx,body):retire?
      await service.archive(ctx,parseCanonicalId<"global_tag">(id),body):
      await service.patch(ctx,parseCanonicalId<"global_tag">(id!),body);
    await principalFor(env.DB,actor,context);
    return reply(result,create&&!result.replayed?201:200);
  } catch(error) {
    // If the commit guard failed because admission expired, expose a denial,
    // not an infrastructure error or a stale success. No second mutation.
    await principalFor(env.DB,actor,context);
    throw error;
  }
}

async function dispatchAssociations(
  env:Pick<Env,"DB"|"APP_ENV">,request:FounderRequest,context:RequestContext,
  principal:AccessPrincipal,url:URL,path:string,
):Promise<FounderResponse>{
  const method=request.method.toUpperCase(),root="global-tags/associations";
  if(url.search)fail("TAG_QUERY_NOT_SUPPORTED",400);
  const reading=method==="GET" && path!==root && path.split("/").length===4;
  if(!reading && !(method==="POST"&&path===root))fail("TAG_METHOD_NOT_ALLOWED",405);
  const access = new AccessService(env.DB);
  await access.authorize(principal,"global_tag.association.manage",{});
  async function authorizeNative(target: TagRecordRef, mode: "view" | "manage") {
    if (target.kind === "learning_syllabus" || target.kind === "learning_syllabus_version") {
      const resource = await syllabusTagResource(env.DB,target);
      await access.authorizeSurface(principal,"BO",resource);
      await access.authorize(principal,"catalog.learning.view",resource);
      if (mode === "manage") await access.authorize(principal,"catalog.learning.manage",resource);
      return;
    }
    if (target.kind === "pinoria_item") {
      await access.authorizeFounderHo(principal);
      await access.authorize(principal,"pinoria.item.view",{});
      if (mode === "manage") await access.authorize(principal,"pinoria.item.manage",{});
      return;
    }
    if (target.kind !== "mytime_workshop_event") return;
    await access.authorizeFounderHo(principal);
    await access.authorize(principal,"learning.mytime_workshop.ho_view",{});
    if (mode === "manage") await access.authorize(principal,"learning.mytime_workshop.ho_manage",{});
  }
  if(!await centralTagWriterInstalled(env.DB))
    throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"TAG_CENTRAL_WRITER_NOT_ADMITTED",category:"infrastructure",httpStatus:503});
  const environment=env.APP_ENV;
  if(environment!=="staging"&&environment!=="development")fail("TAG_ENVIRONMENT_DENIED",403);
  const current={actorId:principal.userId,requestId:context.requestId,environment} as const;
  const reply=(data:unknown):FounderResponse=>({status:200,body:{data},requestId:context.requestId});

  function kernel(entries:readonly ResolvedFounderTagRecord[]){
    const key=(ref:TagRecordRef)=>ref.kind+":"+ref.id;
    const byRecord=new Map(entries.map(entry=>[key(entry.target),entry]));
    const kinds=[...new Set(entries.map(entry=>entry.target.kind))];
    return new TagAssociationKernel(env.DB,kinds.map(kind=>({
      kind,
      authorizedRecord:(db,_ctx,target,mode)=>byRecord.get(key(target))!.authorizedRecord(db,mode),
      commitFence:(db,ctx,target)=>byRecord.get(key(target))!.commitFence(db,ctx.replay),
      prepareRecordMutation:()=>{throw new Error("Central Tag writer cannot mutate a business record");},
    })),undefined,"association-set");
  }
  try{
    if(reading){
      const [, , kind,id]=path.split("/");
      const target=resolveFounderTagRecord(context,kind,id);
      await authorizeNative(target.target,"view");
      return reply(await kernel([target]).read(current,target.target));
    }
    const body=request.body;
    if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==1||
       !("items" in body)||!Array.isArray(body.items)||body.items.length<1||body.items.length>8)
      fail("TAG_ASSOCIATION_BULK_SIZE_INVALID",400);
    const key=request.idempotencyKey?.trim();
    if(!key||key.length>128)fail("TAG_IDEMPOTENCY_KEY_INVALID",400);
    const items:unknown[]=body.items;
    const parsed=items.map(raw=>{
      if(!raw||typeof raw!=="object"||Array.isArray(raw))fail("TAG_ASSOCIATION_COMMAND_INVALID",400);
      const {kind,id,...command}=raw as Record<string,unknown>;
      return {authority:resolveFounderTagRecord(context,kind,id),command};
    });
    for (const item of parsed) await authorizeNative(item.authority.target,"manage");
    const replay=await commandReplayEvidence({method,path,idempotencyKey:key,body:{}});
    const writer=kernel(parsed.map(item=>item.authority));
    return reply({items:await writer.executeBulk({...current,replay},
      parsed.map(item=>({target:item.authority.target,command:item.command})))});
  }catch(error){
    if(!(error instanceof TagAssociationError))throw error;
    throw new DomainError({
      code:error.httpStatus===403?ErrorCode.AccessPermissionDenied:error.httpStatus===409?ErrorCode.Conflict:ErrorCode.InvalidInput,
      message:error.code,httpStatus:error.httpStatus,
      category:error.httpStatus===403?"forbidden":error.httpStatus===409?"conflict":"validation",cause:error,
    });
  }
}
