import type { FounderActorContext } from "../../app/request-context";
import { createFounderRequestContext } from "../../app/request-context";
import { FounderWishBannerService, type WishBannerPoolDraftItem } from "../../modules/wish/application/founder-wish-banner-service";
import { FounderWishReleasePhaseService, type WishReleaseRole } from "../../modules/wish/application/founder-wish-release-phase-service";
import { FounderWishCatalogService } from "../../modules/wish/application/founder-wish-catalog-service";
import { FounderWishRuleService } from "../../modules/wish/application/founder-wish-rule-service";
import { FounderPinoriaActivityService, type PinoriaActivityDraftInput } from "../../modules/pinoria/application/founder-pinoria-activity-service";
import { FounderPinoriaCompanionService, type CompanionSpeciesInput } from "../../modules/pinoria/application/founder-pinoria-companion-service";
import { FounderPinoriaWardCatalogService } from "../../modules/pinoria/application/founder-pinoria-ward-catalog-service";
import { StudentPinoriaReadService } from "../../modules/pinoria/application/student-pinoria-read-service";
import { normalizeWishBannerExperience } from "../../modules/wish/domain/wish-presentation-config";
import { FounderMirrorProjectionService, type FounderMirrorPersonaKind } from "../../modules/founder-mirror/founder-mirror-projection-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";

export interface FounderRequest { method:string;path:string;body?:unknown;idempotencyKey?:string }
export interface FounderResponse { status:number;body:unknown;requestId:string }

export async function executeFounderRequest(env:Env,request:FounderRequest,actor:FounderActorContext):Promise<FounderResponse>{
  const context=createFounderRequestContext(env.APP_ENV,validateActor(actor));
  try{
    const method=request.method.toUpperCase(),path=request.path.replace(/^\/+|\/+$/g,""),body=request.body===undefined?{}:objectBody(request.body);
    const wish=new FounderWishBannerService(env.DB),releasePhases=new FounderWishReleasePhaseService(env.DB),catalog=new FounderWishCatalogService(env.DB),wardCatalog=new FounderPinoriaWardCatalogService(env.DB),rules=new FounderWishRuleService(env.DB),activities=new FounderPinoriaActivityService(env.DB),companions=new FounderPinoriaCompanionService(env.DB),mirror=new FounderMirrorProjectionService(env.DB),studentPinoria=new StudentPinoriaReadService(env.DB);
    if(method==="GET"&&path==="mirror/personas")return ok(await mirror.search(personaKind(body.kind),body.query==null?"":stringField(body.query),optionalInteger(body.limit,30)),context.requestId);
    const mirrorPersona=/^mirror\/personas\/(learner|staff)\/([0-9a-f-]{36})$/.exec(path);
    if(method==="GET"&&mirrorPersona){const data=await mirror.get(mirrorPersona[1] as FounderMirrorPersonaKind,mirrorPersona[2]!);if(!data)notFound("Founder Mirror persona not found");return ok(data,context.requestId);}
    const mirrorLearnerPinoria=/^mirror\/personas\/learner\/([0-9a-f-]{36})\/pinoria$/.exec(path);
    if(method==="GET"&&mirrorLearnerPinoria)return ok(await studentPinoria.summary(parseCanonicalId<"student_profile">(mirrorLearnerPinoria[1]!)),context.requestId);
    if(method==="GET"&&path==="pinoria/companions/species")return ok(await companions.listSpecies(),context.requestId);
    if(method==="POST"&&path==="pinoria/companions/species")return created(await companions.createSpecies(context,companionSpeciesInput(body)),context.requestId);
    const companionSpecies=/^pinoria\/companions\/species\/([0-9a-f-]{36})(?:\/(activate|archive))?$/.exec(path);
    if(method==="PATCH"&&companionSpecies&&!companionSpecies[2])return ok(await companions.updateSpecies(context,parseCanonicalId<"pinoria_companion_species">(companionSpecies[1]!),requiredInteger(body.expectedVersion),companionSpeciesInput(body)),context.requestId);
    if(method==="POST"&&companionSpecies?.[2])return ok(await companions.setSpeciesStatus(context,parseCanonicalId<"pinoria_companion_species">(companionSpecies[1]!),requiredInteger(body.expectedVersion),companionSpecies[2]==="activate"?"ACTIVE":"ARCHIVED"),context.requestId);
    if(method==="POST"&&path==="pinoria/companions/eggs")return created(await companions.grantEgg(context,{studentProfileId:parseCanonicalId<"student_profile">(requiredString(body.studentProfileId)),speciesId:parseCanonicalId<"pinoria_companion_species">(requiredString(body.speciesId)),readyAt:requiredString(body.readyAt),sourceKey:requiredString(body.sourceKey)}),context.requestId);
    if(method==="GET"&&path==="pinoria/activities/centers")return ok(await activities.listCenters(),context.requestId);
    if(method==="GET"&&path==="pinoria/activities")return ok(await activities.list(),context.requestId);
    if(method==="POST"&&path==="pinoria/activities")return created(await activities.createDraft(context,activityDraftInput(body)),context.requestId);
    const activityValidation=/^pinoria\/activities\/([0-9a-f-]{36})\/validation$/.exec(path);
    if(method==="GET"&&activityValidation)return ok(await activities.validateDraft(parseCanonicalId<"pinoria_activity_definition">(activityValidation[1]!)),context.requestId);
    const activityLifecycle=/^pinoria\/activities\/([0-9a-f-]{36})\/(schedule|activate|retire)$/.exec(path);
    if(method==="POST"&&activityLifecycle){const id=parseCanonicalId<"pinoria_activity_definition">(activityLifecycle[1]!),version=requiredInteger(body.expectedVersion);const data=activityLifecycle[2]==="schedule"?await activities.schedule(context,id,version):activityLifecycle[2]==="activate"?await activities.activate(context,id,version):await activities.retire(context,id,version);return ok(data,context.requestId);}
    const activityDetail=/^pinoria\/activities\/([0-9a-f-]{36})$/.exec(path);
    if(method==="PATCH"&&activityDetail)return ok(await activities.updateDraft(context,parseCanonicalId<"pinoria_activity_definition">(activityDetail[1]!),requiredInteger(body.expectedVersion),activityDraftInput(body)),context.requestId);
    if(method==="GET"&&activityDetail)return ok(await activities.get(parseCanonicalId<"pinoria_activity_definition">(activityDetail[1]!)),context.requestId);
    if(method==="GET"&&path==="pinoria/ward/catalog")return ok(await wardCatalog.catalog(),context.requestId);
    const wardItem=/^pinoria\/ward\/catalog\/items(?:\/([0-9a-f-]{36}))?$/.exec(path);
    if(method==="POST"&&wardItem&&!wardItem[1])return created(await wardCatalog.createItem(context,wardItemDraftInput(body)),context.requestId);
    if(method==="PATCH"&&wardItem?.[1])return ok(await wardCatalog.updateItem(context,parseCanonicalId<"pinoria_wearable_item">(wardItem[1]),requiredInteger(body.expectedVersion),wardItemEditInput(body)),context.requestId);
    const wardVariant=/^pinoria\/ward\/catalog\/variants(?:\/([0-9a-f-]{36}))?$/.exec(path);
    if(method==="POST"&&wardVariant&&!wardVariant[1])return created(await wardCatalog.createVariant(context,wardVariantDraftInput(body)),context.requestId);
    if(method==="PATCH"&&wardVariant?.[1])return ok(await wardCatalog.updateVariant(context,parseCanonicalId<"pinoria_wearable_variant">(wardVariant[1]),requiredInteger(body.expectedVersion),wardVariantEditInput(body)),context.requestId);
    if(method==="GET"&&path==="pinoria/wish/catalog")return ok(await catalog.catalog(),context.requestId);
    const bearer=/^pinoria\/wish\/catalog\/bearers(?:\/([0-9a-f-]{36}))?$/.exec(path);
    if(method==="POST"&&bearer&&!bearer[1])return created(await catalog.createBearer(context,bearerDraftInput(body)),context.requestId);
    if(method==="PATCH"&&bearer?.[1])return ok(await catalog.updateBearer(context,parseCanonicalId<"pinoria_wish_bearer">(bearer[1]),requiredInteger(body.expectedVersion),bearerEditInput(body)),context.requestId);
    const set=/^pinoria\/wish\/catalog\/sets(?:\/([0-9a-f-]{36}))?$/.exec(path);
    if(method==="POST"&&set&&!set[1])return created(await catalog.createSet(context,setDraftInput(body)),context.requestId);
    if(method==="PATCH"&&set?.[1])return ok(await catalog.updateSet(context,parseCanonicalId<"pinoria_wearable_set">(set[1]),requiredInteger(body.expectedVersion),setEditInput(body)),context.requestId);
    const wearable=/^pinoria\/wish\/catalog\/wearables(?:\/([0-9a-f-]{36}))?$/.exec(path);
    if(method==="POST"&&wearable&&!wearable[1])return created(await catalog.createWearable(context,wearableDraftInput(body)),context.requestId);
    if(method==="PATCH"&&wearable?.[1])return ok(await catalog.updateWearable(context,parseCanonicalId<"pinoria_wearable_item">(wearable[1]),requiredInteger(body.expectedVersion),wearableEditInput(body)),context.requestId);
    const variant=/^pinoria\/wish\/catalog\/variants(?:\/([0-9a-f-]{36}))?$/.exec(path);
    if(method==="POST"&&variant&&!variant[1])return created(await catalog.createVariant(context,variantDraftInput(body)),context.requestId);
    if(method==="PATCH"&&variant?.[1])return ok(await catalog.updateVariant(context,parseCanonicalId<"pinoria_wearable_variant">(variant[1]),requiredInteger(body.expectedVersion),variantEditInput(body)),context.requestId);
    if(method==="GET"&&path==="pinoria/wish/rules")return ok(await rules.list(),context.requestId);
    if(method==="POST"&&path==="pinoria/wish/rules")return created(await rules.createDraft(context,ruleDraftInput(body)),context.requestId);
    const rule=/^pinoria\/wish\/rules\/([0-9a-f-]{36})(?:\/(simulate|publish|retire))?$/.exec(path);
    if(method==="GET"&&rule&&!rule[2])return ok(await rules.get(ruleId(rule[1]!)),context.requestId);
    if(method==="PATCH"&&rule&&!rule[2])return ok(await rules.updateDraft(context,ruleId(rule[1]!),requiredInteger(body.expectedVersion),ruleEditInput(body)),context.requestId);
    if(method==="POST"&&rule?.[2]==="simulate")return ok(await rules.simulate(ruleId(rule[1]!),optionalInteger(body.pullCount,50_000),optionalInteger(body.seed,20260830)),context.requestId);
    if(method==="POST"&&rule?.[2]==="publish")return ok(await rules.publish(context,ruleId(rule[1]!),requiredInteger(body.expectedVersion)),context.requestId);
    if(method==="POST"&&rule?.[2]==="retire")return ok(await rules.retire(context,ruleId(rule[1]!),requiredInteger(body.expectedVersion)),context.requestId);
    if(method==="GET"&&path==="pinoria/wish/release-phases")return ok(await releasePhases.list(),context.requestId);
    if(method==="POST"&&path==="pinoria/wish/release-phases")return created(await releasePhases.createDraft(context,releasePhaseDraftInput(body)),context.requestId);
    const releasePhase=/^pinoria\/wish\/release-phases\/([0-9a-f-]{36})(?:\/(validation|publish|retire|assign))?$/.exec(path);
    if(method==="GET"&&releasePhase&&!releasePhase[2])return ok(await releasePhases.get(releasePhaseId(releasePhase[1]!)),context.requestId);
    if(method==="PATCH"&&releasePhase&&!releasePhase[2])return ok(await releasePhases.updateDraft(context,releasePhaseId(releasePhase[1]!),requiredInteger(body.expectedVersion),releasePhaseEditInput(body)),context.requestId);
    if(method==="GET"&&releasePhase?.[2]==="validation")return ok(await releasePhases.validateDraft(releasePhaseId(releasePhase[1]!)),context.requestId);
    if(method==="POST"&&releasePhase?.[2]==="publish")return ok(await releasePhases.publish(context,releasePhaseId(releasePhase[1]!),requiredInteger(body.expectedVersion)),context.requestId);
    if(method==="POST"&&releasePhase?.[2]==="retire")return ok(await releasePhases.retire(context,releasePhaseId(releasePhase[1]!),requiredInteger(body.expectedVersion)),context.requestId);
    if(method==="POST"&&releasePhase?.[2]==="assign")return ok(await releasePhases.assignBanner(context,releasePhaseId(releasePhase[1]!),{bannerId:bannerId(requiredString(body.bannerId)),expectedBannerVersion:requiredInteger(body.expectedBannerVersion),featuredSlot:requiredInteger(body.featuredSlot),releaseRole:releaseRole(body.releaseRole)}),context.requestId);
    if(method==="GET"&&path==="pinoria/wish/banners")return ok(await wish.list(),context.requestId);
    if(method==="POST"&&path==="pinoria/wish/banners")return created(await wish.createDraft(context,createDraftInput(body)),context.requestId);
    const validation=/^pinoria\/wish\/banners\/([0-9a-f-]{36})\/validation$/.exec(path);
    if(method==="GET"&&validation)return ok(await wish.validateDraft(bannerId(validation[1]!)),context.requestId);
    const lifecycle=/^pinoria\/wish\/banners\/([0-9a-f-]{36})\/(schedule|activate|retire)$/.exec(path);
    if(method==="POST"&&lifecycle){
      const id=bannerId(lifecycle[1]!),version=requiredInteger(body.expectedVersion);
      const data=lifecycle[2]==="schedule"?await wish.schedule(context,id,version)
        :lifecycle[2]==="activate"?await wish.activate(context,id,version)
        :await wish.retire(context,id,version);
      return ok(data,context.requestId);
    }
    const detail=/^pinoria\/wish\/banners\/([0-9a-f-]{36})$/.exec(path);
    if(method==="PATCH"&&detail)return ok(await wish.updateDraft(context,bannerId(detail[1]!),requiredInteger(body.expectedVersion),updateDraftInput(body)),context.requestId);
    if(method==="GET"&&detail)return ok(await wish.get(bannerId(detail[1]!)),context.requestId);
    dispatchUnavailable();
  }catch(error){
    const failure=error instanceof DomainError?error:new DomainError({code:ErrorCode.Internal,message:"An unexpected error occurred",category:"internal",httpStatus:500,cause:error});
    return{status:failure.httpStatus,body:{error:{code:failure.code,message:failure.message,details:failure.details,requestId:context.requestId}},requestId:context.requestId};
  }
}

function companionSpeciesInput(body:Record<string,unknown>):CompanionSpeciesInput{
  return{key:requiredString(body.key),displayName:requiredString(body.displayName),eggAssetKey:requiredString(body.eggAssetKey),companionAssetKey:requiredString(body.companionAssetKey),sigilAssetKey:nullableString(body.sigilAssetKey),presentationProfileKey:requiredString(body.presentationProfileKey),metadata:optionalObject(body.metadata)??{}};
}
function activityDraftInput(body:Record<string,unknown>):PinoriaActivityDraftInput{
  return{key:requiredString(body.key),handlerKey:activityHandler(body.handlerKey),staffName:requiredString(body.staffName),learnerName:requiredString(body.learnerName),iconAssetKey:nullableString(body.iconAssetKey),centerId:body.centerId==null?null:parseCanonicalId<"center">(requiredString(body.centerId)),presentationProfileKey:requiredString(body.presentationProfileKey),config:objectBody(body.config),startsAt:requiredString(body.startsAt),endsAt:requiredString(body.endsAt)};
}
function activityHandler(value:unknown):"WISH_DRAW"|"EGG_HATCH"|"COMPANION_RITUAL"{const handler=requiredString(value);if(handler!=="WISH_DRAW"&&handler!=="EGG_HATCH"&&handler!=="COMPANION_RITUAL")invalid("Unsupported Pinoria activity handler");return handler;}
function nullableString(value:unknown):string|null{if(value===undefined||value===null||value==="")return null;return requiredString(value);}
function wardItemDraftInput(body:Record<string,unknown>){return{key:requiredString(body.key),displayName:requiredString(body.displayName),descriptionText:stringField(body.descriptionText),itemType:wardItemType(body.itemType),wearableKind:wardWearableKind(body.wearableKind),slot:nullableWearableSlot(body.slot),collectionKey:nullableString(body.collectionKey),seasonKey:nullableString(body.seasonKey),gender:wardGender(body.gender),rarityStars:wardRarityStars(body.rarityStars),tags:stringArray(body.tags),metadata:optionalObject(body.metadata)}}
function wardItemEditInput(body:Record<string,unknown>){return{displayName:requiredString(body.displayName),descriptionText:stringField(body.descriptionText),itemType:wardItemType(body.itemType),wearableKind:wardWearableKind(body.wearableKind),slot:nullableWearableSlot(body.slot),collectionKey:nullableString(body.collectionKey),seasonKey:nullableString(body.seasonKey),gender:wardGender(body.gender),rarityStars:wardRarityStars(body.rarityStars),tags:stringArray(body.tags),metadata:optionalObject(body.metadata),status:catalogStatus(body.status),defaultVariantId:body.defaultVariantId==null?null:parseCanonicalId<"pinoria_wearable_variant">(requiredString(body.defaultVariantId))}}
function wardVariantDraftInput(body:Record<string,unknown>){return{key:requiredString(body.key),wearableId:parseCanonicalId<"pinoria_wearable_item">(requiredString(body.wearableId)),displayName:requiredString(body.displayName),renderMode:wardRenderMode(body.renderMode),assetKey:nullableString(body.assetKey),posterAssetKey:nullableString(body.posterAssetKey),renderMetadata:optionalObject(body.renderMetadata),assetRevision:nullableString(body.assetRevision),assetChecksum:nullableString(body.assetChecksum),metadata:optionalObject(body.metadata)}}
function wardVariantEditInput(body:Record<string,unknown>){return{displayName:requiredString(body.displayName),renderMode:wardRenderMode(body.renderMode),assetKey:nullableString(body.assetKey),posterAssetKey:nullableString(body.posterAssetKey),renderMetadata:optionalObject(body.renderMetadata),assetRevision:nullableString(body.assetRevision),assetChecksum:nullableString(body.assetChecksum),metadata:optionalObject(body.metadata),status:catalogStatus(body.status)}}
function bearerDraftInput(body:Record<string,unknown>){return{key:requiredString(body.key),displayName:requiredString(body.displayName),title:requiredString(body.title),loreText:stringField(body.loreText),regionKey:stringField(body.regionKey),heroAssetKey:stringField(body.heroAssetKey),metadata:optionalObject(body.metadata)}}
function bearerEditInput(body:Record<string,unknown>){return{displayName:requiredString(body.displayName),title:requiredString(body.title),loreText:stringField(body.loreText),regionKey:stringField(body.regionKey),heroAssetKey:stringField(body.heroAssetKey),metadata:optionalObject(body.metadata),status:catalogStatus(body.status)}}
function setDraftInput(body:Record<string,unknown>){return{key:requiredString(body.key),bearerId:parseCanonicalId<"pinoria_wish_bearer">(requiredString(body.bearerId)),displayName:requiredString(body.displayName),descriptionText:stringField(body.descriptionText),metadata:optionalObject(body.metadata)}}
function setEditInput(body:Record<string,unknown>){return{bearerId:parseCanonicalId<"pinoria_wish_bearer">(requiredString(body.bearerId)),displayName:requiredString(body.displayName),descriptionText:stringField(body.descriptionText),metadata:optionalObject(body.metadata),status:catalogStatus(body.status)}}
function wearableDraftInput(body:Record<string,unknown>){return{key:requiredString(body.key),displayName:requiredString(body.displayName),slot:wearableSlot(body.slot),rarity:wearableRarity(body.rarity),setId:body.setId==null?null:parseCanonicalId<"pinoria_wearable_set">(requiredString(body.setId)),metadata:optionalObject(body.metadata)}}
function wearableEditInput(body:Record<string,unknown>){return{displayName:requiredString(body.displayName),slot:wearableSlot(body.slot),rarity:wearableRarity(body.rarity),setId:body.setId==null?null:parseCanonicalId<"pinoria_wearable_set">(requiredString(body.setId)),metadata:optionalObject(body.metadata),status:catalogStatus(body.status)}}
function variantDraftInput(body:Record<string,unknown>){return{key:requiredString(body.key),wearableId:parseCanonicalId<"pinoria_wearable_item">(requiredString(body.wearableId)),displayName:requiredString(body.displayName),metadata:optionalObject(body.metadata)}}
function variantEditInput(body:Record<string,unknown>){return{displayName:requiredString(body.displayName),metadata:optionalObject(body.metadata),status:catalogStatus(body.status)}}
function ruleDraftInput(body:Record<string,unknown>){return{key:requiredString(body.key),displayName:requiredString(body.displayName),definition:objectBody(body.definition)}}
function ruleEditInput(body:Record<string,unknown>){return{displayName:requiredString(body.displayName),definition:objectBody(body.definition)}}
function releasePhaseDraftInput(body:Record<string,unknown>){return{phaseKey:requiredString(body.phaseKey),familyKey:requiredString(body.familyKey),startsAt:requiredString(body.startsAt),endsAt:requiredString(body.endsAt),rulesVersion:requiredString(body.rulesVersion),...(body.maxFeaturedSlots===undefined?{}:{maxFeaturedSlots:requiredInteger(body.maxFeaturedSlots)})};}
function releasePhaseEditInput(body:Record<string,unknown>){return{familyKey:requiredString(body.familyKey),startsAt:requiredString(body.startsAt),endsAt:requiredString(body.endsAt),rulesVersion:requiredString(body.rulesVersion),...(body.maxFeaturedSlots===undefined?{}:{maxFeaturedSlots:requiredInteger(body.maxFeaturedSlots)})};}
function releaseRole(value:unknown):WishReleaseRole{const role=requiredString(value);if(role!=="NEW"&&role!=="RERUN"&&role!=="SEASONAL")invalid("Wish release role is invalid");return role;}
function createDraftInput(body:Record<string,unknown>){
  const pools=objectBody(body.pools);
  return {
    bannerKey:requiredString(body.bannerKey),familyKey:requiredString(body.familyKey),
    bearerId:parseCanonicalId<"pinoria_wish_bearer">(requiredString(body.bearerId)),
    signatureSetId:parseCanonicalId<"pinoria_wearable_set">(requiredString(body.signatureSetId)),rulesVersion:requiredString(body.rulesVersion),
    startsAt:requiredString(body.startsAt),endsAt:requiredString(body.endsAt),displayName:requiredString(body.displayName),
    storyHook:requiredString(body.storyHook),heroAssetKey:requiredString(body.heroAssetKey),regionKey:requiredString(body.regionKey),presentation:presentationInput(body.presentation),
    pools:{
      offBannerMythic:poolItems(pools.offBannerMythic),
      rare:poolItems(pools.rare),
      common:poolItems(pools.common),
    },
  };
}
function updateDraftInput(body:Record<string,unknown>){
  const pools=objectBody(body.pools);
  return {familyKey:requiredString(body.familyKey),bearerId:parseCanonicalId<"pinoria_wish_bearer">(requiredString(body.bearerId)),signatureSetId:parseCanonicalId<"pinoria_wearable_set">(requiredString(body.signatureSetId)),rulesVersion:requiredString(body.rulesVersion),startsAt:requiredString(body.startsAt),endsAt:requiredString(body.endsAt),displayName:requiredString(body.displayName),storyHook:requiredString(body.storyHook),heroAssetKey:requiredString(body.heroAssetKey),regionKey:requiredString(body.regionKey),presentation:presentationInput(body.presentation),pools:{offBannerMythic:poolItems(pools.offBannerMythic),rare:poolItems(pools.rare),common:poolItems(pools.common)}};
}
function poolItems(value:unknown):WishBannerPoolDraftItem[]{
  if(!Array.isArray(value)||value.length===0)invalid("Wish pool must be a non-empty array");
  return value.map((entry)=>{
    const item=objectBody(entry),weight=item.weight===undefined?undefined:positiveNumber(item.weight);
    return {wearableId:parseCanonicalId<"pinoria_wearable_item">(requiredString(item.wearableId)),...(weight===undefined?{}:{weight})};
  });
}
function presentationInput(value:unknown){return normalizeWishBannerExperience(value)??undefined;}
function stringField(value:unknown):string{if(typeof value!=="string")invalid("Required string field is invalid");return value;}
function optionalObject(value:unknown):Record<string,unknown>|undefined{return value===undefined?undefined:objectBody(value);}
function catalogStatus(value:unknown):"DRAFT"|"ACTIVE"|"ARCHIVED"{const status=requiredString(value);if(status!=="DRAFT"&&status!=="ACTIVE"&&status!=="ARCHIVED")invalid("Catalog status is invalid");return status;}
function wardItemType(value:unknown):"WEARABLE"|"ACCESSORY"{const v=requiredString(value);if(v!=="WEARABLE"&&v!=="ACCESSORY")invalid("Ward item type is invalid");return v;}
function wardWearableKind(value:unknown):"STANDARD"|"AURA_BACK"|"AURA_GROUND"|"PATH_MARK"|null{if(value==null||value==="")return null;const v=requiredString(value);if(!["STANDARD","AURA_BACK","AURA_GROUND","PATH_MARK"].includes(v))invalid("Wearable kind is invalid");return v as "STANDARD"|"AURA_BACK"|"AURA_GROUND"|"PATH_MARK";}
function nullableWearableSlot(value:unknown):"HEAD/HAIR"|"FACE"|"HEADWEAR"|"OUTFIT"|"BACK"|"AURA_BACK"|"AURA_GROUND"|"PATH_MARK"|null{if(value==null||value==="")return null;const slot=requiredString(value);if(!["HEAD/HAIR","FACE","HEADWEAR","OUTFIT","BACK","AURA_BACK","AURA_GROUND","PATH_MARK"].includes(slot))invalid("Ward slot is invalid");return slot as "HEAD/HAIR"|"FACE"|"HEADWEAR"|"OUTFIT"|"BACK"|"AURA_BACK"|"AURA_GROUND"|"PATH_MARK";}
function wearableSlot(value:unknown):"HEAD/HAIR"|"FACE"|"HEADWEAR"|"OUTFIT"|"BACK"{const slot=requiredString(value);if(!["HEAD/HAIR","FACE","HEADWEAR","OUTFIT","BACK"].includes(slot))invalid("Wearable slot is invalid");return slot as "HEAD/HAIR"|"FACE"|"HEADWEAR"|"OUTFIT"|"BACK";}
function wardGender(value:unknown):"ALL"|"FEMALE"|"MALE"{const gender=requiredString(value);if(!["ALL","FEMALE","MALE"].includes(gender))invalid("Wearable gender is invalid");return gender as "ALL"|"FEMALE"|"MALE";}
function wardRenderMode(value:unknown):"LAYER"|"STANDALONE"|"WEBM"{const mode=requiredString(value);if(!["LAYER","STANDALONE","WEBM"].includes(mode))invalid("Wearable render mode is invalid");return mode as "LAYER"|"STANDALONE"|"WEBM";}
function wardRarityStars(value:unknown):number{const rarity=requiredInteger(value);if(rarity>5)invalid("Wearable rarityStars must be 1..5");return rarity;}
function stringArray(value:unknown):string[]{if(value===undefined)return[];if(!Array.isArray(value))invalid("String array is invalid");const items:unknown[]=value;const result:string[]=[];for(const item of items){if(typeof item!=="string"||!item.trim())invalid("String array is invalid");result.push(item.trim());}return result;}
function wearableRarity(value:unknown):"COMMON"|"RARE"|"MYTHIC"{const rarity=requiredString(value);if(rarity!=="COMMON"&&rarity!=="RARE"&&rarity!=="MYTHIC")invalid("Wearable rarity is invalid");return rarity;}
function objectBody(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function requiredString(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function requiredInteger(value:unknown):number{if(!Number.isSafeInteger(value)||Number(value)<1)invalid("Required integer is invalid");return Number(value);}
function positiveNumber(value:unknown):number{if(typeof value!=="number"||!Number.isFinite(value)||value<=0)invalid("Pool weight must be positive");return value;}
function optionalInteger(value:unknown,fallback:number):number{return value===undefined?fallback:requiredInteger(value);}
function ruleId(value:string){return parseCanonicalId<"pinoria_wish_rule">(value);}
function bannerId(value:string){return parseCanonicalId<"pinoria_wish_banner">(value);}
function releasePhaseId(value:string){return parseCanonicalId<"pinoria_wish_release_phase">(value);}
function ok(data:unknown,requestId:string):FounderResponse{return{status:200,body:{data},requestId};}
function created(data:unknown,requestId:string):FounderResponse{return{status:201,body:{data},requestId};}
function personaKind(value:unknown):FounderMirrorPersonaKind{const kind=requiredString(value);if(kind!=="learner"&&kind!=="staff")invalid("Founder Mirror persona kind is invalid");return kind;}
function notFound(message:string):never{throw new DomainError({code:ErrorCode.NotFound,message,category:"not_found",httpStatus:404});}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function dispatchUnavailable():never{
  throw new DomainError({
    code:ErrorCode.LearnerDeliveryUnavailable,
    message:"Learner and delivery operations are unavailable during the greenfield rebase",
    category:"infrastructure",
    httpStatus:503,
  });
}
function validateActor(actor:FounderActorContext):FounderActorContext{
  if(actor?.actorType!=="founder"||typeof actor.subject!=="string"||!actor.subject.trim()){
    throw new DomainError({code:ErrorCode.Unauthorized,message:"Founder actor is required",category:"unauthorized",httpStatus:401});
  }
  return actor;
}