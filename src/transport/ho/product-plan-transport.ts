import {listOffers,saveOffer} from '../../modules/billing/application/subscription-v2-offers';
import {admitsHoM11Compatibility} from "./m11-production-compatibility";
/** PAP-2364: exact private HO Product Plans admission. Not mounted on BO. */
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {BillingService,type CatalogProductPlanPatch} from "../../modules/billing/application/billing-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";
import {ProductPlanRelatedRead,productPlanRelatedPage} from "../../modules/billing/application/product-plan-related-read";
import type {BoAccessRequest} from "../bo/bo-transport";

const ROOT="ho/billing/product-plans";
type Access=Pick<AccessService,"authorizeSurfaceEntry"|"authorizeFounderHo"|"authorize">;
type Catalog=Pick<BillingService,"listProductPlans"|"getProductPlan"|"updateProductPlanCatalog">;
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Product Plan request",category:"validation",httpStatus:400});}
function missing():never{throw new DomainError({code:ErrorCode.NotFound,message:"Product Plan not found",category:"not_found",httpStatus:404});}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Canonical Founder actor required",category:"forbidden",httpStatus:403});}
function unsupported():never{throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Product Plans supports read and update only",category:"validation",httpStatus:405});}

export function parseCatalogPatch(value:unknown):{expectedVersion:number;patch:CatalogProductPlanPatch}{
  if(!value||typeof value!=="object"||Array.isArray(value))invalid();
  const body=value as Record<string,unknown>,keys=Object.keys(body);
  if(keys.length<2||keys.some(key=>!["expectedVersion","displayName","cadence","termWeeks","listPriceMinor","enabled","badge"].includes(key)))invalid();
  if(typeof body.expectedVersion!=="number"||!Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<1)invalid();
  const patch:CatalogProductPlanPatch={};
  for(const key of keys){
    const field=body[key];
    switch(key){
      case "expectedVersion":break;
      case "displayName":
        if(typeof field!=="string"||!field.trim()||field.trim().length>120||[...field].some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127))invalid();
        patch.displayName=field.trim();break;
      case "cadence":
        if(typeof field!=="number"||!Number.isSafeInteger(field)||field<1||field>6)invalid();
        patch.cadence=field;break;
      case "termWeeks":
        if(field!==12&&field!==24&&field!==48)invalid();
        patch.termWeeks=field;break;
      case "listPriceMinor":
        if(typeof field!=="number"||!Number.isSafeInteger(field)||field<0)invalid();
        patch.listPriceMinor=field;break;
      case "enabled":
        if(typeof field!=="boolean")invalid();
        patch.enabled=field;break;
      case "badge":
        if(field!=="ENTRY"&&field!=="HERO"&&field!=="STANDARD")invalid();
        patch.badge=field;break;
      default:invalid();
    }
  }
  return {expectedVersion:body.expectedVersion,patch};
}

export async function dispatchHoProductPlan(env:Pick<Env,"DB">,context:RequestContext,access:Access,principal:AccessPrincipal,request:BoAccessRequest,passwordSession:boolean,injected?:Catalog){
  const raw=request.path.replace(/^\/+/,""),path=raw.split("?")[0];
  if(path!==ROOT&&!path?.startsWith(ROOT+"/"))return null;
  if(!admitsHoM11Compatibility(context,principal,passwordSession,env))missing();
  const actor=context.actor;
  if(actor?.actorType!=="user"||actor.actorId!==principal.userId||actor.support)denied();
  async function admit(write:boolean){
    await access.authorizeSurfaceEntry(principal,"BO");
    await access.authorizeFounderHo(principal);
    await access.authorize(principal,"billing.view",{});
    if(write)await access.authorize(principal,"billing.manage",{});
  }
  await admit(request.method==="PATCH");
  if(raw.includes("#")||request.resource!==undefined||request.idempotencyKey!==undefined)invalid();
  if(path===ROOT+"/v2"){
    if(context.environment!=="staging"||raw!==path)missing();
    if(request.method==="GET"){
      if(request.body!=null)invalid();
      return {status:200,body:{data:await listOffers(env.DB)}};
    }
    if(request.method!=="PATCH")unsupported();
    await admit(true);
    return {status:200,body:{data:await saveOffer(env.DB,principal.userId,request.body)}};
  }
  const parts=path===ROOT?[]:path.slice(ROOT.length+1).split("/");
  const id=parts[0]??null,relation=parts[1];
  if(parts.length>2||(id!==null&&!isCanonicalId(id))||(relation!==undefined&&relation!=="subscriptions"&&relation!=="history"))invalid();
  if(relation===undefined&&raw!==path)invalid();
  if(relation!==undefined&&(request.method!=="GET"||id===null))unsupported();
  if(relation!==undefined&&id!==null){
    if(request.body!=null)invalid();
    const query=productPlanRelatedPage(new URL(raw,"https://local.invalid/").searchParams);
    const reads=new ProductPlanRelatedRead(env.DB),planId=parseCanonicalId<"product_plan">(id);
    const data=relation==="subscriptions"?await reads.subscriptions(planId,query):await reads.history(planId,query);
    if(data===null)missing();
    await admit(false);
    return {status:200,body:{data}};
  }
  const svc=injected??new BillingService(env.DB);
  if(request.method==="GET"){
    if(request.body!=null)invalid();
    const data=id===null?await svc.listProductPlans():await svc.getProductPlan(parseCanonicalId<"product_plan">(id));
    if(data===null)missing();
    await admit(false);
    return {status:200,body:{data}};
  }
  if(request.method==="PATCH"&&id!==null){
    const {expectedVersion,patch}=parseCatalogPatch(request.body);
    await admit(true);
    return {status:200,body:{data:await svc.updateProductPlanCatalog(context,parseCanonicalId<"product_plan">(id),expectedVersion,patch)}};
  }
  unsupported();
}
