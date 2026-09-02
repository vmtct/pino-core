import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { WebCmsService } from "../../modules/web-cms/application/web-cms-service";
import {
  manifestEntries, semanticIdentity, valueForKind, webCmsRevisionId, webCmsSite, webCmsSlotId,
} from "../../modules/web-cms/domain/editorial-content";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { commandReplayEvidence } from "../command-replay-evidence";
import type { BoAccessRequest } from "./bo-transport";

interface Result { status:number;body:{data:unknown} }
type Permission="content.web.view"|"content.web.edit"|"content.web.publish"|"content.web.rollback"|"content.web.media.manage";

export async function dispatchWebCmsTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<Result|null>{
  const parsed=parsePath(request.path);if(!parsed.path.startsWith("web-cms/"))return null;
  const method=request.method.toUpperCase(),service=new WebCmsService(env.DB),body=objectBody(request.body);
  if(parsed.path==="web-cms/slots"&&method==="GET"){
    await authorize(access,principal,"content.web.view");
    const siteValue=parsed.query.get("site"),pageValue=parsed.query.get("page"),includeRetired=parsed.query.get("includeRetired")==="true";
    return ok(await service.registry({...(siteValue?{site:webCmsSite(siteValue)}:{}),...(pageValue?{page:semanticIdentity(pageValue,"page")}:{ }),includeRetired}));
  }
  if(parsed.path==="web-cms/manifests/sync"&&method==="POST"){
    exactKeys(body,["site","expectedRevision","slots"]);await authorize(access,principal,"content.web.edit");
    const slots=manifestEntries(body.slots);if(slots.some(slot=>slot.kind==="IMAGE"))await authorize(access,principal,"content.web.media.manage");
    const replay=await commandReplayEvidence({method,path:parsed.path,idempotencyKey:request.idempotencyKey,body});
    return ok(await service.syncManifest(context,principal.userId,{...replay,site:webCmsSite(body.site),expectedRevision:revision(body.expectedRevision,true),slots}));
  }
  const detail=/^web-cms\/slots\/([0-9a-f-]{36})$/.exec(parsed.path);
  if(detail&&method==="GET"){await authorize(access,principal,"content.web.view");return ok(await service.detail(webCmsSlotId(detail[1])));}
  const history=/^web-cms\/slots\/([0-9a-f-]{36})\/history$/.exec(parsed.path);
  if(history&&method==="GET"){await authorize(access,principal,"content.web.view");return ok(await service.history(webCmsSlotId(history[1])));}
  const command=/^web-cms\/slots\/([0-9a-f-]{36})\/(draft|publish|rollback)$/.exec(parsed.path);
  if(command){const slotId=webCmsSlotId(command[1]);
    if(command[2]==="draft"&&(method==="PUT"||method==="POST")){
      exactKeys(body,["expectedRevision","value"]);await authorize(access,principal,"content.web.edit");const detailValue=await service.detail(slotId);const value=valueForKind(detailValue.kind,body.value);if(value.type==="IMAGE")await authorize(access,principal,"content.web.media.manage");
      const replay=await commandReplayEvidence({method,path:parsed.path,idempotencyKey:request.idempotencyKey,body});return ok(await service.saveDraft(context,principal.userId,slotId,{...replay,expectedRevision:revision(body.expectedRevision),value}));
    }
    if(command[2]==="publish"&&method==="POST"){
      exactKeys(body,["expectedRevision"]);await authorize(access,principal,"content.web.publish");const detailValue=await service.detail(slotId);if(detailValue.kind==="IMAGE")await authorize(access,principal,"content.web.media.manage");const replay=await commandReplayEvidence({method,path:parsed.path,idempotencyKey:request.idempotencyKey,body});return ok(await service.publishSlot(context,principal.userId,slotId,{...replay,expectedRevision:revision(body.expectedRevision)}));
    }
    if(command[2]==="rollback"&&method==="POST"){
      exactKeys(body,["expectedRevision","targetRevisionId"]);await authorize(access,principal,"content.web.rollback");const detailValue=await service.detail(slotId);if(detailValue.kind==="IMAGE")await authorize(access,principal,"content.web.media.manage");const replay=await commandReplayEvidence({method,path:parsed.path,idempotencyKey:request.idempotencyKey,body});return ok(await service.rollbackSlot(context,principal.userId,slotId,{...replay,expectedRevision:revision(body.expectedRevision),targetRevisionId:webCmsRevisionId(body.targetRevisionId)}));
    }
  }
  return null;
}

async function authorize(access:AccessService,principal:AccessPrincipal,permission:Permission){await access.authorizeSurface(principal,"BO",{});await access.authorize(principal,permission,{});}
function parsePath(value:string){const normalized=value.replace(/^\/+/,""),index=normalized.indexOf("?");return index<0?{path:normalized.replace(/\/+$/,""),query:new URLSearchParams()}:{path:normalized.slice(0,index).replace(/\/+$/,""),query:new URLSearchParams(normalized.slice(index+1))};}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function exactKeys(value:Record<string,unknown>,allowed:readonly string[]){if(Object.keys(value).some(key=>!allowed.includes(key)))invalid("Web CMS request contains unsupported fields");}
function revision(value:unknown,allowZero=false){if(!Number.isSafeInteger(value)||Number(value)<(allowZero?0:1))invalid("Expected revision is invalid");return Number(value);}
function ok(data:unknown):Result{return{status:200,body:{data}};}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.WebCmsInvalidValue,message,category:"validation",httpStatus:400});}
