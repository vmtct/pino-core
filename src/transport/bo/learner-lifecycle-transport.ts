import {runAvatarBootstrap} from "../../modules/pinoria/application/pinoria-avatar-bootstrap";
import {readSubscriptionUnitWriteMode} from "../../modules/membership/application/subscription-unit-runtime-mode";
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import {getPermissionDefinition,isPermissionApplicableToSurface} from "../../modules/access-control/domain/permission-registry";
import type {AccessPrincipal,AccessResourceContext} from "../../modules/access-control/domain/types";
import {OpenStudioCatalogReader} from "../../modules/catalog/application/open-studio-catalog-reader";
import {SpecialtyCatalogService} from "../../modules/catalog/application/specialty-catalog-service";
import {OpenStudioSessionReader} from "../../modules/delivery/application/open-studio-session-reader";
import {RunningClassService} from "../../modules/delivery/application/running-class-service";
import {SessionService} from "../../modules/delivery/application/session-service";
import {GuardianRelationshipService} from "../../modules/identity/application/guardian-relationship-service";
import {ParentUserService} from "../../modules/identity/application/parent-user-service";
import {ParentDirectoryReadService} from "../../modules/identity/application/parent-directory-read-service";
import {ParentDetailReadService} from "../../modules/identity/application/parent-detail-read-service";
import {dispatchParentCenterMembershipTransport} from "./parent-center-membership-transport";
import {dispatchCustomAttributeValueTransport} from "./custom-attribute-value-transport";
import {StudentProfileService} from "../../modules/identity/application/student-profile-service";
import {StudentIntakeService} from "../../modules/identity/application/student-intake-service";
import type {ParentContactIdentifierType} from "../../modules/identity/domain/parent-user";
import type {BirthPrecision} from "../../modules/identity/domain/student-profile";
import {CommercialOverlayService} from "../../modules/membership/application/commercial-overlay-service";
import {EnrollmentService} from "../../modules/membership/application/enrollment-service";
import {HouseMembershipService} from "../../modules/membership/application/house-membership-service";
import {LearnerLifecycleReadService} from "../../modules/membership/application/learner-lifecycle-read-service";
import {OpenStudioEligibilityMembershipReader,OpenStudioMembershipReader} from "../../modules/membership/application/open-studio-membership-reader";
import {resolveContractualCompletion} from "../../modules/membership/application/subscription-contractual-completion";
import {readDiaryConsumption,readDiarySources} from "../../modules/membership/application/subscription-diary-consumption";
import {SubscriptionContractEndService} from "../../modules/membership/application/subscription-contract-end-service";
import {SubscriptionNeutralizationService} from "../../modules/membership/application/subscription-neutralization-service";
import {SubscriptionService} from "../../modules/membership/application/subscription-service";
import type {ServiceGrantReason,SpecialtyEntitlementSource} from "../../modules/membership/domain/commercial";
import {OpenStudioAdminQueryService} from "../../modules/open-studio/application/open-studio-admin-query-service";
import {OpenStudioClaimAdmissionService} from "../../modules/open-studio/application/open-studio-claim-admission-service";
import {StudentPinoriaReadService} from "../../modules/pinoria/application/student-pinoria-read-service";
import {StudentPinoriaActionService} from "../../modules/pinoria/application/student-pinoria-action-service";
import {OpenStudioListingService} from "../../modules/open-studio/application/open-studio-listing-service";
import type {OpenStudioParticipantMode} from "../../modules/open-studio/domain/open-studio";
import {BookingService} from "../../modules/participation/application/booking-service";
import {DatedReservationCapacityService} from "../../modules/participation/application/dated-reservation-capacity-service";
import {OpenStudioAdmissionPlanner,type RegistrationDetails} from "../../modules/participation/application/open-studio-admission-planner";
import {RegistrationService} from "../../modules/participation/application/registration-service";
import type {BookingBasis,RegistrationSource} from "../../modules/participation/domain/dated-reservation";
import {PolicyResolver} from "../../modules/policy-center/application/policy-resolver";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "./bo-transport";
import type {BoDispatchResult} from "./learner-delivery-control-plane";
import {authorizeRunningClassEnrollmentRead,runningClassEnrollmentReadScope} from "./running-class-enrollment-auth";

export async function dispatchLearnerLifecycleTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<BoDispatchResult|null>{
  // PAP-1668: dispatch only exact native Student/Parent custom-value routes before generic body parsing.
  const customValue=await dispatchCustomAttributeValueTransport(env,principal,request);
  if(customValue)return customValue;
  const method=request.method.toUpperCase(),path=request.path.replace(/^\/+|\/+$/g,""),body=objectBody(request.body),db=env.DB;
  const students=new StudentProfileService(db),guardians=new GuardianRelationshipService(db),parents=new ParentUserService(db),memberships=new HouseMembershipService(db),subscriptions=new SubscriptionService(db),neutralizations=new SubscriptionNeutralizationService(db),overlays=new CommercialOverlayService(db),enrollments=new EnrollmentService(db),classes=new RunningClassService(db),sessions=new SessionService(db),registrations=new RegistrationService(db),bookings=new BookingService(db),specialties=new SpecialtyCatalogService(db),openStudioQueries=new OpenStudioAdminQueryService(db),claimAdmissions=new OpenStudioClaimAdmissionService(db,new OpenStudioListingService(db,new OpenStudioCatalogReader(db),new OpenStudioSessionReader(db)),new PolicyResolver(db),new OpenStudioMembershipReader(db),new OpenStudioEligibilityMembershipReader(db),new OpenStudioAdmissionPlanner(db));

  const lifecycleReads=new LearnerLifecycleReadService(db);
  // Read the same durable schema marker only after the route-specific authorization.
  const contractualLifecycleReads=async()=>new LearnerLifecycleReadService(db,await readSubscriptionUnitWriteMode(db,context.environment));
  // PAP-1768: distinct Center-only authenticated mutation; no name-only edit reuse.
  const parentCenterMembership=await dispatchParentCenterMembershipTransport(env,context,access,principal,request);
  if(parentCenterMembership)return parentCenterMembership;
  const parentDetail=/^identity\/parents\/([0-9a-f-]{36})\/detail$/.exec(path);
  if(method==="GET"&&parentDetail){
    const parentId=id<"parent_user">(parentDetail[1]!);
    const explicitCenterId=request.resource?.centerId?id<"center">(request.resource.centerId):undefined;
    const studentCenters=await learnerReadCenterIds(access,principal,explicitCenterId);
    const granted=await access.getAuthorizedBoFeatureCenterScope(principal,"identity.parent_directory.view");
    const centerIds=granted.global?studentCenters:studentCenters===null?granted.centerIds:studentCenters.filter(centerId=>granted.centerIds.includes(centerId));
    if(centerIds!==null&&centerIds.length===0)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Parent detail Center scope is not authorized",category:"forbidden",httpStatus:403});
    await requireScopedFeatureCenters(access,principal,"identity.parent_directory.view",centerIds);
    const auditAuthorized=await canAuthorize(access,principal,"access.audit.view",{});
    const detail=await new ParentDetailReadService(db).detail({parentId,centerIds,auditAuthorized,...(explicitCenterId?{contactDisplayCenterId:explicitCenterId}:{})});
    if(!detail)throw new DomainError({code:ErrorCode.NotFound,message:"Parent detail was not found in authorized scope",category:"not_found",httpStatus:404});
    // Only Core, after all three Center permissions and the actual scoped D1 query,
    // can attest the selected Center. No Team/BO client-generated scope receipt.
    return ok({...detail,...(explicitCenterId?{scopeCenterId:explicitCenterId}:{})});
  }
  const parentMobileRoute=/^identity\/parents\/([0-9a-f-]{36})\/mobile$/.exec(path);
  if(parentMobileRoute&&(method==="GET"||method==="PATCH")){
    if(!request.resource?.centerId)invalid("Explicit selected Center is required for Parent mobile");
    const centerId=id<"center">(request.resource.centerId),parentId=id<"parent_user">(parentMobileRoute[1]!);
    await authorize(access,principal,"identity.parent.edit",{centerId});
    await authorize(access,principal,"identity.parent_directory.view",{centerId});
    const scoped=await new ParentDetailReadService(db).detail({parentId,centerIds:[centerId],auditAuthorized:false});
    if(!scoped)throw new DomainError({code:ErrorCode.NotFound,message:"Parent was not found in authorized Center",category:"not_found",httpStatus:404});
    if(method==="GET"){
      if(Object.keys(body).length!==0)invalid("Parent mobile read does not accept a body");
      return ok({parentUserId:parentId,mobile:await parents.mobileForParent(parentId)});
    }
    if(Object.keys(body).length!==2||!Object.hasOwn(body,"mobile")||!Object.hasOwn(body,"expectedVersion"))invalid("Parent mobile fields are invalid");
    return ok(await parents.updateMobileInCenter(context,parentId,{centerId,mobile:nullableString(body.mobile),expectedVersion:integer(body.expectedVersion,1)}));
  }
  // PAP-1763 / SCH-PARENTS-GUARDIANS FSG5: scoped, name-only CAS edit.
  const parentNameEdit=/^identity\/parents\/([0-9a-f-]{36})$/.exec(path);
  if(method==="PATCH"&&parentNameEdit){
    if(!request.resource?.centerId)invalid("Explicit selected Center is required for Parent Edit");
    const centerId=id<"center">(request.resource.centerId);
    if(Object.keys(body).length!==2||Object.keys(body).some(key=>key!=="displayName"&&key!=="expectedVersion"))
      invalid("Only Parent displayName and expectedVersion may be edited");
    await authorize(access,principal,"identity.parent.edit",{centerId});
    await authorize(access,principal,"identity.parent_directory.view",{centerId});
    return ok(await parents.updateNameInCenter(context,id<"parent_user">(parentNameEdit[1]!),{
      centerId,displayName:string(body.displayName),expectedVersion:integer(body.expectedVersion,1),
    }));
  }
  if(method==="GET"&&path.split("?")[0]==="identity/parents/directory"){
    // Core BO requests carry the URL query string in request.path, not request.body.
    // A full-path string comparison silently falls through for every paginated GET.
    const query=new URLSearchParams(path.includes("?")?path.slice(path.indexOf("?")+1):"");
    if([...query.keys()].some(key=>key!=="limit"&&key!=="offset"))invalid("Unexpected Parent Directory query field");
    if(Object.keys(body).some(key=>key!=="limit"&&key!=="offset"))invalid("Unexpected Parent Directory body field");
    const pageValue=(key:"limit"|"offset",fallback:number,min:number,max:number):number=>{
      const entries=query.getAll(key);
      if(entries.length>1||(entries.length>0&&body[key]!==undefined))invalid("Ambiguous Parent Directory pagination");
      const raw=entries.length?entries[0]:body[key];
      if(raw===undefined)return fallback;
      const parsed=typeof raw==="string"&&/^\d+$/.test(raw)?Number(raw):raw;
      return integerRange(parsed,min,max);
    };
    // Separate read-only grant. Student + subscription scopes additionally bound which centers
    // a Parent link is allowed to reveal. Never dispatch to unmasked intake search.
    const explicitCenterId=request.resource?.centerId?id<"center">(request.resource.centerId):undefined;
    const studentCenters=await learnerReadCenterIds(access,principal,explicitCenterId);
    const granted=await access.getAuthorizedBoFeatureCenterScope(principal,"identity.parent_directory.view");
    const centerIds=granted.global?studentCenters:studentCenters===null?granted.centerIds:studentCenters.filter(centerId=>granted.centerIds.includes(centerId));
    if(centerIds!==null&&centerIds.length===0)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Parent Directory Center scope is not authorized",category:"forbidden",httpStatus:403});
    await requireScopedFeatureCenters(access,principal,"identity.parent_directory.view",centerIds);
    const page=await new ParentDirectoryReadService(db).directory({
      limit:pageValue("limit",100,1,100),
      offset:pageValue("offset",0,0,10000),
      centerIds,...(explicitCenterId?{contactDisplayCenterId:explicitCenterId}:{})
    });
    // A Core-attested scope receipt is not a browser assertion: Core attaches this only
    // after verifying the effective Center and applying it to the directory SQL.
    return ok({...page,...(explicitCenterId?{scopeCenterId:explicitCenterId}:{})});
  }
  // PAP-1844: independent Center-scoped Parent picker. The legacy unscoped
  // identity/parents route is reserved for GLOBAL Founder Student Intake.
  if(method==="GET"&&path==="identity/parents/center-search"){
    if(!request.resource?.centerId)invalid("Explicit selected Center is required");
    const centerId=id<"center">(request.resource.centerId);
    // PAP-2374: verified Founder authority is limited to the selected active Center.
    if(!(await access.hasFounderCenterAuthority(principal,centerId))){
      await authorize(access,principal,"student.intake.create_center",{centerId});
      await authorize(access,principal,"identity.parent_directory.view",{centerId});
    }
    const query=typeof body.query==="string"?body.query:"";
    const limit=body.limit===undefined?20:integerRange(body.limit,1,25);
    return ok(await parents.searchActiveInCenter(query,centerId,new Date().toISOString(),limit));
  }
  if(method==="GET"&&path==="identity/parents"){await authorize(access,principal,"student.profile.manage",{});return ok(await parents.searchActive(typeof body.query==="string"?body.query:"",body.limit===undefined?20:integerRange(body.limit,1,25)));}
  // PAP-1304: standalone Parent creation is separate from Student Intake; no synthetic Center ownership.
  if(method==="POST"&&path==="identity/parents"){
    if(!request.resource?.centerId)invalid("Explicit selected Center is required for Parent Create");
    const centerId=id<"center">(request.resource.centerId);
    await authorize(access,principal,"identity.parent.create",{centerId});
    if(Object.keys(body).some(key=>key!=="displayName"&&key!=="contacts"))invalid("Unexpected Parent Create field");
    if(!Array.isArray(body.contacts)||body.contacts.length<1||body.contacts.length>5)invalid("Parent Create requires 1–5 contacts");
    const contacts=body.contacts.map(item=>{
      const contact=objectBody(item);
      if(Object.keys(contact).some(key=>!["identifierType","value","isPrimary"].includes(key)))invalid("Unexpected Parent contact field");
      if(contact.isPrimary!==undefined&&typeof contact.isPrimary!=="boolean")invalid("Parent contact primary flag must be boolean");
      return{identifierType:contactType(contact.identifierType),value:string(contact.value),isPrimary:contact.isPrimary===true};
    });
    // Include the authorized selected Center in the replay fingerprint, never in Parent ownership.
    const replay=await replayEvidence(request,{...body,__authorizedCenterForReplay:centerId});
    return created(await parents.createStandalone(context,{...replay,displayName:string(body.displayName),contacts,initiatedForCenterId:centerId}));
  }
  // PAP-1844: new Center-only command; never share the GLOBAL neutralization grant.
  if(method==="POST"&&path==="student-intakes/center"){
    if(!request.resource?.centerId)invalid("Explicit selected Center is required for Student Intake");
    const centerId=id<"center">(request.resource.centerId);
    // PAP-2374: preserve the Manager grant intersection; Founder uses the existing active-Center authority.
    if(!(await access.hasFounderCenterAuthority(principal,centerId))){
      const scope=await access.getAuthorizedBoFeatureCenterScope(principal,"student.intake.create_center");
      if(!scope.global&&!scope.centerIds.includes(centerId))throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Center is outside Manager grant",category:"forbidden",httpStatus:403});
      await authorize(access,principal,"student.intake.create_center",{centerId});
    }
    const allowed=["displayName","mobile","gender","birthYear","birthMonth","birthDay","birthPrecision","relationshipType","effectiveFrom","existingParentUserId","guardianDisplayName","contactType","contactValue"];
    if(Object.keys(body).some(key=>!allowed.includes(key)))invalid("Unexpected Student Intake field");
    const replay=await replayEvidence(request,{...body,__authorizedCenterForReplay:centerId});
    const existingParentUserId=body.existingParentUserId==null?null:id<"parent_user">(body.existingParentUserId);
    if(existingParentUserId&&(body.guardianDisplayName!==undefined||body.contactType!==undefined||body.contactValue!==undefined))invalid("Existing Parent selection cannot include new Parent fields");
    const parentInput=existingParentUserId?{existingParentUserId}:{existingParentUserId:null,guardianDisplayName:body.guardianDisplayName===undefined?null:nullableString(body.guardianDisplayName),contactType:studentIntakeContactType(body.contactType),contactValue:string(body.contactValue)};
    const createdStudent=await new StudentIntakeService(db).createInCenter(context,{
      ...replay,...parentInput,displayName:string(body.displayName),mobile:body.mobile===undefined?null:nullableString(body.mobile),gender:studentIntakeGender(body.gender),
      birthYear:nullableInteger(body.birthYear,1900),birthMonth:nullableIntegerRange(body.birthMonth,1,12),
      birthDay:nullableIntegerRange(body.birthDay,1,31),birthPrecision:studentBirthPrecision(body.birthPrecision),
      relationshipType:guardianRelationshipType(body.relationshipType),...(body.effectiveFrom===undefined?{}:{effectiveFrom:string(body.effectiveFrom)}),
    },centerId,principal.userId);
    await runAvatarBootstrap(db,context,{kind:"LEARNER",id:createdStudent.studentProfileId},centerId);
    return created(createdStudent);
  }
  if(method==="POST"&&path==="student-intakes"){await authorize(access,principal,"student.profile.manage",{});const replay=await replayEvidence(request,body),existingParentUserId=body.existingParentUserId==null?null:id<"parent_user">(body.existingParentUserId);if(existingParentUserId&&(body.guardianDisplayName!==undefined||body.contactType!==undefined||body.contactValue!==undefined))invalid("Existing Parent selection cannot include new Parent fields");const parentInput=existingParentUserId?{existingParentUserId}:{existingParentUserId:null,guardianDisplayName:body.guardianDisplayName===undefined?null:nullableString(body.guardianDisplayName),contactType:contactType(body.contactType),contactValue:string(body.contactValue)};return created(await new StudentIntakeService(db).create(context,{...replay,...parentInput,displayName:string(body.displayName),gender:studentIntakeGender(body.gender),birthYear:nullableInteger(body.birthYear,1900),birthMonth:nullableIntegerRange(body.birthMonth,1,12),birthDay:nullableIntegerRange(body.birthDay,1,31),birthPrecision:studentBirthPrecision(body.birthPrecision),relationshipType:guardianRelationshipType(body.relationshipType),effectiveFrom:string(body.effectiveFrom),mobile:body.mobile===undefined?null:nullableString(body.mobile)}));}
  const intakeVoid=/^student-intakes\/([0-9a-f-]{36})\/void$/.exec(path);
  if(method==="POST"&&intakeVoid){await authorize(access,principal,"student.profile.manage",{});const replay=await replayEvidence(request,body);return ok(await new StudentIntakeService(db).voidIntake(context,{...replay,studentProfileId:id<"student_profile">(intakeVoid[1]!),expectedStudentVersion:integer(body.expectedStudentVersion,1),reason:string(body.reason)}));}
  const openStudioDirectory=path==="open-studio/learners";
  if(method==="GET"&&(path==="learners"||openStudioDirectory)){
    const explicitCenterId=request.resource?.centerId?id<"center">(request.resource.centerId):undefined;
    const centerIds=await learnerReadCenterIds(access,principal,explicitCenterId);
    if(openStudioDirectory){if(explicitCenterId)await authorize(access,principal,"open_studio.manage",{centerId:explicitCenterId});else await requireScopedFeatureCenters(access,principal,"open_studio.manage",centerIds);}
    return ok(await lifecycleReads.directory({...(typeof body.query==="string"?{query:body.query}:{}),...(body.limit===undefined?{}:{limit:integer(body.limit,1)}),...(body.beforeStudentId===undefined?{}:{beforeStudentId:id<"student_profile">(body.beforeStudentId)}),...(centerIds===null?{}:{centerIds})}));
  }
  const lifecycleMatch=/^(open-studio\/)?students\/([0-9a-f-]{36})\/lifecycle$/.exec(path);
  if(method==="GET"&&lifecycleMatch){
    const explicitCenterId=request.resource?.centerId?id<"center">(request.resource.centerId):undefined;
    const centerIds=await learnerReadCenterIds(access,principal,explicitCenterId);
    if(lifecycleMatch[1]){if(explicitCenterId)await authorize(access,principal,"open_studio.manage",{centerId:explicitCenterId});else await requireScopedFeatureCenters(access,principal,"open_studio.manage",centerIds);}
    return ok(await (await contractualLifecycleReads()).lifecycle(id<"student_profile">(lifecycleMatch[2]!),new Date().toISOString(),centerIds));
  }
  // PAP-1039: a paginated class-scoped learner read; never enumerate all students.
  const classEnrollmentMatch=/^delivery\/running-classes\/([0-9a-f-]{36})\/enrollments$/.exec(path);
  if(method==="GET"&&classEnrollmentMatch){
    const runningClassId=id<"running_class">(classEnrollmentMatch[1]!);
    const runningClass=await required(await classes.get(runningClassId),"Running Class");
    const scope=runningClassEnrollmentReadScope({id:runningClassId,centerId:runningClass.centerId,pathProgramId:runningClass.pathProgramId});
    await authorizeRunningClassEnrollmentRead(access,principal,scope);
    const centerTimeZone=(await required(
      await db.prepare("SELECT time_zone FROM centers WHERE id=?").bind(runningClass.centerId).first<{time_zone:string}>(),
      "Center"
    )).time_zone;
    const parts=new Intl.DateTimeFormat("en-US",{timeZone:centerTimeZone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
    const part=(type:string)=>parts.find(p=>p.type===type)?.value??"";
    const today=[part("year"),part("month"),part("day")].join("-");
    const beforeFrom=body.beforeFrom===undefined?undefined:string(body.beforeFrom);
    const beforeId=body.beforeId===undefined?undefined:id<"enrollment">(body.beforeId);
    return ok(await lifecycleReads.runningClassEnrollments({
      runningClassId,pathProgramId:runningClass.pathProgramId,
      asOfLocalDate:body.asOfLocalDate===undefined?today:string(body.asOfLocalDate),
      ...(body.limit===undefined?{}:{limit:integer(body.limit,1)}),
      ...(body.beforeRank===undefined?{}:{beforeRank:integerRange(body.beforeRank,0,2)}),
      ...(beforeFrom===undefined?{}:{beforeFrom}),
      ...(beforeId===undefined?{}:{beforeId}),
    }));
  }

  const pinoriaMatch=/^students\/([0-9a-f-]{36})\/pinoria$/.exec(path);
  if(method==="GET"&&pinoriaMatch){const studentId=id<"student_profile">(pinoriaMatch[1]!);await required(await students.get(studentId),"Student Profile");await authorize(access,principal,"student.profile.view",{});const summary=await new StudentPinoriaReadService(db).summary(studentId),feedCenter=summary.operationContext.openVisit?.centerId,feedAuthorized=feedCenter?await canAuthorize(access,principal,"pinoria.companion.feed",{centerId:feedCenter}):false;return ok({...summary,operationContext:{...summary.operationContext,feedAuthorized},companions:summary.companions.map(companion=>({...companion,actions:{feed:companion.actions.feed.available&&!feedAuthorized?{available:false as const,reason:"NOT_AUTHORIZED" as const}:companion.actions.feed}}))});}
  const companionFeedMatch=/^students\/([0-9a-f-]{36})\/pinoria\/companions\/([0-9a-f-]{36})\/feed$/.exec(path);
  if(method==="POST"&&companionFeedMatch){const studentId=id<"student_profile">(companionFeedMatch[1]!),companionId=id<"pinoria_companion">(companionFeedMatch[2]!);await required(await students.get(studentId),"Student Profile");await authorize(access,principal,"student.profile.view",{});const actions=new StudentPinoriaActionService(db),feedContext=await actions.feedContext(studentId);await authorize(access,principal,"pinoria.companion.feed",{centerId:feedContext.centerId});const replay=await replayEvidence(request,body);return created(await actions.feed(context,{...replay,studentProfileId:studentId,companionId,centerId:feedContext.centerId}));}
  const studentMatch=/^students\/([0-9a-f-]{36})$/.exec(path);
  const studentMobileMatch=/^students\/([0-9a-f-]{36})\/mobile$/.exec(path);
  if(method==="PATCH"&&studentMobileMatch){
    const studentId=id<"student_profile">(studentMobileMatch[1]!);
    if(!request.resource?.centerId)invalid("Selected Center is required to edit a Student");
    const centerId=id<"center">(request.resource.centerId);
    if(Object.keys(body).length!==2||!Object.hasOwn(body,"mobile")||!Object.hasOwn(body,"expectedVersion"))invalid("Student mobile fields are invalid");
    if(!(await access.hasFounderCenterAuthority(principal,centerId)))await authorize(access,principal,"student.profile.edit",{centerId});
    return ok(await students.updateMobileInCenter(context,studentId,{centerId,mobile:nullableString(body.mobile),expectedVersion:integer(body.expectedVersion,1)}));
  }
  const studentBirthProfileMatch=/^students\/([0-9a-f-]{36})\/birth-profile$/.exec(path);
  if(method==="PATCH"&&studentBirthProfileMatch){
    const studentId=id<"student_profile">(studentBirthProfileMatch[1]!);
    if(!request.resource?.centerId)invalid("Selected Center is required to edit a Student");
    const centerId=id<"center">(request.resource.centerId);
    const expectedKeys=["birthYear","birthMonth","birthDay","birthPrecision","expectedVersion"];
    if(Object.keys(body).length!==expectedKeys.length||expectedKeys.some(key=>!Object.hasOwn(body,key)))invalid("Student birth profile fields are invalid");
    const birthInput={birthYear:nullableInteger(body.birthYear,1900),birthMonth:nullableIntegerRange(body.birthMonth,1,12),birthDay:nullableIntegerRange(body.birthDay,1,31),birthPrecision:studentBirthPrecision(body.birthPrecision)};
    await authorize(access,principal,"student.birth_profile.edit",{centerId});
    return ok(await students.updateBirthProfileInCenter(context,studentId,{...birthInput,centerId,expectedVersion:integer(body.expectedVersion,1)}));
  }
  const studentGenderMatch=/^students\/([0-9a-f-]{36})\/gender$/.exec(path);
  if(method==="PATCH"&&studentGenderMatch){
    const studentId=id<"student_profile">(studentGenderMatch[1]!);
    if(!request.resource?.centerId)invalid("Selected Center is required to edit a Student");
    const centerId=id<"center">(request.resource.centerId);
    if(Object.keys(body).length!==2||!Object.hasOwn(body,"expectedVersion")||(body.gender!=="MALE"&&body.gender!=="FEMALE"))invalid("Student gender must be MALE or FEMALE");
    if(!(await access.hasFounderCenterAuthority(principal,centerId)))
      await authorize(access,principal,"student.profile.edit",{centerId});
    const updated=await students.updateGenderInCenter(context,studentId,{centerId,gender:body.gender,expectedVersion:integer(body.expectedVersion,1)});await runAvatarBootstrap(db,context,{kind:"LEARNER",id:studentId},centerId);return ok(updated);
  }
  if(method==="PATCH"&&studentMatch){
    const studentId=id<"student_profile">(studentMatch[1]!);
    if(!request.resource?.centerId)invalid("Selected Center is required to edit a Student");
    const centerId=id<"center">(request.resource.centerId);
    if(Object.keys(body).length!==2||Object.keys(body).some(key=>key!=="displayName"&&key!=="expectedVersion"))invalid("Only Student displayName and expectedVersion may be edited");
    // PAP-1807: active Founder may use a real selected Center without a
    // Manager Center grant; the Student write still checks affiliation/CAS/audit.
    if(!(await access.hasFounderCenterAuthority(principal,centerId)))
      await authorize(access,principal,"student.profile.edit",{centerId});
    return ok(await students.updateNameInCenter(context,studentId,{centerId,displayName:string(body.displayName),expectedVersion:integer(body.expectedVersion,1)}));
  }
  if(method==="GET"&&studentMatch){const studentId=id<"student_profile">(studentMatch[1]!),student=await required(await students.get(studentId),"Student Profile");await authorize(access,principal,"student.profile.view",{});const activeGuardians=await guardians.listActiveGuardians(studentId,string(body.effectiveAt)),guardianSummaries=await Promise.all(activeGuardians.map(async relationship=>{const parent=await required(await parents.get(relationship.parentUserId),"Parent User");return{relationship,parent,contacts:(await parents.listContacts(parent.id)).filter(contact=>contact.retiredAt===null)};}));return ok({student:{...student,mobile:await students.mobileForStudent(studentId)},guardians:guardianSummaries,houseMembership:await memberships.getForStudent(studentId)});}

  // PAP-1334 / PAP-1491: an exclusive immutable owning-Center Directory.
  // Unlike legacy Student affiliation/Enrollment projections, a Subscription
  // with NULL or a different persisted center_id must never appear here.
  if(method==="GET"&&path==="subscriptions/center-directory"){
    if(!request.resource?.centerId)invalid("Selected Center is required for owned Subscription directory");
    const selectedCenterId=id<"center">(request.resource.centerId);
    if(body.centerId!==undefined&&id<"center">(body.centerId)!==selectedCenterId)
      invalid("Selected Center does not match requested directory");
    if(Object.keys(body).some(key=>!["centerId","query","lifecycle","pathProgramId","limit","beforeCreatedAt","beforeSubscriptionId","includeSchedule"].includes(key)))
      invalid("Unsupported Subscription Center directory filter");
    if(!(await access.hasFounderCenterAuthority(principal,selectedCenterId)))
      await authorize(access,principal,"membership.subscription.view",{centerId:selectedCenterId});
    const lifecycle=body.lifecycle===undefined?"":string(body.lifecycle);
    if(lifecycle!==""&&!["DRAFT","ACTIVE","COMPLETED","SUPERSEDED","CANCELLED"].includes(lifecycle))
      invalid("Subscription lifecycle filter is invalid");
    if(body.includeSchedule!==undefined){
      if(context.environment!=="staging"||body.includeSchedule!==true)invalid("Invalid schedule projection");
      await learnerReadCenterIds(access,principal,selectedCenterId);
    }
    const reads=await contractualLifecycleReads();
    const page=await reads.subscriptionsDirectory({
      owningCenterId:selectedCenterId,
      ...(typeof body.query==="string"?{query:body.query}:{}),
      ...(lifecycle?{lifecycle}:{}),
      ...(body.pathProgramId===undefined?{}:{pathProgramId:id<"path_program">(body.pathProgramId)}),
      ...(body.limit===undefined?{}:{limit:integer(body.limit,1)}),
      ...(body.beforeCreatedAt===undefined?{}:{beforeCreatedAt:string(body.beforeCreatedAt)}),
      ...(body.beforeSubscriptionId===undefined?{}:{beforeSubscriptionId:id<"subscription">(body.beforeSubscriptionId)}),
    });
    const schedule=body.includeSchedule===true?await reads.scheduleForPage(selectedCenterId,page.items):undefined;
    return ok({...page,...(schedule?{schedule}:{}),items:page.items.map(item=>({...item,centerId:selectedCenterId}))});
  }
  if(method==="GET"&&path==="subscriptions"){
    // PAP-1451: a Center-only BO Manager must be checked against the requested
    // Center, not an empty/global surface context. Core independently verifies
    // Student + Subscription permission and SQL binds the directory below.
    const selectedCenterId=body.centerId===undefined?undefined:id<"center">(body.centerId);
    await authorize(access,principal,"membership.subscription.view",selectedCenterId?{centerId:selectedCenterId}:{});
    const centerIds=await learnerReadCenterIds(access,principal,selectedCenterId);
    const lifecycle=body.lifecycle===undefined?"":string(body.lifecycle);
    if(lifecycle!==""&&!["DRAFT","ACTIVE","COMPLETED","SUPERSEDED","CANCELLED"].includes(lifecycle))invalid("Subscription lifecycle filter is invalid");
    const pathProgramId=body.pathProgramId===undefined?undefined:id<"path_program">(body.pathProgramId);
    return ok(await (await contractualLifecycleReads()).subscriptionsDirectory({
      ...(typeof body.query==="string"?{query:body.query}:{}),
      ...(lifecycle?{lifecycle}:{}),...(pathProgramId?{pathProgramId}:{}),
      ...(body.limit===undefined?{}:{limit:integer(body.limit,1)}),
      ...(body.beforeCreatedAt===undefined?{}:{beforeCreatedAt:string(body.beforeCreatedAt)}),
      ...(body.beforeSubscriptionId===undefined?{}:{beforeSubscriptionId:id<"subscription">(body.beforeSubscriptionId)}),
      centerIds
    }));
  }
  if(method==="POST"&&path==="subscriptions"){const studentProfileId=id<"student_profile">(body.studentProfileId),pathProgramId=id<"path_program">(body.pathProgramId);await required(await students.get(studentProfileId),"Student Profile");await authorize(access,principal,"membership.subscription.manage",{pathId:pathProgramId});const replay=await replayEvidence(request,body);return created(await new SubscriptionService(db,undefined,await readSubscriptionUnitWriteMode(db,context.environment)).createAndActivate(context,{...replay,studentProfileId,pathProgramId,serviceStartsOn:string(body.serviceStartsOn),...(body.contractualEndsOn===undefined?{}:{contractualEndsOn:nullableString(body.contractualEndsOn)}),weeklyCommitment:integer(body.weeklyCommitment,1),purchasedUnits:integer(body.purchasedUnits,1),...(body.commercialReference===undefined?{}:{commercialReference:nullableString(body.commercialReference)}),createdByUserId:principal.userId}));}
  // PAP-1351 / PAP-1352: explicit Center-owned Diary attribution and same-record
  // contract-end edit. Authorize the existing feature before readback/replay.
  // No legacy unscoped fallback, new permission, or unit-ledger dependency.
  const contractualRoute=/^subscriptions\/([^/]+)\/(diary-consumption|contractual-end)$/.exec(path);
  if(contractualRoute&&(method==="GET"||(method==="PATCH"&&contractualRoute[2]==="contractual-end"))){
    if(!request.resource?.centerId||!isCanonicalId(request.resource.centerId)||!contractualRoute[1]||!isCanonicalId(contractualRoute[1]))invalid("Canonical Subscription and selected Center are required");
    const subscriptionId=id<"subscription">(contractualRoute[1]),centerId=id<"center">(request.resource.centerId);
    const subscription=await subscriptions.get(subscriptionId);
    if(!subscription||subscription.centerId!==centerId||(request.resource.pathId!==undefined&&request.resource.pathId!==subscription.pathProgramId))
      throw new DomainError({code:ErrorCode.NotFound,message:"Subscription not found in selected Center",category:"not_found",httpStatus:404});
    const scope={centerId,pathId:subscription.pathProgramId};
    await authorize(access,principal,"membership.subscription.view",scope);
    if(method==="GET"){
      if(Object.keys(body).length!==0)invalid("Contractual read does not accept a body");
      if(contractualRoute[2]==="diary-consumption"){
        const totals=await readDiaryConsumption(db,subscriptionId,centerId);
        if(!totals.consumedSessions)return ok({...totals,sources:[]});
        if(context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId)return ok(totals);
        await access.authorizeSurfaceEntry(principal,"BO");
        const sources=await readDiarySources(db,subscriptionId,centerId,async key=>
          isCanonicalId(key)&&await canAuthorize(access,principal,"session.roster.view",{...scope,runningClassId:id<"running_class">(key)}));
        return ok({...totals,sources});
      }
      const canManage=await canAuthorize(access,principal,"membership.subscription.manage",scope);
      const state=await new SubscriptionContractEndService(db).read(context,{subscriptionId,centerId},canManage);
      await authorize(access,principal,"membership.subscription.view",scope);
      if(canManage)await authorize(access,principal,"membership.subscription.manage",scope);
      return ok(state);
    }
    await authorize(access,principal,"membership.subscription.manage",scope);
    if(Object.keys(body).length!==3||!Object.hasOwn(body,"contractualEndsOn")||!Object.hasOwn(body,"expectedVersion")||!Object.hasOwn(body,"reason"))invalid("Contractual end edit fields are invalid");
    const replay=await replayEvidence(request,body);
    return ok(await new SubscriptionContractEndService(db).edit(context,{...replay,subscriptionId,centerId,contractualEndsOn:string(body.contractualEndsOn),expectedVersion:integer(body.expectedVersion,1),reason:string(body.reason)}));
  }

  // PAP-1334 / PAP-1491 SPEC-UNLOCK: the explicit selected-Center BO
  // Subscription detail transport is separate from legacy by-ID semantics.
  // Core derives owning Center from the immutable Subscription, then applies
  // active Center entitlement; non-owned/legacy-null identities fail closed.
  const scopedSubscriptionDetail=/^subscriptions\/([0-9a-f-]{36})\/center-detail$/.exec(path);
  if(method==="GET"&&scopedSubscriptionDetail){
    if(!request.resource?.centerId)invalid("Selected Center is required for Subscription Detail");
    const selectedCenterId=id<"center">(request.resource.centerId);
    const subscriptionId=id<"subscription">(scopedSubscriptionDetail[1]!);
    const subscription=await subscriptions.get(subscriptionId);
    if(!subscription||subscription.centerId!==selectedCenterId)
      throw new DomainError({code:ErrorCode.NotFound,message:"Subscription not found in selected Center",category:"not_found",httpStatus:404});
    if(!(await access.hasFounderCenterAuthority(principal,selectedCenterId)))
      await authorize(access,principal,"membership.subscription.view",{centerId:selectedCenterId,pathId:subscription.pathProgramId});
    const projection=await (await contractualLifecycleReads()).centerSubscriptionDetailProjection(subscriptionId,selectedCenterId);
    if(projection.pathProgramId!==subscription.pathProgramId)
      throw new DomainError({code:ErrorCode.Conflict,message:"Subscription changed while reading detail",
        category:"conflict",httpStatus:409});
    return ok({...subscription,pathDisplayName:projection.pathDisplayName,
      effectiveAvailableUnits:projection.effectiveAvailableUnits});
  }
  const subscriptionMatch=/^subscriptions\/([0-9a-f-]{36})(?:\/(summary|activate|renew|supersede|cancel|neutralize|service-grants|pauses|enrollments|placement|projected-completion|renewal-grace))?$/.exec(path);
  if(subscriptionMatch){const subscriptionId=id<"subscription">(subscriptionMatch[1]!),subscription=await required(await subscriptions.get(subscriptionId),"Subscription"),action=subscriptionMatch[2]??"";
    // PAP-1035: read Enrollment only within the durable Subscription owner.
    if(method==="GET"&&(action==="enrollments"||action==="placement")){
      const centerId=subscription.centerId;
      if(!centerId||(request.resource?.centerId!==undefined&&request.resource.centerId!==centerId))
        throw new DomainError({code:ErrorCode.NotFound,message:"Subscription not found in selected Center",category:"not_found",httpStatus:404});
      await authorize(access,principal,"membership.subscription.view",{centerId,pathId:subscription.pathProgramId});
      const owner={centerId,pathId:subscription.pathProgramId};
      return ok(action==="enrollments"?await enrollments.listForOwnedSubscription(subscriptionId,owner):
        await enrollments.resolveOwnedPlacementState(subscriptionId,string(body.targetLocalDate),owner));
    }
    await authorize(access,principal,method==="GET"?"membership.subscription.view":"membership.subscription.manage",{pathId:subscription.pathProgramId});
    if(method==="GET"&&action==="")return ok(subscription);
    if(method==="GET"&&action==="summary"){
      const mode=await readSubscriptionUnitWriteMode(db,context.environment);
      const summary=await subscriptions.summary(subscriptionId,string(body.localDate));
      return ok(mode==="RETIRED"?{...summary,effectiveAvailableUnits:null}:summary);
    }
    if(method==="GET"&&action==="projected-completion")return ok(resolveContractualCompletion(subscription,string(body.effectiveAt)));
    if(method==="GET"&&action==="renewal-grace")return ok(await overlays.resolveRenewalGrace(subscription.studentProfileId,subscription.pathProgramId,string(body.localDate)));
    if(method==="POST"&&action==="activate")return ok(await subscriptions.activateDraft(context,subscriptionId,{serviceStartsOn:string(body.serviceStartsOn),expectedVersion:integer(body.expectedVersion,1),activatedByUserId:principal.userId}));
    if(method==="POST"&&action==="renew"){const replay=await replayEvidence(request,body);return created(await new SubscriptionService(db,undefined,await readSubscriptionUnitWriteMode(db,context.environment)).createRenewal(context,{...replay,predecessorSubscriptionId:subscriptionId,...(body.serviceStartsOn===undefined?{}:{serviceStartsOn:nullableString(body.serviceStartsOn)}),...(body.contractualEndsOn===undefined?{}:{contractualEndsOn:nullableString(body.contractualEndsOn)}),weeklyCommitment:integer(body.weeklyCommitment,1),purchasedUnits:integer(body.purchasedUnits,1),...(body.commercialReference===undefined?{}:{commercialReference:nullableString(body.commercialReference)}),createdByUserId:principal.userId}));}
    if(method==="POST"&&action==="supersede"){const replay=await replayEvidence(request,body);return created(await new SubscriptionService(db,undefined,await readSubscriptionUnitWriteMode(db,context.environment)).supersede(context,{...replay,predecessorSubscriptionId:subscriptionId,transitionType:supersession(body.transitionType),serviceStartsOn:string(body.serviceStartsOn),...(body.contractualEndsOn===undefined?{}:{contractualEndsOn:nullableString(body.contractualEndsOn)}),weeklyCommitment:integer(body.weeklyCommitment,1),purchasedUnits:integer(body.purchasedUnits,1),...(body.commercialReference===undefined?{}:{commercialReference:nullableString(body.commercialReference)}),createdByUserId:principal.userId}));}
    if(method==="POST"&&action==="cancel")return ok(await subscriptions.cancel(context,subscriptionId,{expectedVersion:integer(body.expectedVersion,1),reason:string(body.reason),cancelledByUserId:principal.userId}));
    if(method==="POST"&&action==="neutralize"){const replay=await replayEvidence(request,body);return ok(await neutralizations.neutralize(context,subscriptionId,{...replay,expectedVersion:integer(body.expectedVersion,1),releaseLocalDate:string(body.releaseLocalDate),reason:string(body.reason),cancelledByUserId:principal.userId}));}
    if(method==="POST"&&action==="service-grants")return created(await new SubscriptionService(db,undefined,await readSubscriptionUnitWriteMode(db,context.environment)).grantServiceUnits(context,subscriptionId,{quantity:integer(body.quantity,1),reasonCode:serviceGrantReason(body.reasonCode),...(body.reasonDetail===undefined?{}:{reasonDetail:nullableString(body.reasonDetail)}),grantedByUserId:principal.userId}));
    if(method==="POST"&&action==="pauses")return created(await overlays.createPause(context,{subscriptionId,startsOnLocalDate:string(body.startsOnLocalDate),endsBeforeLocalDate:string(body.endsBeforeLocalDate),reasonCode:string(body.reasonCode),...(body.reasonDetail===undefined?{}:{reasonDetail:nullableString(body.reasonDetail)}),createdByUserId:principal.userId}));
    if(method==="POST"&&action==="renewal-grace")return created(await new CommercialOverlayService(db,undefined,undefined,await readSubscriptionUnitWriteMode(db,context.environment)).authorizeRenewalGrace(context,{studentProfileId:subscription.studentProfileId,pathProgramId:subscription.pathProgramId,predecessorSubscriptionId:subscriptionId,validFromLocalDate:string(body.validFromLocalDate),validUntilExclusiveLocalDate:string(body.validUntilExclusiveLocalDate),policyEffectiveAt:string(body.policyEffectiveAt),authorizedByUserId:principal.userId,reason:string(body.reason)}));
  }

  const pauseMatch=/^subscription-pauses\/([0-9a-f-]{36})\/cancel$/.exec(path);
  if(method==="POST"&&pauseMatch){const pauseId=id<"subscription_pause">(pauseMatch[1]!),pause=await required(await overlays.getPause(pauseId),"Subscription Pause"),subscription=await required(await subscriptions.get(pause.subscriptionId),"Subscription");await authorize(access,principal,"membership.subscription.manage",{pathId:subscription.pathProgramId});return ok(await overlays.cancelPause(context,pauseId,{expectedVersion:integer(body.expectedVersion,1),reason:string(body.reason),cancelledByUserId:principal.userId}));}
  const graceMatch=/^renewal-grace\/([0-9a-f-]{36})\/revoke$/.exec(path);
  if(method==="POST"&&graceMatch){const graceId=id<"renewal_grace_authorization">(graceMatch[1]!),grace=await required(await overlays.getRenewalGrace(graceId),"Renewal Grace Authorization");await authorize(access,principal,"membership.subscription.manage",{pathId:grace.pathProgramId});return ok(await overlays.revokeRenewalGrace(context,graceId,{revokedByUserId:principal.userId,reason:string(body.reason)}));}

  if(method==="POST"&&path==="specialty-entitlements"){const studentProfileId=id<"student_profile">(body.studentProfileId),specialtyModuleId=id<"specialty_module">(body.specialtyModuleId),module=await required(await specialties.getModule(specialtyModuleId),"Specialty Module");await required(await students.get(studentProfileId),"Student Profile");await authorize(access,principal,"membership.subscription.manage",{pathId:module.pathProgramId});return created(await overlays.grantSpecialtyEntitlement(context,{studentProfileId,specialtyModuleId,sourceType:specialtySource(body.sourceType),...(body.sourceSubscriptionId===undefined?{}:{sourceSubscriptionId:nullableId<"subscription">(body.sourceSubscriptionId)}),...(body.commercialReference===undefined?{}:{commercialReference:nullableString(body.commercialReference)}),grantedByUserId:principal.userId}));}
  const entitlementMatch=/^specialty-entitlements\/([0-9a-f-]{36})\/revoke$/.exec(path);
  if(method==="POST"&&entitlementMatch){const entitlementId=id<"specialty_entitlement">(entitlementMatch[1]!),entitlement=await required(await overlays.getSpecialtyEntitlement(entitlementId),"Specialty Entitlement"),module=await required(await specialties.getModule(entitlement.specialtyModuleId),"Specialty Module");await authorize(access,principal,"membership.subscription.manage",{pathId:module.pathProgramId});return ok(await overlays.revokeSpecialtyEntitlement(context,entitlementId,{revokedByUserId:principal.userId,reason:string(body.reason)}));}
  const specialtySummaryMatch=/^students\/([0-9a-f-]{36})\/specialty-entitlements$/.exec(path);
  if(method==="GET"&&specialtySummaryMatch){const studentId=id<"student_profile">(specialtySummaryMatch[1]!);await required(await students.get(studentId),"Student Profile");await authorize(access,principal,"membership.subscription.view",{});return ok(await overlays.specialtySummary(studentId));}

  if(method==="POST"&&(path==="enrollments/bulk-preflight"||path==="enrollments/bulk-place")){const input=bulkEnrollmentInput(body),permission=path.endsWith("bulk-place")?"membership.subscription.manage":"membership.subscription.view",anchorPlacement=input.subscriptions[0]?.placements[0];if(!anchorPlacement)invalid("Bulk Enrollment requires at least one placement");const anchorClass=await required(await classes.get(anchorPlacement.runningClassId),"Running Class");await authorize(access,principal,permission,{centerId:anchorClass.centerId});if(path.endsWith("bulk-preflight"))return ok(await enrollments.preflightBulk(input));const replay=await replayEvidence(request,body);return created(await enrollments.placeBulk(context,{...input,...replay,createdByUserId:principal.userId}));}
  if(method==="POST"&&path==="enrollments"){const subscriptionId=id<"subscription">(body.subscriptionId),runningClassId=id<"running_class">(body.runningClassId),subscription=await required(await subscriptions.get(subscriptionId),"Subscription"),runningClass=await required(await classes.get(runningClassId),"Running Class");if(subscription.pathProgramId!==runningClass.pathProgramId)invalid("Enrollment Path does not match Subscription Path");const owner=ownedEnrollmentScope(subscription,runningClass,request.resource?.centerId);await authorize(access,principal,"membership.subscription.manage",classResource(runningClass));const replay=await replayEvidence(request,body);return created(await enrollments.place(context,{...replay,owner,subscriptionId,runningClassId,effectiveFromLocalDate:string(body.effectiveFromLocalDate),...(body.effectiveUntilExclusiveLocalDate===undefined?{}:{effectiveUntilExclusiveLocalDate:nullableString(body.effectiveUntilExclusiveLocalDate)}),...(body.plannedEntryLocalTime===undefined?{}:{plannedEntryLocalTime:nullableString(body.plannedEntryLocalTime)}),...(body.plannedDurationMinutes===undefined?{}:{plannedDurationMinutes:body.plannedDurationMinutes===null?null:integer(body.plannedDurationMinutes,1)}),commandEffectiveLocalDate:string(body.commandEffectiveLocalDate),policyEffectiveAt:string(body.policyEffectiveAt),createdByUserId:principal.userId}));}
  const enrollmentMatch=/^enrollments\/([0-9a-f-]{36})(?:\/(transfer|end))?$/.exec(path);
  if(enrollmentMatch){const enrollmentId=id<"enrollment">(enrollmentMatch[1]!),enrollment=await required(await enrollments.get(enrollmentId),"Enrollment"),sourceClass=await required(await classes.get(enrollment.runningClassId),"Running Class"),action=enrollmentMatch[2]??"";await authorize(access,principal,method==="GET"?"membership.subscription.view":"membership.subscription.manage",classResource(sourceClass));if(method==="GET"&&!action)return ok(enrollment);if(method==="POST"&&action==="end")return ok(await enrollments.end(context,enrollmentId,{effectiveUntilExclusiveLocalDate:string(body.effectiveUntilExclusiveLocalDate),expectedVersion:integer(body.expectedVersion,1),endedByUserId:principal.userId,reason:string(body.reason)}));if(method==="POST"&&action==="transfer"){const destinationRunningClassId=id<"running_class">(body.destinationRunningClassId),destination=await required(await classes.get(destinationRunningClassId),"Running Class");const subscription=await required(await subscriptions.get(enrollment.subscriptionId),"Subscription"),owner=ownedEnrollmentScope(subscription,sourceClass,request.resource?.centerId);ownedEnrollmentScope(subscription,destination,request.resource?.centerId);await authorize(access,principal,"membership.subscription.manage",classResource(destination));const replay=await replayEvidence(request,body);return created(await enrollments.transfer(context,{...replay,owner,sourceEnrollmentId:enrollmentId,destinationRunningClassId,transferLocalDate:string(body.transferLocalDate),...(body.plannedEntryLocalTime===undefined?{}:{plannedEntryLocalTime:nullableString(body.plannedEntryLocalTime)}),...(body.plannedDurationMinutes===undefined?{}:{plannedDurationMinutes:body.plannedDurationMinutes===null?null:integer(body.plannedDurationMinutes,1)}),commandEffectiveLocalDate:string(body.commandEffectiveLocalDate),policyEffectiveAt:string(body.policyEffectiveAt),reason:string(body.reason),transferredByUserId:principal.userId}));}}
  if(method==="GET"&&path==="enrollments/capacity"){const runningClassId=id<"running_class">(body.runningClassId),runningClass=await required(await classes.get(runningClassId),"Running Class");await authorize(access,principal,"membership.subscription.view",classResource(runningClass));const hypothetical=body.subscriptionId===undefined?undefined:{subscriptionId:id<"subscription">(body.subscriptionId),...(body.plannedEntryLocalTime===undefined?{}:{plannedEntryLocalTime:nullableString(body.plannedEntryLocalTime)}),...(body.plannedDurationMinutes===undefined?{}:{plannedDurationMinutes:body.plannedDurationMinutes===null?null:integer(body.plannedDurationMinutes,1)})};const scoped=hypothetical?{...hypothetical,owner:ownedEnrollmentScope(await required(await subscriptions.get(hypothetical.subscriptionId),"Subscription"),runningClass,request.resource?.centerId)}:undefined;return ok(await enrollments.resolveRunningClassRecurringCapacity(runningClassId,string(body.targetLocalDate),scoped));}

  const sessionRegistrationsMatch=/^sessions\/([0-9a-f-]{36})\/registrations$/.exec(path);
  if(method==="GET"&&sessionRegistrationsMatch){const sessionId=id<"session">(sessionRegistrationsMatch[1]!),session=await required(await sessions.get(sessionId),"Session");await authorize(access,principal,"session.participation.manage",sessionResource(session));return ok(await registrations.listForSession(sessionId));}
  if(method==="POST"&&path==="registrations"){const sessionId=id<"session">(body.sessionId),session=await required(await sessions.get(sessionId),"Session");await authorize(access,principal,"session.participation.manage",sessionResource(session));const replay=await replayEvidence(request,body);return created(await registrations.create(context,{...replay,sessionId,displayName:string(body.displayName),birthYear:integer(body.birthYear,1900),birthMonth:integerRange(body.birthMonth,1,12),birthDay:body.birthDay==null?null:integerRange(body.birthDay,1,31),birthPrecision:birthPrecision(body.birthPrecision),...(body.guardianDisplayName===undefined?{}:{guardianDisplayName:nullableString(body.guardianDisplayName)}),contactType:contactType(body.contactType),contactValue:string(body.contactValue),sourceType:staffRegistrationSource(body.sourceType),...(body.sponsorHouseMembershipId===undefined?{}:{sponsorHouseMembershipId:nullableId<"house_membership">(body.sponsorHouseMembershipId)}),...(body.participationStartsAt===undefined?{}:{participationStartsAt:string(body.participationStartsAt)}),...(body.participationEndsAt===undefined?{}:{participationEndsAt:string(body.participationEndsAt)}),...(body.expiresAt===undefined?{}:{expiresAt:nullableString(body.expiresAt)})}));}
  const registrationMatch=/^registrations\/([0-9a-f-]{36})(?:\/(confirm|reject|cancel))?$/.exec(path);
  if(registrationMatch){const registrationId=id<"registration">(registrationMatch[1]!),registration=await required(await registrations.get(registrationId),"Registration"),session=await required(await sessions.get(registration.sessionId),"Session"),action=registrationMatch[2]??"";await authorize(access,principal,"session.participation.manage",sessionResource(session));if(method==="GET"&&!action)return ok(registration);if(method==="POST"&&action){const replay=await replayEvidence(request,body),input={...replay,expectedVersion:integer(body.expectedVersion,1),actorUserId:principal.userId,...(body.reason===undefined?{}:{reason:string(body.reason)}),...(body.admissionPolicyVersionId===undefined?{}:{admissionPolicyVersionId:nullableId<"policy_version">(body.admissionPolicyVersionId)})};if(action==="confirm")return ok(await registrations.confirm(context,registrationId,input));if(action==="reject")return ok(await registrations.reject(context,registrationId,input));return ok(await registrations.cancel(context,registrationId,input));}}

  if(method==="POST"&&path==="bookings"){const sessionId=id<"session">(body.sessionId),session=await required(await sessions.get(sessionId),"Session");await authorize(access,principal,"session.participation.manage",sessionResource(session));const basis=bookingBasis(body.bookingBasis),replay=await replayEvidence(request,body);return created(await new BookingService(db,undefined,await readSubscriptionUnitWriteMode(db,context.environment)).create(context,{...replay,studentProfileId:id<"student_profile">(body.studentProfileId),sessionId,bookingBasis:basis,...(body.participationStartsAt===undefined?{}:{participationStartsAt:string(body.participationStartsAt)}),...(body.participationEndsAt===undefined?{}:{participationEndsAt:string(body.participationEndsAt)}),...(body.expiresAt===undefined?{}:{expiresAt:nullableString(body.expiresAt)}),...(body.sourceReference===undefined?{}:{sourceReference:nullableString(body.sourceReference)}),...(body.sourceSessionId===undefined?{}:{sourceSessionId:nullableId<"session">(body.sourceSessionId)}),...(basis==="AUTHORIZED_EXCEPTION"?{authorizedByUserId:principal.userId,authorizationReason:string(body.authorizationReason)}:{})}));}
  const bookingMatch=/^bookings\/([0-9a-f-]{36})(?:\/(confirm|reject|cancel))?$/.exec(path);
  if(bookingMatch){const bookingId=id<"booking">(bookingMatch[1]!),booking=await required(await bookings.get(bookingId),"Booking"),session=await required(await sessions.get(booking.sessionId),"Session"),action=bookingMatch[2]??"";await authorize(access,principal,"session.participation.manage",sessionResource(session));if(method==="GET"&&!action)return ok(booking);if(method==="POST"&&action){const replay=await replayEvidence(request,body),input={...replay,expectedVersion:integer(body.expectedVersion,1),actorUserId:principal.userId,...(body.reason===undefined?{}:{reason:string(body.reason)}),...(body.admissionPolicyVersionId===undefined?{}:{admissionPolicyVersionId:nullableId<"policy_version">(body.admissionPolicyVersionId)})};if(action==="confirm")return ok(await new BookingService(db,undefined,await readSubscriptionUnitWriteMode(db,context.environment)).confirm(context,bookingId,input));if(action==="reject")return ok(await bookings.reject(context,bookingId,input));return ok(await bookings.cancel(context,bookingId,input));}}
  if(method==="GET"&&path==="reservations/capacity"){const sessionId=id<"session">(body.sessionId),session=await required(await sessions.get(sessionId),"Session");await authorize(access,principal,"session.participation.manage",sessionResource(session));return ok(await new DatedReservationCapacityService(db).evaluate(sessionId,{startsAt:body.participationStartsAt===undefined?session.scheduledStartsAt:string(body.participationStartsAt),endsAt:body.participationEndsAt===undefined?session.scheduledEndsAt:string(body.participationEndsAt)}));}

  const eligibilityMatch=/^open-studio\/passes\/([0-9a-f-]{36})\/claim-eligibility$/.exec(path);
  if(method==="GET"&&eligibilityMatch){const passId=id<"open_studio_pass">(eligibilityMatch[1]!),listingId=id<"open_studio_listing">(body.listingId),listing=await required(await openStudioQueries.listing(listingId),"Open Studio Listing"),session=await required(await sessions.get(listing.sessionId),"Session");await required(await openStudioQueries.pass(passId),"Open Studio Pass");await authorize(access,principal,"open_studio.manage",sessionResource(session));return ok(await claimAdmissions.resolveOpenStudioClaimEligibility({passId,listingId,participantMode:participantMode(body.participantMode),effectiveAt:string(body.effectiveAt),...(body.studentProfileId===undefined?{}:{studentProfileId:nullableId<"student_profile">(body.studentProfileId)})}));}
  if(method==="POST"&&path==="open-studio/admission"){const passId=id<"open_studio_pass">(body.passId),listingId=id<"open_studio_listing">(body.listingId),listing=await required(await openStudioQueries.listing(listingId),"Open Studio Listing"),session=await required(await sessions.get(listing.sessionId),"Session");await required(await openStudioQueries.pass(passId),"Open Studio Pass");const resource=sessionResource(session);await authorize(access,principal,"open_studio.manage",resource);await authorize(access,principal,"session.participation.manage",resource);const replay=await replayEvidence(request,body);return created(await claimAdmissions.admitWithPass(context,{...replay,passId,listingId,participantMode:participantMode(body.participantMode),effectiveAt:string(body.effectiveAt),actorUserId:principal.userId,...(body.studentProfileId===undefined?{}:{studentProfileId:nullableId<"student_profile">(body.studentProfileId)}),...(body.bookingId===undefined?{}:{bookingId:id<"booking">(body.bookingId)}),...(body.registrationId===undefined?{}:{registrationId:id<"registration">(body.registrationId)}),...(body.registrationDetails===undefined?{}:{registrationDetails:registrationDetails(body.registrationDetails)})}));}

  return null;
}

async function learnerReadCenterIds(access:AccessService,principal:AccessPrincipal,explicitCenterId?:CanonicalId<"center">):Promise<CanonicalId<"center">[]|null>{
  if(explicitCenterId){await authorize(access,principal,"student.profile.view",{centerId:explicitCenterId});await authorize(access,principal,"membership.subscription.view",{centerId:explicitCenterId});return[explicitCenterId];}
  const [studentScope,subscriptionScope]=await Promise.all([access.getAuthorizedBoFeatureCenterScope(principal,"student.profile.view"),access.getAuthorizedBoFeatureCenterScope(principal,"membership.subscription.view")]);
  if(studentScope.global&&subscriptionScope.global)return null;
  if(studentScope.global)return subscriptionScope.centerIds;
  if(subscriptionScope.global)return studentScope.centerIds;
  const subscriptionCenters=new Set(subscriptionScope.centerIds),centerIds=studentScope.centerIds.filter(centerId=>subscriptionCenters.has(centerId));
  if(centerIds.length===0)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"This action is not permitted",category:"forbidden",httpStatus:403,details:{permissionKey:"student.profile.view+membership.subscription.view",reason:"SCOPE_MISMATCH"}});
  return centerIds;
}
async function requireScopedFeatureCenters(access:AccessService,principal:AccessPrincipal,permissionKey:string,requiredCenterIds:readonly CanonicalId<"center">[]|null):Promise<void>{
  if(requiredCenterIds===null){await authorize(access,principal,permissionKey,{});return;}
  for(const centerId of requiredCenterIds)await authorize(access,principal,permissionKey,{centerId});
}
async function authorize(access:AccessService,principal:AccessPrincipal,permission:string,resource:AccessResourceContext){const definition=getPermissionDefinition(permission);if(!definition||!isPermissionApplicableToSurface(definition,"BO"))forbiddenSurfacePermission();await access.authorizeSurface(principal,"BO",resource);await access.authorize(principal,permission,resource);}
async function canAuthorize(access:AccessService,principal:AccessPrincipal,permission:string,resource:AccessResourceContext){try{await authorize(access,principal,permission,resource);return true;}catch(error){if(error instanceof DomainError&&error.httpStatus===403)return false;throw error;}}
function ok(data:unknown):BoDispatchResult{return{status:200,body:{data}};}function created(data:unknown):BoDispatchResult{return{status:201,body:{data}};}
function forbiddenSurfacePermission():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Permission is not applicable to the BO surface",category:"forbidden",httpStatus:403});}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function string(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function nullableString(value:unknown):string|null{if(value===null)return null;return string(value);}
function integer(value:unknown,min:number):number{if(!Number.isSafeInteger(value)||Number(value)<min)invalid("Integer field is invalid");return Number(value);}
function integerRange(value:unknown,min:number,max:number):number{const result=integer(value,min);if(result>max)invalid("Integer field is invalid");return result;}
function nullableInteger(value:unknown,min:number):number|null{if(value===null)return null;return integer(value,min);}
function nullableIntegerRange(value:unknown,min:number,max:number):number|null{if(value===null)return null;return integerRange(value,min,max);}
function studentBirthPrecision(value:unknown):"UNKNOWN"|"YEAR_ONLY"|"YEAR_MONTH"|"FULL_DATE"{if(!["UNKNOWN","YEAR_ONLY","YEAR_MONTH","FULL_DATE"].includes(String(value)))invalid("Birth precision is invalid");return value as "UNKNOWN"|"YEAR_ONLY"|"YEAR_MONTH"|"FULL_DATE";}
function guardianRelationshipType(value:unknown):"PARENT"|"GUARDIAN"|"OTHER"{if(!["PARENT","GUARDIAN","OTHER"].includes(String(value)))invalid("Guardian relationship type is invalid");return value as "PARENT"|"GUARDIAN"|"OTHER";}
function id<T extends string>(value:unknown):CanonicalId<T>{return parseCanonicalId<T>(string(value));}
function nullableId<T extends string>(value:unknown):CanonicalId<T>|null{return value===null?null:id<T>(value);}
function birthPrecision(value:unknown):BirthPrecision{if(value!=="YEAR_MONTH"&&value!=="FULL_DATE")invalid("Birth precision is invalid");return value;}
function studentIntakeGender(value:unknown):"MALE"|"FEMALE"|null{if(value===undefined||value===null)return null;if(value!=="MALE"&&value!=="FEMALE")invalid("Student gender must be MALE, FEMALE or null");return value;}
function studentIntakeContactType(value:unknown):"PHONE"|"EMAIL"|"FACEBOOK"|"ZALO"{if(value==="FACEBOOK"||value==="ZALO")return value;return contactType(value);}
function contactType(value:unknown):ParentContactIdentifierType{if(value!=="PHONE"&&value!=="EMAIL")invalid("Contact type is invalid");return value;}
function staffRegistrationSource(value:unknown):RegistrationSource{if(!["STAFF_INTAKE","CAMPAIGN","SIBLING","BRING_A_FRIEND"].includes(String(value)))invalid("Registration source is not available to staff transport");return value as RegistrationSource;}
function bookingBasis(value:unknown):BookingBasis{if(!["EXPLORE","MAKE_UP","PAID_EXTRA","CAMPAIGN_EVENT","AUTHORIZED_EXCEPTION","OCCURRENCE_SWAP","ADVANCE_UNIT"].includes(String(value)))invalid("Booking basis is invalid");return value as BookingBasis;}
function supersession(value:unknown):"UPGRADE"|"DOWNGRADE"{if(value!=="UPGRADE"&&value!=="DOWNGRADE")invalid("Subscription transition type is invalid");return value;}
function serviceGrantReason(value:unknown):ServiceGrantReason{if(!["SERVICE_RECOVERY","CUSTOMER_ACCOMMODATION","PROMOTIONAL","ADMIN_CORRECTION","OTHER"].includes(String(value)))invalid("Service grant reason is invalid");return value as ServiceGrantReason;}
function specialtySource(value:unknown):SpecialtyEntitlementSource{if(!["PURCHASED","BUNDLED","CAMPAIGN","ADMIN_GRANT"].includes(String(value)))invalid("Specialty entitlement source is invalid");return value as SpecialtyEntitlementSource;}
function participantMode(value:unknown):OpenStudioParticipantMode{if(value!=="OWNER"&&value!=="SIBLING"&&value!=="GUEST")invalid("Open Studio participant mode is invalid");return value;}
function bulkEnrollmentInput(body:Record<string,unknown>){return{subscriptions:bulkEnrollmentSubscriptions(body.subscriptions),pendingSubscriptions:bulkPendingSubscriptions(body.pendingSubscriptions),commandEffectiveLocalDate:string(body.commandEffectiveLocalDate),policyEffectiveAt:string(body.policyEffectiveAt)};}
function bulkEnrollmentSubscriptions(value:unknown){if(!Array.isArray(value)||value.length===0||value.length>100)invalid("Bulk Enrollment subscriptions are invalid");return value.map(item=>{const row=objectBody(item),placements=row.placements;if(!Array.isArray(placements)||placements.length===0||placements.length>100)invalid("Bulk Enrollment placements are invalid");return{subscriptionId:id<"subscription">(row.subscriptionId),expectedPathProgramId:id<"path_program">(row.expectedPathProgramId),expectedWeeklyCommitment:integer(row.expectedWeeklyCommitment,1),placements:placements.map(value=>{const placement=objectBody(value);return{runningClassId:id<"running_class">(placement.runningClassId),effectiveFromLocalDate:string(placement.effectiveFromLocalDate),...(placement.effectiveUntilExclusiveLocalDate===undefined?{}:{effectiveUntilExclusiveLocalDate:nullableString(placement.effectiveUntilExclusiveLocalDate)}),...(placement.plannedEntryLocalTime===undefined?{}:{plannedEntryLocalTime:nullableString(placement.plannedEntryLocalTime)}),...(placement.plannedDurationMinutes===undefined?{}:{plannedDurationMinutes:placement.plannedDurationMinutes===null?null:integer(placement.plannedDurationMinutes,1)})};})};});}
function bulkPendingSubscriptions(value:unknown){if(!Array.isArray(value)||value.length>100)invalid("Bulk pending subscriptions are invalid");return value.map(item=>{const row=objectBody(item);return{subscriptionId:id<"subscription">(row.subscriptionId),expectedPathProgramId:id<"path_program">(row.expectedPathProgramId),expectedWeeklyCommitment:integer(row.expectedWeeklyCommitment,1)};});}function registrationDetails(value:unknown):RegistrationDetails{const body=objectBody(value);return{displayName:string(body.displayName),birthYear:integer(body.birthYear,1900),birthMonth:integerRange(body.birthMonth,1,12),birthDay:body.birthDay==null?null:integerRange(body.birthDay,1,31),birthPrecision:birthPrecision(body.birthPrecision),...(body.guardianDisplayName===undefined?{}:{guardianDisplayName:nullableString(body.guardianDisplayName)}),contactType:contactType(body.contactType),contactValue:string(body.contactValue)};}
function ownedEnrollmentScope(subscription:{centerId:CanonicalId<"center">|null;pathProgramId:CanonicalId<"path_program">},runningClass:{centerId:CanonicalId<"center">;pathProgramId:CanonicalId<"path_program">},selectedCenter:unknown){
  const centerId=subscription.centerId,pathId=subscription.pathProgramId;
  if(!centerId||runningClass.centerId!==centerId||runningClass.pathProgramId!==pathId||(selectedCenter!==undefined&&selectedCenter!==centerId))
    throw new DomainError({code:ErrorCode.NotFound,message:"Enrollment target not found in owning Subscription Center and Path",category:"not_found",httpStatus:404});
  return {centerId,pathId};
}
function classResource(value:{id:CanonicalId<"running_class">;centerId:CanonicalId<"center">;pathProgramId:CanonicalId<"path_program">}):AccessResourceContext{return{centerId:value.centerId,pathId:value.pathProgramId,runningClassId:value.id};}
function sessionResource(value:{centerId:CanonicalId<"center">;pathProgramId:CanonicalId<"path_program">;runningClassId:CanonicalId<"running_class">|null}):AccessResourceContext{return{centerId:value.centerId,pathId:value.pathProgramId,...(value.runningClassId?{runningClassId:value.runningClassId}:{})};}
async function replayEvidence(request:BoAccessRequest,body:Record<string,unknown>){const key=request.idempotencyKey;if(typeof key!=="string"||!key.trim())invalid("Idempotency-Key is required");return{idempotencyKeyHash:await sha256(key.trim()),requestFingerprint:await sha256(JSON.stringify({method:request.method.toUpperCase(),path:request.path.replace(/^\/+|\/+$/g,""),body}))};}
async function sha256(value:string){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");}
function required<T>(value:T|null,subject:string):Promise<T>{if(value===null)notFound(subject);return Promise.resolve(value);}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound(subject:string):never{throw new DomainError({code:ErrorCode.NotFound,message:`${subject} was not found`,category:"not_found",httpStatus:404});}
