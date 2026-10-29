/**
 * PAP-886: server-authoritative, module-scoped, PUBLIC BO Saved Views.
 * These routes never read/return entity records. Every request is authenticated,
 * module-read-authorized, with separate global manage permission for mutations.
 */
import type { RequestContext } from "../../../app/request-context";
import { AccessService } from "../../../modules/access-control/application/access-service";
import { StaffPasswordService } from "../../../modules/access-control/application/staff-password-service";
import { PublicBoViewsService } from "../../../modules/bo-shared-views/application/public-view-service";
import { publicViewModulePolicy } from "../../../modules/bo-shared-views/domain/public-view-policy";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { boundedObjectBody, exactKeys } from "../bounded-json-body";

const LIMIT = 35000;
type Config = Env & { STAFF_PASSWORD_PEPPER?: string };
function reject(code:(typeof ErrorCode)[keyof typeof ErrorCode],message:string,status:number,category:"unauthorized"|"forbidden"|"validation"|"not_found"):never {
  throw new DomainError({code,message,httpStatus:status,category});
}
function json(data:unknown,status=200):Response {
  return new Response(JSON.stringify({data}),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
}
function requireString(value:unknown):string {
  if(typeof value!=="string" || !value.trim()) reject(ErrorCode.InvalidInput,"Required string missing",400,"validation");
  return value.trim();
}
function modulePath(url:URL) {
  const raw=url.pathname.replace(/^\/v1\/team\/bo\/views\/?/,"");
  const pieces=raw.split("/").filter(Boolean);
  if(!pieces.length || pieces.length>3)reject(ErrorCode.NotFound,"Shared View route not found",404,"not_found");
  return pieces;
}
export async function teamBoSharedViews(request:Request, env:Env, context:RequestContext):Promise<Response|null> {
  void context; // Keep request context part of the common route contract.
  const url=new URL(request.url);
  if(!url.pathname.startsWith("/v1/team/bo/views/") &&
     url.pathname!=="/v1/team/bo/views") return null;
  const host=url.hostname.toLowerCase(),localHost=env.APP_ENV!=="production" &&
    request.headers.get("x-pino-team-surface")?.toUpperCase()==="BO";
  if(host!=="bo.pinohouse.art"&&!localHost)
    reject(ErrorCode.AccessSurfaceDenied,"This route requires the BO surface",403,"forbidden");
  const config=env as Config;
  if(!config.STAFF_PASSWORD_PEPPER)
    throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Staff auth is unavailable",category:"infrastructure",httpStatus:503});
  const token=/^Bearer\s+([^\s]+)$/i.exec(request.headers.get("authorization")?.trim()??"")?.[1];
  if(!token)reject(ErrorCode.AccessStaffPasswordSessionInvalid,"Staff session invalid",401,"unauthorized");
  const principal=await new StaffPasswordService(env.DB,config.STAFF_PASSWORD_PEPPER).resolve(token);
  const access=new AccessService(env.DB);
  // Surface entry + concrete module read grant; never assume BO entry reveals module.
  await access.authorizeSurfaceEntry(principal,"BO");
  const parts=modulePath(url),moduleKey=parts[0]!;
  const policy=publicViewModulePolicy(moduleKey);
  await access.authorize(principal,policy.readPermission,{});
  // PAP-1033 Founder option A: these definitions are organization-wide, not Center/Path owned.
  // Future additions to the module-read registry must not let a scoped permission
  // open one global metadata namespace. Never infer a Center from an empty context.
  if(moduleKey==="subscriptions"){
    const scope=await access.getAuthorizedCenterScope(principal,policy.readPermission);
    if(!scope.global)
      reject(ErrorCode.AccessPermissionDenied,"Subscription Shared Views require GLOBAL read permission",403,"forbidden");
  }
  const views=new PublicBoViewsService(env.DB);
  const isCollection=parts.length===1;
  if(request.method==="GET"&&isCollection) return json(await views.list(moduleKey));
  // Existing BO Staff/Manager have read access; only holder of this separate
  // globally-scoped feature grant can modify the one public view registry.
  await access.authorize(principal,"bo.shared_view.manage",{});
  const actorId=principal.userId;
  if(isCollection&&request.method==="POST"){
    const body=await boundedObjectBody(request,LIMIT);
    exactKeys(body,["name","config"]);
    return json(await views.create(moduleKey,actorId,{name:body.name,config:body.config}),201);
  }
  if(parts.length===2 && parts[1]==="reorder"&&request.method==="PUT"){
    const body=await boundedObjectBody(request,LIMIT);
    exactKeys(body,["positions"]);
    return json(await views.reorder(moduleKey,actorId,body.positions));
  }
  const id=parts[1];
  if(parts.length===2&&id){
    if(request.method==="PATCH"){
      const body=await boundedObjectBody(request,LIMIT);
      exactKeys(body,["config","expectedVersion"]);
      return json(await views.update(moduleKey,id,actorId,{config:body.config,expectedVersion:body.expectedVersion}));
    }
    if(request.method==="DELETE"){
      const body=await boundedObjectBody(request,LIMIT);
      exactKeys(body,["expectedVersion"]);
      await views.remove(moduleKey,id,actorId,body.expectedVersion);
      return json({id,deleted:true});
    }
  }
  if(parts.length===3 && parts[2]==="rename"&&request.method==="PATCH"){
    const body=await boundedObjectBody(request,LIMIT);
    exactKeys(body,["name","expectedVersion"]);
    return json(await views.rename(moduleKey,requireString(parts[1]),actorId,
      {name:body.name,expectedVersion:body.expectedVersion}));
  }
  reject(ErrorCode.NotFound,"Shared View operation not found",404,"not_found");
}
