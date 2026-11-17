// PAP-2030 / PNR-WISH. Private typed HO admission candidate, not a mounted route.
// The caller must resolve the verified HO principal; no request-body identity.
import type { RequestContext } from "../../../app/request-context";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { AccessService } from "../../access-control/application/access-service";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PlsWishConfigurationReadRepository } from "./pls-wish-configuration-read-repository";
import type { PlsWishPolicyConfigurationRepository } from "./pls-wish-policy-configuration-repository";
import type { PlsWishBannerConfigurationRepository } from "./pls-wish-banner-configuration-repository";
type Policy=PlsWishPolicyConfigurationRepository;
type Banner=PlsWishBannerConfigurationRepository;
export class PlsWishHoConfigurationAdmission {
 constructor(private readonly access:Pick<AccessService,"authorizeFounderHo">,private readonly read:PlsWishConfigurationReadRepository,private readonly policy:Policy,private readonly banner:Banner){}
 private async admit(context:RequestContext,principal:AccessPrincipal){
  const actor=context.actor;
  if(context.environment==="production"||actor?.actorType!=="user"||actor.actorId!==principal.userId||actor.support||principal.externalProvider==="support"||principal.externalProvider==="staff_pin"){
   throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Wish HO requires verified Founder",category:"forbidden",httpStatus:403});
  }
  await this.access.authorizeFounderHo(principal);
 }
 async policies(c:RequestContext,p:AccessPrincipal){await this.admit(c,p);return this.read.policies();}
 async banners(c:RequestContext,p:AccessPrincipal){await this.admit(c,p);return this.read.banners();}
 async savePolicy(c:RequestContext,p:AccessPrincipal,input:Parameters<Policy["saveDraft"]>[1]){await this.admit(c,p);return this.policy.saveDraft(c,input);}
 async publishPolicy(c:RequestContext,p:AccessPrincipal,input:Parameters<Policy["publish"]>[1]){await this.admit(c,p);return this.policy.publish(c,input);}
 async retirePolicy(c:RequestContext,p:AccessPrincipal,input:Parameters<Policy["retire"]>[1]){await this.admit(c,p);return this.policy.retire(c,input);}
 async saveBanner(c:RequestContext,p:AccessPrincipal,input:Parameters<Banner["saveDraft"]>[1]){await this.admit(c,p);return this.banner.saveDraft(c,input);}
 async publishBanner(c:RequestContext,p:AccessPrincipal,input:Parameters<Banner["publish"]>[1]){await this.admit(c,p);return this.banner.publish(c,input);}
 async retireBanner(c:RequestContext,p:AccessPrincipal,input:Parameters<Banner["retire"]>[1]){await this.admit(c,p);return this.banner.retire(c,input);}
}
