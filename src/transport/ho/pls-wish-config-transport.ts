// PAP-2104 / PAP-2030 — private HO PLS Wish configuration, separate from legacy Wish.
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {CanonicalPublishedItemRarity} from "../../modules/pinoria/application/pinoria-item-rarity";
import {PlsWishHoConfigurationAdmission} from "../../modules/wish/application/pls-wish-ho-configuration-admission";
import {PlsWishConfigurationReadRepository} from "../../modules/wish/application/pls-wish-configuration-read-repository";
import {PlsWishPolicyConfigurationRepository} from "../../modules/wish/application/pls-wish-policy-configuration-repository";
import {PlsWishBannerConfigurationRepository} from "../../modules/wish/application/pls-wish-banner-configuration-repository";
import {decodeHoWishCommand} from "../founder/ho-wish-command";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import type {BoAccessRequest} from "../bo/bo-transport";
const prefix="pinoria/pls-wish/config/";
export async function dispatchHoPlsWishConfig(env:Pick<Env,"DB">,c:RequestContext,access:AccessService,p:AccessPrincipal,r:BoAccessRequest):Promise<{status:number;body:{data:unknown}}|null>{
 const path=r.path.replace(/^\/+|\/+$/g,"");
 if(!path.startsWith(prefix))return null;
 if(c.environment!=="staging"&&c.environment!=="development")throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Wish configuration unavailable",category:"forbidden",httpStatus:403});
 const action=path.slice(prefix.length);
 const reading=action==="policies"||action==="banners";
 if(r.resource!==undefined&&Object.keys(r.resource).length)throw new DomainError({code:ErrorCode.InvalidInput,message:"Wish HO is global",category:"validation",httpStatus:400});
 if(r.method.toUpperCase()!==(reading?"GET":"POST"))throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Unsupported Wish configuration method",category:"validation",httpStatus:405});
 const cmd=decodeHoWishCommand(action,r.body),db=env.DB;
 const admission=new PlsWishHoConfigurationAdmission(access,new PlsWishConfigurationReadRepository(db),new PlsWishPolicyConfigurationRepository(db),new PlsWishBannerConfigurationRepository(db,new CanonicalPublishedItemRarity(db)));
 if(cmd.action==="policies")return {status:200,body:{data:await admission.policies(c,p)}};
 if(cmd.action==="banners")return {status:200,body:{data:await admission.banners(c,p)}};
 let receipt:unknown,recordId:string,heads:Awaited<ReturnType<typeof admission.policies>>|Awaited<ReturnType<typeof admission.banners>>;
 switch(cmd.action){
  case "savePolicy": receipt=await admission.savePolicy(c,p,cmd.input);recordId=cmd.input.centerId;heads=await admission.policies(c,p);break;
  case "publishPolicy": receipt=await admission.publishPolicy(c,p,cmd.input);recordId=cmd.input.centerId;heads=await admission.policies(c,p);break;
  case "retirePolicy": receipt=await admission.retirePolicy(c,p,cmd.input);recordId=cmd.input.centerId;heads=await admission.policies(c,p);break;
  case "saveBanner": receipt=await admission.saveBanner(c,p,cmd.input);recordId=cmd.input.bannerId;heads=await admission.banners(c,p);break;
  case "publishBanner": receipt=await admission.publishBanner(c,p,cmd.input);recordId=cmd.input.bannerId;heads=await admission.banners(c,p);break;
  case "retireBanner": receipt=await admission.retireBanner(c,p,cmd.input);recordId=cmd.input.bannerId;heads=await admission.banners(c,p);break;
  default:throw new Error("WISH_CONFIGURATION_ACTION_UNREACHABLE");
 }
 const readback=heads.find(h=>h.recordId===recordId);
 if(!readback)throw new Error("WISH_CONFIGURATION_READBACK_MISSING");
 return {status:200,body:{data:{receipt,readback}}};
}
