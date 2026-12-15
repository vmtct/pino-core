import type {RequestContext} from "../../app/request-context";
import {createPolicyDefinitionRegistry} from "../../app/policy-definition-registry";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal,AccessResourceContext} from "../../modules/access-control/domain/types";
import {OpenStudioCatalogReader} from "../../modules/catalog/application/open-studio-catalog-reader";
import {PathProgramService} from "../../modules/catalog/application/path-program-service";
import {PianoCatalogService} from "../../modules/catalog/application/piano-catalog-service";
import {SpecialtyCatalogService} from "../../modules/catalog/application/specialty-catalog-service";
import {SyllabusService} from "../../modules/catalog/application/syllabus-service";
import {CenterService} from "../../modules/center/application/center-service";
import {OpenStudioCenterReader} from "../../modules/center/application/open-studio-center-reader";
import {D1CenterRepository} from "../../modules/center/infrastructure/d1/center-repository";
import {OperatingCycleService} from "../../modules/operating-cycle/application/operating-cycle-service";
import {D1OperatingCycleRepository} from "../../modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import {CalendarExclusionService} from "../../modules/delivery/application/calendar-exclusion-service";
import {LearningSpaceService} from "../../modules/delivery/application/learning-space-service";
import {MaterializationHorizonService} from "../../modules/delivery/application/materialization-horizon-service";
import {OpenStudioSessionReader} from "../../modules/delivery/application/open-studio-session-reader";
import {RunningClassBlockService} from "../../modules/delivery/application/running-class-block-service";
import {RunningClassService} from "../../modules/delivery/application/running-class-service";
import {SessionSharedSyllabusBindingService} from "../../modules/delivery/application/session-shared-syllabus-binding-service";
import {SessionService} from "../../modules/delivery/application/session-service";
import type {CalendarExclusionReason,CalendarExclusionScope} from "../../modules/delivery/domain/calendar-exclusion";
import type {BlockKind,DeliveryStatus,DeliveryTopology} from "../../modules/delivery/domain/topology";
import {OpenStudioMembershipReader} from "../../modules/membership/application/open-studio-membership-reader";
import {ParentPinService} from "../../modules/identity/application/parent-pin-service";
import {OpenStudioAdminQueryService} from "../../modules/open-studio/application/open-studio-admin-query-service";
import {OpenStudioCenterAuthorityService} from "../../modules/open-studio/application/open-studio-center-authority-service";
import {OpenStudioClaimSettlementService} from "../../modules/open-studio/application/open-studio-claim-settlement-service";
import {OpenStudioListingService} from "../../modules/open-studio/application/open-studio-listing-service";
import {OpenStudioOperationsReadService} from "../../modules/open-studio/application/open-studio-operations-read-service";
import {OpenStudioPassService} from "../../modules/open-studio/application/open-studio-pass-service";
import type {OpenStudioExperienceType} from "../../modules/open-studio/domain/open-studio";
import {PolicyQueryService} from "../../modules/policy-center/application/policy-query-service";
import {PolicyResolver} from "../../modules/policy-center/application/policy-resolver";
import {PolicyService} from "../../modules/policy-center/application/policy-service";
import {mayAccessSchedulingPolicyRoute} from "../../modules/workforce/domain/retired-scheduling-policy";
import type {PolicyTarget} from "../../modules/policy-center/domain/policy";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "./bo-transport";
import {dispatchBillingTransport} from "./billing-transport";
import {dispatchLearnerLifecycleTransport} from "./learner-lifecycle-transport";
import {dispatchSpecialtyFoundationTransport} from "./specialty-foundation-transport";
import {dispatchDayOfLearningTransport} from "../tos/day-of-learning-transport";
import {commandReplayEvidence} from "../command-replay-evidence";
import {parseRunningClassCreate,parseRunningClassInline} from "./running-class-command-input";

export interface BoDispatchResult{status:number;body:{data:unknown}}

export async function dispatchLearnerDeliveryControlPlane(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<BoDispatchResult>{
  const method=request.method.toUpperCase(),path=request.path.replace(/^\/+|\/+$/g,""),body=objectBody(request.body),db=env.DB;
  const policyRegistry=createPolicyDefinitionRegistry(),centers=new CenterService(new D1CenterRepository(db)),paths=new PathProgramService(db),specialties=new SpecialtyCatalogService(db),syllabi=new SyllabusService(db),piano=new PianoCatalogService(db),spaces=new LearningSpaceService(db),classes=new RunningClassService(db),blocks=new RunningClassBlockService(db),exclusions=new CalendarExclusionService(db),sessions=new SessionService(db),sessionSyllabi=new SessionSharedSyllabusBindingService(db),policies=new PolicyResolver(db),policyService=new PolicyService(db,access,policyRegistry),policyQueries=new PolicyQueryService(db),openStudioQueries=new OpenStudioAdminQueryService(db),openStudioOperations=new OpenStudioOperationsReadService(db),centerAuthority=new OpenStudioCenterAuthorityService(db),openStudioCatalog=new OpenStudioCatalogReader(db),openStudioSessions=new OpenStudioSessionReader(db),listingService=new OpenStudioListingService(db,openStudioCatalog,openStudioSessions),passService=new OpenStudioPassService(db,centerAuthority,new OpenStudioCenterReader(db),new OpenStudioMembershipReader(db),policies);
  const cycles=new OperatingCycleService(new D1OperatingCycleRepository(db),centers);
  const dayOf=await dispatchDayOfLearningTransport(env,context,access,principal,request,"BO");if(dayOf)return dayOf;
  const billing=await dispatchBillingTransport(env,context,access,principal,request);if(billing)return billing;
  const specialtyFoundation=await dispatchSpecialtyFoundationTransport(env,context,access,principal,request);if(specialtyFoundation)return specialtyFoundation;
  const learnerLifecycle=await dispatchLearnerLifecycleTransport(env,context,access,principal,request);if(learnerLifecycle)return learnerLifecycle;

  const parentPinMatch=/^identity\/parents\/([0-9a-f-]{36})\/pin\/(issue-initial|reset)$/.exec(path);
  if(method==="POST"&&parentPinMatch){if(Object.keys(body).length!==0)invalid("Parent PIN command body must be empty");await authorize(access,principal,"identity.parent_pin.manage",{});const service=new ParentPinService(db,requiredSecret(env.PARENT_PIN_PEPPER,"PARENT_PIN_PEPPER"));const parentUserId=id<"parent_user">(parentPinMatch[1]!);const result=parentPinMatch[2]==="issue-initial"?await service.issueInitialParentPin(context,parentUserId):await service.resetParentPin(context,parentUserId);return created({command:parentPinMatch[2]==="issue-initial"?"ISSUE_INITIAL_PARENT_PIN":"RESET_PARENT_PIN",temporaryPin:result.temporaryPin,expiresAt:result.expiresAt,credentialVersion:result.credentialVersion});}

  if(method==="GET"&&path==="centers"){
    // Center-scoped BO operators may discover only Centers already admitted by their BO role.
    // GLOBAL BO access still requires the separate global operational-directory permission.
    await access.authorizeSurfaceEntry(principal,"BO");
    const scope=await access.getAuthorizedCenterScope(principal,"team.bo.access");
    if(scope.global){
      await access.authorize(principal,"bo.operations.view",{});
      return ok(await centers.listActiveCenters());
    }
    const allowed=new Set(scope.centerIds);
    return ok((await centers.listActiveCenters()).filter(center=>allowed.has(center.id)));
  }
  const centerMatch=/^centers\/([0-9a-f-]{36})$/.exec(path);
  if(method==="GET"&&centerMatch){
    const centerId=id<"center">(centerMatch[1]!);
    await access.authorizeSurface(principal,"BO",{centerId});
    const scope=await access.getAuthorizedCenterScope(principal,"team.bo.access");
    if(scope.global)await access.authorize(principal,"bo.operations.view",{});
    return ok(await required(await centers.getCenter(centerId),"Center"));
  }

  const policyMatch=/^policies\/([^/]+)\/([^/]+)(?:\/(.*))?$/.exec(path);
  if(policyMatch){const registration=policyRegistry.require(policyMatch[1]!,policyMatch[2]!),definition=registration.definition,tail=policyMatch[3]??"",target=policyTarget(body),resource=target.type==="CENTER"?{centerId:target.id}:{},permission=target.type==="CENTER"&&registration.centerManagementPermission?registration.centerManagementPermission:registration.managementPermission;await authorize(access,principal,permission,resource);if(!mayAccessSchedulingPolicyRoute(definition,method,tail))notFound("Retired scheduling policy is available for history only");if(method==="GET"&&tail==="effective")return ok(target.type==="CENTER"&&definition.domain==="workforce"&&(definition.key==="AVAILABILITY_WINDOW_V1"||definition.key==="PLANNING_WINDOW_V1")?await policies.resolveWithGlobalFallback(definition,target.id,string(body.effectiveAt)):await policyQueries.resolve(definition,target,string(body.effectiveAt)));if(method==="GET"&&tail==="stream")return ok(await policyQueries.inspect(definition,target));if(method==="POST"&&tail==="versions"){const replay=await replayEvidence(request,body),result=await policyService.createDraft(context,principal,definition,target,{...replay,value:body.value,changeReason:string(body.changeReason),...(body.expectedRevision===undefined?{}:{expectedRevision:integer(body.expectedRevision,0)})});return created(result);}const publish=/^versions\/([0-9a-f-]{36})\/publish$/.exec(tail);if(method==="POST"&&publish){const replay=await replayEvidence(request,body);await policyService.publish(context,principal,definition,id<"policy_version">(publish[1]!),{...replay,effectiveFrom:string(body.effectiveFrom),expectedRevision:integer(body.expectedRevision,1)});return ok({published:true});}}

  if(method==="POST"&&path==="catalog/paths"){await authorize(access,principal,"catalog.learning.manage",{});return created(await paths.create(context,{code:string(body.code),displayName:string(body.displayName),...(body.status===undefined?{}:{status:catalogStatus(body.status)})}));}
  const pathMatch=/^catalog\/paths\/([0-9a-f-]{36})$/.exec(path);
  if(pathMatch){const pathId=id<"path_program">(pathMatch[1]!),current=await required(await paths.get(pathId),"Path Program");await authorize(access,principal,"catalog.learning.manage",{pathId});if(method==="GET")return ok(current);if(method==="PATCH")return ok(await paths.update(context,pathId,{code:string(body.code),displayName:string(body.displayName),status:catalogStatus(body.status),expectedVersion:integer(body.expectedVersion,1)}));}
  if(method==="POST"&&path==="catalog/specialty-families"){const pathId=id<"path_program">(body.pathProgramId);await required(await paths.get(pathId),"Path Program");await authorize(access,principal,"catalog.learning.manage",{pathId});return created(await specialties.createFamily(context,{pathProgramId:pathId,code:string(body.code),displayName:string(body.displayName),...(body.sortOrder===undefined?{}:{sortOrder:integer(body.sortOrder,0)})}));}
  if(method==="POST"&&path==="catalog/specialty-modules"){const familyId=id<"specialty_family">(body.familyId),family=await required(await specialties.getFamily(familyId),"Specialty Family");await authorize(access,principal,"catalog.learning.manage",{pathId:family.pathProgramId});return created(await specialties.createModule(context,{familyId,code:string(body.code),displayName:string(body.displayName),level:integer(body.level,1),...(body.sortOrder===undefined?{}:{sortOrder:integer(body.sortOrder,0)})}));}
  const prerequisiteMatch=/^catalog\/specialty-modules\/([0-9a-f-]{36})\/prerequisites$/.exec(path);
  if(method==="PUT"&&prerequisiteMatch){const target=id<"specialty_module">(prerequisiteMatch[1]!),module=await required(await specialties.getModule(target),"Specialty Module");await authorize(access,principal,"catalog.learning.manage",{pathId:module.pathProgramId});await specialties.setPrerequisites(context,target,prerequisites(body.prerequisites));return ok({updated:true});}
  if(method==="POST"&&path==="catalog/syllabi"){const pathId=id<"path_program">(body.pathProgramId);await required(await paths.get(pathId),"Path Program");await authorize(access,principal,"catalog.learning.manage",{pathId});return created(await syllabi.create(context,syllabusInput(body,pathId)));}
  if(method==="GET"&&path==="catalog/piano/progression-profiles"){await authorize(access,principal,"catalog.learning.manage",{});return ok(await piano.profiles());}
  if(method==="POST"&&path==="catalog/piano/repertoire-items"){const pathId=id<"path_program">(body.pathProgramId);await required(await paths.get(pathId),"Path Program");await authorize(access,principal,"catalog.learning.manage",{pathId});return created(await piano.createItem(context,pianoItemInput(body,pathId)));}
  if(method==="POST"&&path==="catalog/piano/milestone-specs"){const itemId=id<"piano_repertoire_item">(body.pianoRepertoireItemId),item=await required(await piano.getItem(itemId),"Piano Repertoire Item");await authorize(access,principal,"catalog.learning.manage",{pathId:item.pathProgramId});return created(await piano.upsertMilestoneSpec(context,{pianoRepertoireItemId:itemId,progressionMilestoneId:id<"piano_progression_milestone">(body.progressionMilestoneId),specificationText:string(body.specificationText)}));}
  if(method==="POST"&&path==="catalog/piano/practice-pages")throw new DomainError({code:ErrorCode.NotFound,message:"Legacy Piano Practice authoring is retired; use canonical Practice resources",category:"not_found",httpStatus:404});

  if(path==="operating-cycle/global/terms") {
    await authorize(access,principal,"operating_cycle.manage",{});
    if(method==="GET")return ok(await cycles.listGlobalTerms());
    if(method==="POST"){
      const anchor=(await centers.listActiveCenters())[0];
      if(!anchor)notFound("Active compatibility Center");
      return created(await cycles.createTermWithAudit(context,{...(await replayEvidence(request,body)),scopeType:"GLOBAL",centerId:anchor.id,code:string(body.code),displayName:string(body.displayName),startDate:string(body.startDate),endDate:string(body.endDate)}));
    }
  }
  const globalWeeks=/^operating-cycle\/global\/terms\/([0-9a-f-]{36})\/weeks$/.exec(path);
  if(globalWeeks){
    await authorize(access,principal,"operating_cycle.manage",{});
    const termId=id<"term">(globalWeeks[1]!);
    if(!(await cycles.listGlobalTerms()).some(term=>term.id===termId))notFound("Global Term");
    if(method==="GET")return ok(await cycles.listTermWeeks(termId));
    if(method==="POST")return created(await cycles.createTermWeekWithAudit(context,{...(await replayEvidence(request,body)),termId,code:string(body.code),ordinal:integer(body.ordinal,1),startDate:string(body.startDate),endDate:string(body.endDate),rhythmKey:string(body.rhythmKey)}));
  }
  if(method==="POST"&&path==="delivery/terms"){const centerId=id<"center">(body.centerId);await authorize(access,principal,"operating_cycle.manage",{centerId});const replay=await replayEvidence(request,body);return created(await cycles.createTermWithAudit(context,{...replay,centerId,code:string(body.code),displayName:string(body.displayName),startDate:string(body.startDate),endDate:string(body.endDate)}));}
  const termNeutralize=/^delivery\/terms\/([0-9a-f-]{36})\/neutralize$/.exec(path);
  if(method==="POST"&&termNeutralize){const centerId=id<"center">(body.centerId),termId=id<"term">(termNeutralize[1]!);await authorize(access,principal,"operating_cycle.manage",{centerId});const replay=await replayEvidence(request,body);return ok(await cycles.neutralizeTermWithAudit(context,termId,{...replay,centerId,expectedUpdatedAt:string(body.expectedUpdatedAt)}));}
  if(method==="POST"&&path==="delivery/term-weeks"){const centerId=id<"center">(body.centerId),termId=id<"term">(body.termId);await required(await cycles.getTerm(termId,centerId),"Term");await authorize(access,principal,"operating_cycle.manage",{centerId});const replay=await replayEvidence(request,body);return created(await cycles.createTermWeekWithAudit(context,{...replay,termId,code:string(body.code),ordinal:integer(body.ordinal,1),startDate:string(body.startDate),endDate:string(body.endDate),rhythmKey:string(body.rhythmKey)}));}
  const termWeekCommand=/^delivery\/term-weeks\/([0-9a-f-]{36})\/(update|delete)$/.exec(path);
  if(method==="POST"&&termWeekCommand){const centerId=id<"center">(body.centerId),termWeekId=id<"term-week">(termWeekCommand[1]!);await authorize(access,principal,"operating_cycle.manage",{centerId});const replay=await replayEvidence(request,body),expectedUpdatedAt=string(body.expectedUpdatedAt);if(termWeekCommand[2]==="update"){await required(await cycles.getTermWeek(termWeekId,centerId),"TermWeek");return ok(await cycles.updateTermWeekWithAudit(context,termWeekId,centerId,{...replay,expectedUpdatedAt,code:string(body.code),ordinal:integer(body.ordinal,1),startDate:string(body.startDate),endDate:string(body.endDate),rhythmKey:string(body.rhythmKey)}));}return ok(await cycles.deleteTermWeekWithAudit(context,termWeekId,{...replay,centerId,expectedUpdatedAt}));}
  if(method==="POST"&&path==="delivery/learning-spaces"){const centerId=id<"center">(body.centerId);await centers.requireActiveCenter(centerId);await authorize(access,principal,"delivery.schedule.manage",{centerId});return created(await spaces.create(context,spaceInput(body,centerId)));}
  const spaceMatch=/^delivery\/learning-spaces\/([0-9a-f-]{36})$/.exec(path);
  if(spaceMatch){const spaceId=id<"learning_space">(spaceMatch[1]!),current=await required(await spaces.get(spaceId),"Learning Space");await authorize(access,principal,"delivery.schedule.manage",{centerId:current.centerId});if(method==="GET")return ok(current);if(method==="PATCH"){const centerId=id<"center">(body.centerId);await centers.requireActiveCenter(centerId);await authorize(access,principal,"delivery.schedule.manage",{centerId});return ok(await spaces.update(context,spaceId,{...spaceInput(body,centerId),expectedVersion:integer(body.expectedVersion,1)}));}}
  const spaceLifecycle=/^delivery\/learning-spaces\/([0-9a-f-]{36})\/lifecycle$/.exec(path);
  if(method==="POST"&&spaceLifecycle){const spaceId=id<"learning_space">(spaceLifecycle[1]!),current=await required(await spaces.get(spaceId),"Learning Space");await authorize(access,principal,"delivery.schedule.manage",{centerId:current.centerId});return ok(await spaces.transitionStatus(context,spaceId,{status:neutralizedDeliveryStatus(body.status),expectedVersion:integer(body.expectedVersion,1)}));}
  // PAP-1042/PAP-2225: explicit scoped BO commands; legacy activation remains separate.
  const inlineClassMatch=/^delivery\/running-classes\/([0-9a-f-]{36})\/inline$/.exec(path);
  if(path==="delivery/running-classes/create-inactive"||inlineClassMatch){
    if(env.APP_ENV!=="staging"&&env.APP_ENV!=="development")notFound("Running Class command");
    if(context.actor?.actorType!=="user"||context.actor.support)invalid("Running Class command requires a direct actor");
    if(path==="delivery/running-classes/create-inactive"&&method==="POST"){
      const input=parseRunningClassCreate(body);
      await authorize(access,principal,"delivery.schedule.manage",{centerId:input.centerId,pathId:input.pathProgramId});
      if(request.resource?.centerId!==undefined&&request.resource.centerId!==input.centerId)notFound("Running Class Center");
      if(request.resource?.pathId!==undefined&&request.resource.pathId!==input.pathProgramId)notFound("Running Class Path");
      if(request.resource?.runningClassId!==undefined)invalid("Create must not specify a Running Class");
      const result=await classes.create(context,input,await replayEvidence(request,body));
      const current=await required(await classes.get(result.id),"Running Class");
      await authorize(access,principal,"delivery.schedule.manage",classResource(current));
      return created(result);
    }
    if(inlineClassMatch&&method==="PATCH"){
      const runningClassId=id<"running_class">(inlineClassMatch[1]!);
      const current=await required(await classes.get(runningClassId),"Running Class");
      await authorize(access,principal,"delivery.schedule.manage",classResource(current));
      if(request.resource?.centerId!==undefined&&request.resource.centerId!==current.centerId)notFound("Running Class Center");
      if(request.resource?.pathId!==undefined&&request.resource.pathId!==current.pathProgramId)notFound("Running Class Path");
      if(request.resource?.runningClassId!==undefined&&request.resource.runningClassId!==current.id)notFound("Running Class");
      const patch=parseRunningClassInline(body);
      if(patch.pathProgramId&&patch.pathProgramId!==current.pathProgramId){
        await authorize(access,principal,"delivery.schedule.manage",{centerId:current.centerId,pathId:patch.pathProgramId});
      }
      return ok(await classes.updateInline(context,runningClassId,patch));
    }
    notFound("Running Class command");
  }
  if(method==="POST"&&path==="delivery/running-classes"){const input=classInput(body),space=await required(await spaces.get(input.learningSpaceId),"Learning Space");await required(await paths.get(input.pathProgramId),"Path Program");requireActiveSpace(space);await authorize(access,principal,"delivery.schedule.manage",{centerId:space.centerId,pathId:input.pathProgramId});return created(await classes.create(context,input));}
  const classMatch=/^delivery\/running-classes\/([0-9a-f-]{36})$/.exec(path);
  if(classMatch){const runningClassId=id<"running_class">(classMatch[1]!),current=await required(await classes.get(runningClassId),"Running Class");await authorize(access,principal,"delivery.schedule.manage",classResource(current));if(method==="GET")return ok(current);if(method==="PATCH"){const input=classInput(body),space=await required(await spaces.get(input.learningSpaceId),"Learning Space");await centers.requireActiveCenter(input.centerId);await required(await paths.get(input.pathProgramId),"Path Program");requireActiveSpace(space);await authorize(access,principal,"delivery.schedule.manage",{centerId:space.centerId,pathId:input.pathProgramId});return ok(await classes.update(context,runningClassId,{...input,expectedVersion:integer(body.expectedVersion,1)}));}}
  const classLifecycle=/^delivery\/running-classes\/([0-9a-f-]{36})\/lifecycle$/.exec(path);
  if(method==="POST"&&classLifecycle){const runningClassId=id<"running_class">(classLifecycle[1]!),current=await required(await classes.get(runningClassId),"Running Class");await authorize(access,principal,"delivery.schedule.manage",classResource(current));return ok(await classes.transitionStatus(context,runningClassId,{status:neutralizedDeliveryStatus(body.status),expectedVersion:integer(body.expectedVersion,1)}));}
  if(method==="POST"&&path==="delivery/running-class-blocks"){const runningClassId=id<"running_class">(body.runningClassId),runningClass=await required(await classes.get(runningClassId),"Running Class");await authorize(access,principal,"delivery.schedule.manage",classResource(runningClass));return created(await blocks.create(context,{runningClassId,blockKind:blockKind(body.blockKind),startsOffsetMinutes:integer(body.startsOffsetMinutes,0),endsOffsetMinutes:integer(body.endsOffsetMinutes,1),...(body.sharedBlockKey===undefined?{}:{sharedBlockKey:nullableString(body.sharedBlockKey)}),...(body.label===undefined?{}:{label:nullableString(body.label)})}));}
  if(method==="GET"&&path==="delivery/calendar-scope"){
    const centerRows=await db.prepare(`SELECT id,center_key,display_name,time_zone,status FROM centers WHERE status='active' ORDER BY display_name`).all<{id:string;center_key:string;display_name:string;time_zone:string;status:string}>();
    const classRows=await db.prepare(`SELECT id,center_id,path_program_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,status FROM running_classes WHERE status='ACTIVE' ORDER BY operational_name`).all<{id:string;center_id:string;path_program_id:string;operational_name:string;weekday_iso:number;window_starts_local:string;window_ends_local:string;delivery_topology:string;default_participation_minutes:number|null;optimal_concurrent_capacity:number;status:string}>();
    const activeCenterIds=new Set(centerRows.results.map(row=>row.id)),allowedCenters=new Set<string>(),authorizedClasses=[] as typeof classRows.results;
    for(const row of centerRows.results){try{await authorize(access,principal,"delivery.schedule.manage",{centerId:id<"center">(row.id)});allowedCenters.add(row.id);}catch{continue;}}
    for(const row of classRows.results){try{await authorize(access,principal,"delivery.schedule.manage",{centerId:id<"center">(row.center_id),pathId:id<"path_program">(row.path_program_id),runningClassId:id<"running_class">(row.id)});allowedCenters.add(row.center_id);authorizedClasses.push(row);}catch{continue;}}
    const pathIds=[...new Set(authorizedClasses.map(row=>row.path_program_id))];
    const pathRows=pathIds.length?await db.prepare(`SELECT id,code,display_name,status FROM path_programs WHERE status='ACTIVE' AND id IN (${pathIds.map(()=>'?').join(',')}) ORDER BY display_name`).bind(...pathIds).all<{id:string;code:string;display_name:string;status:string}>():{results:[]};
    const activePathIds=new Set(pathRows.results.map(row=>row.id)),allowedClasses=authorizedClasses.filter(row=>activeCenterIds.has(row.center_id)&&activePathIds.has(row.path_program_id));
    return ok({centers:centerRows.results.filter(row=>allowedCenters.has(row.id)).map(row=>({id:row.id,centerKey:row.center_key,displayName:row.display_name,timeZone:row.time_zone,status:row.status})),paths:pathRows.results.map(row=>({id:row.id,code:row.code,displayName:row.display_name,status:row.status})),runningClasses:allowedClasses.map(row=>({id:row.id,centerId:row.center_id,pathProgramId:row.path_program_id,operationalName:row.operational_name,weekdayIso:row.weekday_iso,windowStartsLocal:row.window_starts_local,windowEndsLocal:row.window_ends_local,deliveryTopology:row.delivery_topology,defaultParticipationMinutes:row.default_participation_minutes,optimalConcurrentCapacity:row.optimal_concurrent_capacity,status:row.status}))});
  }
  if(method==="GET"&&path==="delivery/calendar-exclusions"){const centerId=id<"center">(body.centerId);await centers.requireActiveCenter(centerId);await authorize(access,principal,"delivery.schedule.manage",{centerId});return ok(await exclusions.list({centerId,...(body.status===undefined?{}:{status:exclusionStatus(body.status)})}));}
  if(method==="GET"&&path==="delivery/calendar-exclusions/preview"){const centerId=id<"center">(body.centerId),scope=exclusionScope(body),resource=await exclusionResource(centerId,scope,centers,paths,classes);await authorize(access,principal,"delivery.schedule.manage",resource);return ok(await exclusions.preview({centerId,scope,startsOnLocalDate:string(body.startsOnLocalDate),endsBeforeLocalDate:string(body.endsBeforeLocalDate)},string(body.effectiveAt)));}
  if(method==="POST"&&path==="delivery/calendar-exclusions"){const centerId=id<"center">(body.centerId),scope=exclusionScope(body),resource=await exclusionResource(centerId,scope,centers,paths,classes);await authorize(access,principal,"delivery.schedule.manage",resource);const replay=await replayEvidence(request,body);return created(await exclusions.publish(context,{...replay,centerId,scope,startsOnLocalDate:string(body.startsOnLocalDate),endsBeforeLocalDate:string(body.endsBeforeLocalDate),reason:exclusionReason(body.reason),...(body.reasonDetail===undefined?{}:{reasonDetail:nullableString(body.reasonDetail)}),createdByUserId:principal.userId}));}
  const exclusionMatch=/^delivery\/calendar-exclusions\/([0-9a-f-]{36})$/.exec(path);
  if(exclusionMatch){const exclusionId=id<"calendar_exclusion">(exclusionMatch[1]!),current=await required(await exclusions.get(exclusionId),"Calendar Exclusion");await authorize(access,principal,"delivery.schedule.manage",await exclusionResource(current.centerId,current.scope,centers,paths,classes));if(method==="GET")return ok(current);if(method==="POST"&&body.action==="archive")return ok(await exclusions.archive(context,exclusionId,{expectedVersion:integer(body.expectedVersion,1),archivedByUserId:principal.userId,...(body.archiveReason===undefined?{}:{archiveReason:nullableString(body.archiveReason)})}));}
  if(method==="POST"&&(path==="delivery/materializations"||path==="delivery/materializations/targeted")){
    const centerId=id<"center">(body.centerId);
    const targeted=path==="delivery/materializations/targeted";
    // Explicit identity on the legacy route is a caller error, not permission
    // to silently materialize every active class in the Center.
    if(!targeted&&body.runningClassId!==undefined)throw new DomainError({code:ErrorCode.InvalidInput,message:"Use targeted materialization for a Running Class",category:"validation",httpStatus:400});
    const runningClassId=targeted?id<"running_class">(body.runningClassId):undefined;
    await centers.requireActiveCenter(centerId);
    await authorize(access,principal,"delivery.schedule.manage",{centerId});
    return ok(await new MaterializationHorizonService(db,policies,sessions).run(context,{
      centerId,startsOnLocalDate:string(body.startsOnLocalDate),effectiveAt:string(body.effectiveAt),
      createdByUserId:principal.userId,...(runningClassId===undefined?{}:{runningClassId}),
    }));
  }
  const sessionSyllabusMatch=/^delivery\/sessions\/([0-9a-f-]{36})\/syllabus-binding$/.exec(path);
  if(sessionSyllabusMatch){const sessionId=id<"session">(sessionSyllabusMatch[1]!),session=await required(await sessions.get(sessionId),"Session");await authorize(access,principal,"delivery.schedule.manage",sessionResource(session));if(method==="GET")return ok(await sessionSyllabi.project(sessionId));if(method==="POST"){const replay=await replayEvidence(request,body);return ok(await sessionSyllabi.bind(context,sessionId,{...replay,learningSyllabusVersionId:id<"learning_syllabus_version">(body.learningSyllabusVersionId),expectedSessionVersion:integer(body.expectedSessionVersion,1),actorUserId:principal.userId,...(body.correctionReason===undefined?{}:{correctionReason:nullableString(body.correctionReason)})}));}}
  const sessionMatch=/^delivery\/sessions\/([0-9a-f-]{36})$/.exec(path);
  if(method==="GET"&&sessionMatch){const session=await required(await sessions.get(id<"session">(sessionMatch[1]!)),"Session");await authorize(access,principal,"delivery.schedule.manage",sessionResource(session));return ok(session);}
  const recurringSessionMatch=/^delivery\/running-classes\/([0-9a-f-]{36})\/sessions$/.exec(path);
  if(method==="GET"&&recurringSessionMatch){const runningClassId=id<"running_class">(recurringSessionMatch[1]!),runningClass=await required(await classes.get(runningClassId),"Running Class");await authorize(access,principal,"delivery.schedule.manage",classResource(runningClass));return ok(await sessions.findRecurring(runningClassId,string(body.localDate)));}

  if(method==="GET"&&path==="open-studio/operations"){const centerId=body.centerId===undefined?undefined:id<"center">(body.centerId);await authorize(access,principal,"open_studio.manage",centerId?{centerId}:{});return ok(await openStudioOperations.overview(centerId));}
  if(method==="GET"&&path==="open-studio/listing-catalog"){const centerId=body.centerId===undefined?undefined:id<"center">(body.centerId),effectiveAt=body.effectiveAt===undefined?new Date().toISOString():string(body.effectiveAt);await authorize(access,principal,"open_studio.manage",centerId?{centerId}:{});const [catalogSessions,catalogSyllabi]=await Promise.all([openStudioSessions.scheduled(centerId,effectiveAt),openStudioCatalog.published()]);return ok({sessions:catalogSessions,syllabi:catalogSyllabi});}
  if(method==="POST"&&path==="open-studio/listings"){const sessionId=id<"session">(body.sessionId),session=await required(await sessions.get(sessionId),"Session");await authorize(access,principal,"open_studio.manage",sessionResource(session));const replay=await replayEvidence(request,body);return created(await listingService.createListing(context,{...replay,sessionId,syllabusId:id<"syllabus">(body.syllabusId),experienceType:experience(body.experienceType),...(body.bookingOpensAt===undefined?{}:{bookingOpensAt:nullableString(body.bookingOpensAt)}),...(body.bookingClosesAt===undefined?{}:{bookingClosesAt:nullableString(body.bookingClosesAt)})}));}
  const listingMatch=/^open-studio\/listings\/([0-9a-f-]{36})(?:\/(publish|close|cancel))?$/.exec(path);
  if(listingMatch){const listingId=id<"open_studio_listing">(listingMatch[1]!),listing=await required(await openStudioQueries.listing(listingId),"Open Studio Listing"),session=await required(await sessions.get(listing.sessionId),"Session");await authorize(access,principal,"open_studio.manage",sessionResource(session));if(method==="GET"&&!listingMatch[2])return ok(listing);if(method==="PATCH"&&!listingMatch[2])return ok(await listingService.updateDraftListing(context,listingId,{expectedVersion:integer(body.expectedVersion,1),...(body.syllabusId===undefined?{}:{syllabusId:id<"syllabus">(body.syllabusId)}),...(body.experienceType===undefined?{}:{experienceType:experience(body.experienceType)}),...(body.bookingOpensAt===undefined?{}:{bookingOpensAt:nullableString(body.bookingOpensAt)}),...(body.bookingClosesAt===undefined?{}:{bookingClosesAt:nullableString(body.bookingClosesAt)})}));if(method==="POST"&&listingMatch[2]==="publish")return ok(await listingService.publishListing(context,listingId,{expectedVersion:integer(body.expectedVersion,1),publishedAt:string(body.publishedAt)}));if(method==="POST"&&listingMatch[2]==="close")return ok(await listingService.closeListing(context,listingId,{expectedVersion:integer(body.expectedVersion,1),closedAt:string(body.closedAt),reason:string(body.reason)}));if(method==="POST"&&listingMatch[2]==="cancel"){const replay=await replayEvidence(request,body);return ok(await new OpenStudioClaimSettlementService(db).cancelListingWithReservations(context,listingId,{...replay,expectedVersion:integer(body.expectedVersion,1),cancelledAt:string(body.cancelledAt),cancelledByUserId:principal.userId,reason:string(body.reason)}));}}
  if(method==="POST"&&(path==="open-studio/member-path-centers/assign"||path==="open-studio/member-path-centers/reassign")){const centerId=id<"center">(body.centerId),pathProgramId=id<"path_program">(body.pathProgramId);await centers.requireActiveCenter(centerId);await required(await paths.get(pathProgramId),"Path Program");await authorize(access,principal,"open_studio.manage",{centerId,pathId:pathProgramId});const replay=await replayEvidence(request,body),input={...replay,houseMembershipId:id<"house_membership">(body.houseMembershipId),pathProgramId,centerId,effectiveFrom:string(body.effectiveFrom),assignedByUserId:principal.userId,...(body.assignmentReason===undefined?{}:{assignmentReason:nullableString(body.assignmentReason)})};return ok(path.endsWith("/reassign")?await centerAuthority.reassignMemberPathCenter(context,input):await centerAuthority.assignMemberPathCenter(context,input));}
  if(method==="POST"&&path==="open-studio/member-path-centers/end"){const centerId=id<"center">(body.centerId),pathProgramId=id<"path_program">(body.pathProgramId);await required(await paths.get(pathProgramId),"Path Program");await authorize(access,principal,"open_studio.manage",{centerId,pathId:pathProgramId});const replay=await replayEvidence(request,body);return ok(await centerAuthority.endMemberPathCenter(context,{...replay,houseMembershipId:id<"house_membership">(body.houseMembershipId),pathProgramId,centerId,effectiveUntilExclusive:string(body.effectiveUntilExclusive),endedByUserId:principal.userId,reason:string(body.reason)}));}
  if(method==="POST"&&(path==="open-studio/member-centers/assign"||path==="open-studio/member-centers/reassign")){const centerId=id<"center">(body.centerId);await centers.requireActiveCenter(centerId);await authorize(access,principal,"open_studio.manage",{centerId});const replay=await replayEvidence(request,body),input={...replay,houseMembershipId:id<"house_membership">(body.houseMembershipId),centerId,effectiveFrom:string(body.effectiveFrom),assignedByUserId:principal.userId,...(body.assignmentReason===undefined?{}:{assignmentReason:nullableString(body.assignmentReason)})};return ok(path.endsWith("/reassign")?await centerAuthority.reassignMemberCenter(context,input):await centerAuthority.assignMemberCenter(context,input));}
  if(method==="POST"&&path==="open-studio/member-centers/end"){const centerId=id<"center">(body.centerId);await authorize(access,principal,"open_studio.manage",{centerId});const replay=await replayEvidence(request,body);return ok(await centerAuthority.endMemberCenter(context,{...replay,houseMembershipId:id<"house_membership">(body.houseMembershipId),centerId,effectiveUntilExclusive:string(body.effectiveUntilExclusive),endedByUserId:principal.userId,reason:string(body.reason)}));}
  if(method==="POST"&&(path==="open-studio/passes/issue-monthly-path"||path==="open-studio/passes/issue-bring-a-friend")){const houseMembershipId=id<"house_membership">(body.houseMembershipId),effectiveAt=string(body.effectiveAt),pathProgramId=path.endsWith("issue-monthly-path")?id<"path_program">(body.pathProgramId):null,assignment=pathProgramId?await centerAuthority.resolveMemberPathCenter(houseMembershipId,pathProgramId,effectiveAt):await centerAuthority.resolveMemberCenter(houseMembershipId,effectiveAt);if(!assignment)notFound("Open Studio Center assignment");await authorize(access,principal,"open_studio.manage",{centerId:assignment.centerId,...(pathProgramId?{pathId:pathProgramId}:{})});const replay=await replayEvidence(request,body);return created(pathProgramId?await passService.issueMonthlyPathPasses(context,{...replay,houseMembershipId,pathProgramId,effectiveAt}):await passService.issueBringAFriendPasses(context,{...replay,houseMembershipId,effectiveAt}));}
  const passMatch=/^open-studio\/passes\/([0-9a-f-]{36})\/revoke$/.exec(path);
  if(method==="POST"&&passMatch){const passId=id<"open_studio_pass">(passMatch[1]!),pass=await required(await openStudioQueries.pass(passId),"Open Studio Pass");await authorize(access,principal,"open_studio.manage",{centerId:pass.issuanceCenterId,...(pass.pathProgramId?{pathId:pass.pathProgramId}:{})});return ok(await passService.revokePass(context,passId,{revokedAt:string(body.revokedAt),revokedByUserId:principal.userId,reason:string(body.reason)}));}
  if(method==="GET"&&path==="open-studio/passes"){await authorize(access,principal,"open_studio.manage",{});return ok(await passService.effectiveIssuedPasses(id<"house_membership">(body.houseMembershipId),string(body.effectiveAt)));}

  if(deferred(path))throw new DomainError({code:ErrorCode.LearnerDeliveryUnavailable,message:"This learner day-of or member/public capability is not implemented in F1B1",category:"infrastructure",httpStatus:503});
  notFound("BO control-plane operation");
}

async function authorize(access:AccessService,principal:AccessPrincipal,permission:string,resource:AccessResourceContext){await access.authorizeSurface(principal,"BO",resource);await access.authorize(principal,permission,resource);}
function ok(data:unknown):BoDispatchResult{return{status:200,body:{data}};}function created(data:unknown):BoDispatchResult{return{status:201,body:{data}};}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function string(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function nullableString(value:unknown):string|null{if(value===null)return null;return string(value);}
function integer(value:unknown,min:number):number{if(!Number.isSafeInteger(value)||Number(value)<min)invalid("Integer field is invalid");return Number(value);}
function id<T extends string>(value:unknown):CanonicalId<T>{return parseCanonicalId<T>(string(value));}
function nullableId<T extends string>(value:unknown):CanonicalId<T>|null{return value===null?null:id<T>(value);}
function catalogStatus(value:unknown){if(value!=="ACTIVE"&&value!=="INACTIVE"&&value!=="ARCHIVED")invalid("Catalog status is invalid");return value;}
function deliveryStatus(value:unknown):DeliveryStatus{if(value!=="ACTIVE"&&value!=="INACTIVE"&&value!=="ARCHIVED")invalid("Delivery status is invalid");return value;}
function neutralizedDeliveryStatus(value:unknown):Exclude<DeliveryStatus,"ACTIVE">{if(value!=="INACTIVE"&&value!=="ARCHIVED")invalid("Neutralized delivery status must be INACTIVE or ARCHIVED");return value;}
function requireActiveSpace(value:{status:DeliveryStatus}):void{if(value.status!=="ACTIVE")throw new DomainError({code:ErrorCode.Conflict,message:"Learning Space is neutralized and cannot accept new active Running Class operations",category:"conflict",httpStatus:409});}
function topology(value:unknown):DeliveryTopology{if(value!=="FIXED_COHORT"&&value!=="OVERLAPPING_COHORT"&&value!=="FLEXIBLE_STUDIO")invalid("Delivery topology is invalid");return value;}
function blockKind(value:unknown):BlockKind{if(value!=="LEARNING"&&value!=="BRIDGE"&&value!=="TRANSITION")invalid("Block kind is invalid");return value;}
function experience(value:unknown):OpenStudioExperienceType{if(value!=="KHAM_PHA"&&value!=="CAO_CAP"&&value!=="CHUYEN_DE")invalid("Experience type is invalid");return value;}
function exclusionReason(value:unknown):CalendarExclusionReason{if(!["PUBLIC_HOLIDAY","HOUSE_CLOSURE","MAINTENANCE","STAFF_EVENT","ACADEMIC_BREAK","OTHER"].includes(String(value)))invalid("Calendar exclusion reason is invalid");return value as CalendarExclusionReason;}
function exclusionStatus(value:unknown):"ACTIVE"|"ARCHIVED"{if(value!=="ACTIVE"&&value!=="ARCHIVED")invalid("Calendar exclusion status is invalid");return value;}
function exclusionScope(body:Record<string,unknown>):CalendarExclusionScope{if(body.scopeType==="HOUSE")return{type:"HOUSE",pathProgramId:null,runningClassId:null};if(body.scopeType==="PATH")return{type:"PATH",pathProgramId:id<"path_program">(body.pathProgramId),runningClassId:null};if(body.scopeType==="RUNNING_CLASS")return{type:"RUNNING_CLASS",pathProgramId:null,runningClassId:id<"running_class">(body.runningClassId)};invalid("Calendar exclusion scope is invalid");}
async function exclusionResource(centerId:CanonicalId<"center">,scope:CalendarExclusionScope,centers:CenterService,paths:PathProgramService,classes:RunningClassService):Promise<AccessResourceContext>{await centers.requireActiveCenter(centerId);if(scope.type==="PATH"){await required(await paths.get(scope.pathProgramId),"Path Program");return{centerId,pathId:scope.pathProgramId};}if(scope.type==="RUNNING_CLASS"){const runningClass=await required(await classes.get(scope.runningClassId),"Running Class");if(runningClass.centerId!==centerId)invalid("Calendar exclusion Running Class must belong to the requested Center");return classResource(runningClass);}return{centerId};}
function classResource(value:{id:CanonicalId<"running_class">;centerId:CanonicalId<"center">;pathProgramId:CanonicalId<"path_program">}):AccessResourceContext{return{centerId:value.centerId,pathId:value.pathProgramId,runningClassId:value.id};}
function sessionResource(value:{centerId:CanonicalId<"center">;pathProgramId:CanonicalId<"path_program">;runningClassId:CanonicalId<"running_class">|null}):AccessResourceContext{return{centerId:value.centerId,pathId:value.pathProgramId,...(value.runningClassId?{runningClassId:value.runningClassId}:{})};}
function spaceInput(body:Record<string,unknown>,centerId:CanonicalId<"center">){return{centerId,code:string(body.code),displayName:string(body.displayName),optimalConcurrentCapacity:integer(body.optimalConcurrentCapacity,1),...(body.hardConcurrentCapacity===undefined?{}:{hardConcurrentCapacity:body.hardConcurrentCapacity===null?null:integer(body.hardConcurrentCapacity,1)}),...(body.status===undefined?{}:{status:deliveryStatus(body.status)})};}
function classInput(body:Record<string,unknown>){return{centerId:id<"center">(body.centerId),pathProgramId:id<"path_program">(body.pathProgramId),learningSpaceId:id<"learning_space">(body.learningSpaceId),operationalName:string(body.operationalName),weekdayIso:integer(body.weekdayIso,1),windowStartsLocal:string(body.windowStartsLocal),windowEndsLocal:string(body.windowEndsLocal),deliveryTopology:topology(body.deliveryTopology),...(body.defaultParticipationMinutes===undefined?{}:{defaultParticipationMinutes:body.defaultParticipationMinutes===null?null:integer(body.defaultParticipationMinutes,1)}),optimalConcurrentCapacity:integer(body.optimalConcurrentCapacity,1),...(body.hardConcurrentCapacity===undefined?{}:{hardConcurrentCapacity:body.hardConcurrentCapacity===null?null:integer(body.hardConcurrentCapacity,1)}),...(body.status===undefined?{}:{status:deliveryStatus(body.status)})};}
function syllabusInput(body:Record<string,unknown>,pathProgramId:CanonicalId<"path_program">){return{pathProgramId,title:string(body.title),...(body.shortDescription===undefined?{}:{shortDescription:nullableString(body.shortDescription)}),...(body.publicDescription===undefined?{}:{publicDescription:nullableString(body.publicDescription)}),...(body.skillSummary===undefined?{}:{skillSummary:nullableString(body.skillSummary)}),...(body.keywords===undefined?{}:{keywords:nullableString(body.keywords)}),...(body.specialtyModuleId===undefined?{}:{specialtyModuleId:nullableId<"specialty_module">(body.specialtyModuleId)}),...(body.pianoRepertoireItemId===undefined?{}:{pianoRepertoireItemId:nullableId<"piano_repertoire_item">(body.pianoRepertoireItemId)}),...(body.publicationStatus===undefined?{}:{publicationStatus:body.publicationStatus as "DRAFT"|"PUBLISHED"|"ARCHIVED"}),...(body.sortOrder===undefined?{}:{sortOrder:integer(body.sortOrder,0)})};}
function pianoItemInput(body:Record<string,unknown>,pathProgramId:CanonicalId<"path_program">){return{pathProgramId,code:string(body.code),title:string(body.title),repertoireClass:body.repertoireClass as "KHOI_HANH"|"HANH_TRINH"|"CHUYEN_DE",...(body.specialtyModuleId===undefined?{}:{specialtyModuleId:nullableId<"specialty_module">(body.specialtyModuleId)}),progressionProfileId:id<"piano_progression_profile">(body.progressionProfileId),...(body.thumbnailMediaAssetId===undefined?{}:{thumbnailMediaAssetId:nullableId<"media_asset">(body.thumbnailMediaAssetId)}),...(body.coverMediaAssetId===undefined?{}:{coverMediaAssetId:nullableId<"media_asset">(body.coverMediaAssetId)}),...(body.status===undefined?{}:{status:body.status as "DRAFT"|"PUBLISHED"|"RETIRED"}),...(body.sortOrder===undefined?{}:{sortOrder:integer(body.sortOrder,0)})};}
function prerequisites(value:unknown){if(!Array.isArray(value))invalid("Prerequisites must be an array");return value.map(item=>{const row=objectBody(item);if(row.kind==="MODULE")return{kind:"MODULE" as const,requiredSpecialtyModuleId:id<"specialty_module">(row.requiredSpecialtyModuleId)};if(row.kind==="FAMILY_LEVEL")return{kind:"FAMILY_LEVEL" as const,requiredFamilyId:id<"specialty_family">(row.requiredFamilyId),minimumLevel:integer(row.minimumLevel,1)};invalid("Prerequisite is invalid");});}
function policyTarget(body:Record<string,unknown>):PolicyTarget{if(body.targetType==="GLOBAL"){if(body.targetId!==undefined&&body.targetId!==null)invalid("GLOBAL target cannot have an ID");return{type:"GLOBAL",id:null};}if(body.targetType==="CENTER")return{type:"CENTER",id:id<"center">(body.targetId)};invalid("Policy target is invalid");}
function deferred(path:string){return path==="sessions"||/^(subscriptions|enrollments|attendance|visits|registrations|bookings|first-attendance|member-content)(\/|$)/.test(path)||/^open-studio\/(claims|admission|settlement|public-acquisition)(\/|$)/.test(path);}
function replayEvidence(request:BoAccessRequest,body:Record<string,unknown>){return commandReplayEvidence({method:request.method,path:request.path,idempotencyKey:request.idempotencyKey,body});}
function required<T>(value:T|null,subject:string):Promise<T>{if(value===null)notFound(subject);return Promise.resolve(value);}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function requiredSecret(value:string|undefined,name:string):string{if(!value)throw new DomainError({code:ErrorCode.ParentPinConfigurationUnavailable,message:`${name} is unavailable`,category:"infrastructure",httpStatus:503});return value;}
function notFound(subject:string):never{throw new DomainError({code:ErrorCode.NotFound,message:`${subject} was not found`,category:"not_found",httpStatus:404});}
