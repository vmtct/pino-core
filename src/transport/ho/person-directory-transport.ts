/** PAP-2175 / PAP-2178: private HO Person read dispatcher; no BO/public routing. */
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {HoPersonDirectoryReadService,personDirectoryQuery} from "../../app/ho-person-directory-read-service";
import {resolvePayrollVerifiedNames} from "../../modules/workforce/application/payroll-verified-name";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "../bo/bo-transport";
export const HO_PERSON_VIEW="identity.person.ho_view";
const ROOT="identity/persons";
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid HO Person read request",category:"validation",httpStatus:400});}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Founder HO Person access denied",category:"forbidden",httpStatus:403});}
function unsupported():never{throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Person operation not allowed",category:"validation",httpStatus:405});}
type PersonAccess=Pick<AccessService,"authorizeFounderHo"|"authorize">;
type Reads=Pick<HoPersonDirectoryReadService,"page"|"detail"|"unlinkedCounts">;
export async function dispatchHoPersonTransport(env:Pick<Env,"DB">,access:PersonAccess,principal:AccessPrincipal,request:BoAccessRequest,injected?:Reads){
 const raw=request.path.replace(/^\/+/, ""),path=raw.split("?")[0]!;
 if(path!==ROOT&&!path.startsWith(ROOT+"/"))return null;
 if(principal.externalProvider!=="local_password")denied();
 await access.authorizeFounderHo(principal);
 await access.authorize(principal,HO_PERSON_VIEW,{});
 if(request.method.toUpperCase()!=="GET")unsupported();
 if(request.body!=null||request.idempotencyKey!==undefined||request.resource!==undefined)invalid();
 const url=new URL(raw,"https://local.invalid/");
 if(url.pathname!=="/"+path||url.hash)invalid();
 const suffix=path===ROOT?null:path.slice(ROOT.length+1);
 if(suffix!==null&&suffix!=="unlinked-counts"&&!isCanonicalId(suffix))invalid();
 const query:Record<string,unknown>={};
 for(const key of url.searchParams.keys()){
  if(suffix!==null||!["q","after","limit"].includes(key)||url.searchParams.getAll(key).length!==1)invalid();
  const value=url.searchParams.get(key)!;
  if(key==="limit"){if(!/^[1-9][0-9]{0,2}$/.test(value))invalid();query[key]=Number(value);}else query[key]=value;
 }
 const service=injected??new HoPersonDirectoryReadService(env.DB,async ids=>(await resolvePayrollVerifiedNames(env.DB,[],ids)).actors);
 const data=suffix==="unlinked-counts"?await service.unlinkedCounts():suffix===null?await service.page(personDirectoryQuery(query)):await service.detail(suffix);
 if(data===null)throw new DomainError({code:ErrorCode.NotFound,message:"Person not found",category:"not_found",httpStatus:404});
 await access.authorizeFounderHo(principal);
 await access.authorize(principal,HO_PERSON_VIEW,{});
 return {status:200,body:{data}};
}
