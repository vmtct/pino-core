import {admitsHoM11Compatibility} from "./m11-production-compatibility";
/** PAP-2370: exact private HO Learning Space read admission. No public/BO alias. */
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {HoLearningSpaceDirectoryReadService,learningSpaceDirectoryQuery,learningSpaceRelatedQuery} from "../../app/ho-learning-space-directory-read-service";
import {resolvePayrollVerifiedNames} from "../../modules/workforce/application/payroll-verified-name";
import {isCanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import type {BoAccessRequest} from "../bo/bo-transport";
const ROOT="ho/learning-spaces";
const PERMISSION="delivery.schedule.manage";
type Access=Pick<AccessService,"authorizeSurfaceEntry"|"authorizeFounderHo"|"authorize">;
type Reads=Pick<HoLearningSpaceDirectoryReadService,"page"|"detail"|"classes"|"history">;
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid HO Learning Space request",category:"validation",httpStatus:400});}
function missing():never{throw new DomainError({code:ErrorCode.NotFound,message:"Learning Space not found",category:"not_found",httpStatus:404});}
async function admit(access:Access,principal:AccessPrincipal){
 await access.authorizeSurfaceEntry(principal,"BO");
 await access.authorizeFounderHo(principal);
 await access.authorize(principal,PERMISSION,{});
}
export async function dispatchHoLearningSpaceRead(env:Pick<Env,"DB">,context:RequestContext,access:Access,principal:AccessPrincipal,request:BoAccessRequest,passwordSession:boolean,injected?:Reads){
 const raw=request.path.replace(/^\/+/, ""),path=raw.split("?")[0];
 if(path!==ROOT&&!path?.startsWith(ROOT+"/"))return null;
 if(!admitsHoM11Compatibility(context,principal,passwordSession,env))missing();
 await admit(access,principal);
 if(request.method!=="GET")throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Learning Space read requires GET",category:"validation",httpStatus:405});
 if(request.resource!==undefined||request.body!=null||request.idempotencyKey!==undefined)invalid();
 const url=new URL(raw,"https://local.invalid/");
 if(url.pathname!=="/"+path||url.hash)invalid();
 const parts=path===ROOT?[]:path.slice(ROOT.length+1).split("/");
 const id=parts[0],relation=parts[1];
 if(parts.length>2||(id!==undefined&&!isCanonicalId(id))||(relation!==undefined&&relation!=="classes"&&relation!=="history"))invalid();
 const allowed=id===undefined?["q","centerId","status","after","limit"]:relation?["after","limit"]:[];
 const query:Record<string,unknown>={};
 for(const key of url.searchParams.keys()){
  if(!allowed.includes(key)||url.searchParams.getAll(key).length!==1)invalid();
  const value=url.searchParams.get(key);
  if(value===null)invalid();
  if(key==="limit"){if(!/^[1-9][0-9]{0,2}$/.test(value))invalid();query[key]=Number(value);}else query[key]=value;
 }
 const svc=injected??new HoLearningSpaceDirectoryReadService(env.DB,async ids=>(await resolvePayrollVerifiedNames(env.DB,[],ids)).actors);
 const data=id===undefined?await svc.page(learningSpaceDirectoryQuery(query)):relation==="classes"?await svc.classes(id,learningSpaceRelatedQuery(query)):relation==="history"?await svc.history(id,learningSpaceRelatedQuery(query)):await svc.detail(id);
 if(data===null)missing();
 await admit(access,principal);
 return {status:200,body:{data}};
}
