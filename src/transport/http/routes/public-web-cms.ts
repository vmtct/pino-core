import type { RequestContext } from "../../../app/request-context";
import { WebCmsService } from "../../../modules/web-cms/application/web-cms-service";
import { webCmsLocale, webCmsSite } from "../../../modules/web-cms/domain/editorial-content";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

export async function publicWebCms(request:Request,env:Env,context:RequestContext):Promise<Response|null>{
  void context;
  const url=new URL(request.url),match=/^\/v1\/web-cms\/bundles\/([A-Z]+)$/.exec(url.pathname);if(!match)return null;
  if(request.method!=="GET")throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Method is not allowed for the public Web CMS route",category:"validation",httpStatus:405});
  const locale=webCmsLocale(url.searchParams.get("locale"));
  const bundle=await new WebCmsService(env.DB).publicBundle(webCmsSite(match[1]),locale);
  return Response.json({data:bundle},{headers:{"cache-control":"public, max-age=60, stale-while-revalidate=300"}});
}
