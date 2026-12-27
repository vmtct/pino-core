import {classroomDirectory} from "../../modules/participation/domain/classroom-directory";
import {readSubscriptionUnitWriteMode} from "../../modules/membership/application/subscription-unit-runtime-mode";
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal,AccessResourceContext,TeamSurface} from "../../modules/access-control/domain/types";
import {LearningSyllabusService} from "../../modules/catalog/application/learning-syllabus-service";
import {PianoCatalogService} from "../../modules/catalog/application/piano-catalog-service";
import {readClassDayStatus} from "../../modules/delivery/application/class-day-status";
import {SessionService} from "../../modules/delivery/application/session-service";
import {StudentProfileService} from "../../modules/identity/application/student-profile-service";
import {PianoProgressService} from "../../modules/learning-progress/application/piano-progress-service";
import {OpenStudioClaimSettlementService} from "../../modules/open-studio/application/open-studio-claim-settlement-service";
import {OpenStudioOperationsReadService} from "../../modules/open-studio/application/open-studio-operations-read-service";
import {ClassroomDiaryService} from "../../modules/participation/application/classroom-diary-service";
import {ExpectedRosterService} from "../../modules/participation/application/expected-roster-service";
import {DayStudentHeadcountService} from "../../modules/participation/application/day-student-headcount-service";
import {SessionFreeClassroomTodayService} from "../../modules/participation/application/session-free-classroom-today-service";
import {ClassroomRosterInclusionService} from "../../modules/participation/application/classroom-roster-inclusion-service";
import {SessionFreeBookingRequestService,type SessionFreeBookingBasis} from "../../modules/participation/application/session-free-booking-request-service";
import {FirstAttendancePromotionService} from "../../modules/participation/application/first-attendance-promotion-service";
import {ParticipationSettlementService} from "../../modules/participation/application/participation-settlement-service";
import {SessionLearningOwnerService} from "../../modules/participation/application/session-learning-owner-service";
import {RegistrationService} from "../../modules/participation/application/registration-service";
import {StudentVisitService} from "../../modules/participation/application/student-visit-service";
import type {DiaryInput} from "../../modules/participation/domain/learning-record";
import type {AttendanceStatus,CommercialConsequence,ParticipationBasis,SettlementInput} from "../../modules/participation/domain/settlement";
import {StaffMemberService} from "../../modules/workforce/application/staff-member-service";
import {WorkforceStaffMemberAccessProofProvider} from "../../modules/workforce/application/staff-member-access-proof-provider";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";

export interface DayOfLearningRequest{method:string;path:string;body?:unknown;idempotencyKey?:string}
export interface DayOfLearningResult{status:number;body:{data:unknown}}

export async function dispatchDayOfLearningTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:DayOfLearningRequest,surface:TeamSurface,onVisit?:(visit:string,center:string)=>void):Promise<DayOfLearningResult|null>{
  const method=request.method.toUpperCase(),path=request.path.replace(/^\/+|\/+$/g,""),body=objectBody(request.body),db=env.DB;
  const sessions=new SessionService(db),rosters=new ExpectedRosterService(db),visits=new StudentVisitService(db),registrations=new RegistrationService(db),settlements=new ParticipationSettlementService(db),diaries=new ClassroomDiaryService(db),learningOwners=new SessionLearningOwnerService(db),promotions=new FirstAttendancePromotionService(db),openStudio=new OpenStudioClaimSettlementService(db),openStudioOperations=new OpenStudioOperationsReadService(db),sharedSyllabi=new LearningSyllabusService(db),catalog=new PianoCatalogService(db),piano=new PianoProgressService(db,catalog),staff=new StaffMemberService(db),students=new StudentProfileService(db);

  // PAP-798: session-free recurring Classroom Today; no materialization side effect.
  if(method==="GET"&&path==="classroom/day"&&surface==="TOS"){
    const centerId=id<"center">(body.centerId),localDate=localDateValue(body.localDate);
    const featureKeys=["session.roster.view","session.evidence.submit"] as const;
    await authorizeAnyFeatureEntry(access,principal,featureKeys);
    const day=await new SessionFreeClassroomTodayService(db).projectDay({
      centerId,localDate,asOfEffectiveInstant:new Date().toISOString(),
    });
    // Center-wide TOS readers and narrowly Path/Running-Class-scoped teachers
    // receive only resources for which the canonical access engine grants read
    // or learning-evidence authoring. Never trust a caller-supplied Path.
    const candidates=[...day.occurrences,...day.suppressed];
    const resources=candidates.map(item=>({
      centerId,
      pathId:"occurrence" in item?item.occurrence.pathProgramId:item.pathProgramId,
      runningClassId:item.runningClassId,
    }));
    // Resource batching re-checks surface entitlement; pass the same canonical
    // active-staff proof already required by the outer TOS transport.
    const staffProof=principal.staffMemberId
      ?await new WorkforceStaffMemberAccessProofProvider(db).getProof(principal.staffMemberId):null;
    const permissions=candidates.length
      ?await access.evaluateAnyFeatureResources(principal,surface,featureKeys,resources,staffProof):[];
    const centerPermission=(await access.evaluateAnyFeatureResources(
      principal,surface,featureKeys,[{centerId}],staffProof,
    ))[0]??false;
    if(!centerPermission&&!permissions.some(Boolean)){
      throw new DomainError({code:ErrorCode.AccessPermissionDenied,
        message:"No authorized classroom for the selected Center",
        category:"forbidden",httpStatus:403});
    }
    const visible=day.occurrences.filter((_,index)=>permissions[index]);
    const statuses=await readClassDayStatus(db,centerId,localDate,visible.map(row=>row.runningClassId));
    return ok({...day,
      occurrences:visible.map(row=>({...row,dayStatus:statuses.get(row.runningClassId)})),
      suppressed:day.suppressed.filter((_,index)=>permissions[day.occurrences.length+index]),
    });
  }

  // PAP-1938 / PAP-1934: BO-only scoped planned roster by Center + selected local date.
  // Never convert projected Enrollment/Grace/Manual counts to actual Attendance.
  if(method==="GET"&&path==="classroom/day-headcounts"&&surface==="BO"){
    const centerId=id<"center">(body.centerId),localDate=localDateValue(body.localDate);
    // BO/Center permission checked before any occurrence/student roster is read.
    await permit(access,principal,surface,"session.roster.view",{centerId});
    await permit(access,principal,surface,"student.profile.view",{centerId});
    const day=await new SessionFreeClassroomTodayService(db).projectDay({
      centerId,localDate,asOfEffectiveInstant:new Date().toISOString(),
    });
    const flags=await Promise.all(day.occurrences.map(async item=>{
      const resource={centerId,pathId:item.occurrence.pathProgramId,runningClassId:item.runningClassId};
      try{
        await permit(access,principal,surface,"session.roster.view",resource);
        await permit(access,principal,surface,"student.profile.view",resource);
        return true;
      }catch(error){
        if(error instanceof DomainError&&error.httpStatus===403)return false;
        throw error;
      }
    }));
    const permitted=day.occurrences.filter((_,index)=>flags[index]);
    if(day.occurrences.length&&!permitted.length)
      throw new DomainError({code:ErrorCode.AccessPermissionDenied,
        message:"No authorized classroom headcounts in the selected Center",
        category:"forbidden",httpStatus:403});
    return ok(await new DayStudentHeadcountService(db).project(day,permitted));
  }

  // PAP-1930: search PINO learners across Centers for the authorized class Add flow.
  if(method==="GET"&&path==="classroom/roster-candidates"&&surface==="TOS"){
    const centerId=id<"center">(body.centerId),runningClassId=id<"running_class">(body.runningClassId);
    const actual=await db.prepare("SELECT center_id,path_program_id FROM running_classes WHERE id=?")
      .bind(runningClassId).first<{center_id:string;path_program_id:string}>();
    if(!actual||actual.center_id!==centerId)notFound("Running Class in Center");
    await permit(access,principal,surface,"session.evidence.submit",{
      centerId,pathId:id<"path_program">(actual.path_program_id),runningClassId,
    });
    // PAP-2917: preserve the existing picker unless a caller explicitly requests an occurrence.
    if(body.projection === "PATHWAY_STUDENTS"){
      const localDate=localDateValue(body.localDate);
      if(typeof body.query!=="string"||!body.query.trim()||body.query.length>100)
        invalid("A classroom search name is required");
      const offset=integer(body.offset??0,0);
      if(offset>Number.MAX_SAFE_INTEGER-256)invalid("Invalid directory offset");
      const day=await new SessionFreeClassroomTodayService(db).projectDay({
        centerId,localDate,asOfEffectiveInstant:new Date().toISOString(),
      });
      const lesson=day.occurrences.find(item=>item.runningClassId===runningClassId);
      if(!lesson||lesson.occurrence.pathProgramId!==actual.path_program_id)notFound("Classroom occurrence");
      const present=new Set<string>(lesson.roster.map(member=>member.studentProfileId));
      // SQLite lower() is ASCII-only. Fold in bounded server-side windows. The
      // next offset advances over source rows even when a window has no matches.
      const limit=256;
      const rows=(await db.prepare(
        "SELECT id, person_id, display_name, gender FROM student_profile_identity_view "+
        "WHERE status IN ('ACTIVE','INACTIVE') ORDER BY id LIMIT ? OFFSET ?",
      ).bind(limit+1,offset).all<{
        id:string;person_id:string;display_name:string;gender:"MALE"|"FEMALE"|null;
      }>()).results;
      const candidates=rows.slice(0,limit).map(row=>({
        kind:"STUDENT" as const,studentProfileId:row.id,personId:row.person_id,
        name:row.display_name,gender:row.gender,age:null,
      }));
      const items=classroomDirectory(candidates,candidates.filter(row=>present.has(row.studentProfileId)),body.query);
      return ok({centerId,runningClassId,localDate,items,nextOffset:rows.length>limit?offset+limit:null});
    }
    const query=typeof body.query==="string"?body.query.trim().slice(0,100):"";
    const offset=Number(body.offset??0);
    if(!Number.isSafeInteger(offset)||offset<0||offset>10000)
      throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid roster search offset",category:"validation",httpStatus:400});
    const pageSize=50;
    const rows=(await db.prepare(
      "SELECT s.id,s.display_name,s.status,s.gender,c.display_name AS home_center_name FROM student_profile_identity_view s "+
      "LEFT JOIN student_center_affiliations a ON a.student_profile_id=s.id LEFT JOIN centers c ON c.id=a.center_id "+
      "WHERE instr(lower(s.display_name),lower(?))>0 ORDER BY s.display_name COLLATE NOCASE,s.id LIMIT ? OFFSET ?",
    ).bind(query,pageSize+1,offset).all<{id:string;display_name:string;status:string;gender:"MALE"|"FEMALE"|null;home_center_name:string|null}>()).results;
    return ok({centerId,runningClassId,items:rows.slice(0,pageSize).map(row=>({
      id:row.id,name:row.display_name,canAdd:row.status==="ACTIVE",homeCenterName:row.home_center_name,gender:row.gender,
    })),hasMore:rows.length>pageSize});
  }

  // Persist immediate cross-staff roster inclusion, independently of Attendance,
  // Visit, Diary, Subscription or Mission assignment.
  if(method==="POST"&&path==="classroom/roster-inclusions"&&surface==="TOS"){
    const runningClassId=id<"running_class">(body.runningClassId),
      studentProfileId=id<"student_profile">(body.studentProfileId),
      centerId=id<"center">(body.centerId),
      localDate=localDateValue(body.localDate);
    const classRow=await db.prepare(
      "SELECT center_id,path_program_id FROM running_classes WHERE id=?",
    ).bind(runningClassId).first<{center_id:string;path_program_id:string}>();
    if(!classRow)notFound("Running Class");
    const resource={
      centerId:id<"center">(classRow.center_id),
      pathId:id<"path_program">(classRow.path_program_id),
      runningClassId,
    };
    await permit(access,principal,surface,"session.evidence.submit",resource);
    if(centerId!==resource.centerId)notFound("Running Class in Center");
    const replay=await replayEvidence(request,body);
    return created(await new ClassroomRosterInclusionService(db).add(context,{
      ...replay,centerId,runningClassId,localDate,studentProfileId,
      addedByUserId:principal.userId,
      reason:optionalString(body.reason),
    }));
  }

  // PAP-814: Session-free booking *request* only, never a booked seat,
  // actual attendance, Diary, subscription debit or materialized Session.
  if((method==="GET"&&path==="classroom/booking-requests")
    ||(method==="POST"&&path==="classroom/booking-requests"&&surface==="TOS")){
    const centerId=id<"center">(body.centerId),
      runningClassId=id<"running_class">(body.targetRunningClassId),
      localDate=localDateValue(body.targetLocalDate);
    const actual=await db.prepare("SELECT center_id,path_program_id FROM running_classes WHERE id=?")
      .bind(runningClassId).first<{center_id:string;path_program_id:string}>();
    if(!actual)notFound("Running Class");
    const resource={
      centerId:id<"center">(actual.center_id),
      pathId:id<"path_program">(actual.path_program_id),
      runningClassId,
    };
    await permit(access,principal,surface,
      method==="POST"?"session.evidence.submit":"session.roster.view",resource);
    if(centerId!==resource.centerId)notFound("Running Class in Center");
    const service=new SessionFreeBookingRequestService(db);
    if(method==="GET")return ok(await service.list(centerId,runningClassId,localDate));
    const evidence=await replayEvidence(request,body);
    return created(await service.request(context,{
      ...evidence,centerId,studentProfileId:id<"student_profile">(body.studentProfileId),
      targetRunningClassId:runningClassId,targetLocalDate:localDate,
      sourceRunningClassId:optionalId<"running_class">(body.sourceRunningClassId),
      sourceLocalDate:body.sourceLocalDate==null?null:localDateValue(body.sourceLocalDate),
      basis:string(body.basis) as SessionFreeBookingBasis,
      reason:string(body.reason),requestedByUserId:principal.userId,
    }));
  }

  if(method==="GET"&&path==="open-studio/day"&&surface==="TOS"){const centerId=id<"center">(body.centerId),localDate=localDateValue(body.localDate);await permit(access,principal,surface,"open_studio.manage",{centerId});return ok(await openStudioOperations.day(centerId,localDate));}

  if(method==="GET"&&path==="sessions/day"&&surface==="TOS"){const centerId=id<"center">(body.centerId),localDate=localDateValue(body.localDate);await permit(access,principal,surface,"session.roster.view",{centerId});const rows=(await db.prepare(`SELECT s.id,s.path_program_id,p.display_name path_display_name,s.running_class_id,rc.operational_name,s.learning_space_id,ls.display_name learning_space_display_name,s.local_date,s.scheduled_starts_local,s.scheduled_ends_local,s.status,s.primary_syllabus_id FROM sessions s JOIN path_programs p ON p.id=s.path_program_id LEFT JOIN running_classes rc ON rc.id=s.running_class_id LEFT JOIN learning_spaces ls ON ls.id=s.learning_space_id WHERE s.center_id=? AND s.local_date=? AND s.status<>'CANCELLED' ORDER BY s.scheduled_starts_at,s.id LIMIT 100`).bind(centerId,localDate).all<{id:string;path_program_id:string;path_display_name:string;running_class_id:string|null;operational_name:string|null;learning_space_id:string|null;learning_space_display_name:string|null;local_date:string;scheduled_starts_local:string;scheduled_ends_local:string;status:string;primary_syllabus_id:string|null}>()).results;return ok({centerId,localDate,sessions:rows.map(row=>({id:parseCanonicalId<"session">(row.id),pathProgramId:parseCanonicalId<"path_program">(row.path_program_id),pathDisplayName:row.path_display_name,runningClassId:row.running_class_id?parseCanonicalId<"running_class">(row.running_class_id):null,operationalName:row.operational_name,learningSpaceId:row.learning_space_id?parseCanonicalId<"learning_space">(row.learning_space_id):null,learningSpaceDisplayName:row.learning_space_display_name,localDate:row.local_date,scheduledStartsLocal:row.scheduled_starts_local,scheduledEndsLocal:row.scheduled_ends_local,status:row.status,primarySyllabusId:row.primary_syllabus_id?parseCanonicalId<"syllabus">(row.primary_syllabus_id):null}))});}

  if(method==="GET"&&path==="sessions"&&surface==="BO"){
    const permissions=["session.roster.view","session.learning_owner.manage","billing.manage"] as const;
    await access.authorizeSurfaceEntry(principal,"BO");
    await authorizeAnyFeatureEntry(access,principal,permissions);
    const visible=[] as Array<{id:CanonicalId<"session">;centerId:CanonicalId<"center">;runningClassId:CanonicalId<"running_class">|null;pathProgramId:CanonicalId<"path_program">;syllabusId:CanonicalId<"syllabus">|null;localDate:string;startsAt:string;endsAt:string;timeZone:string;status:string;version:number}>;
    const pageSize=100,limit=100;let offset=0;
    while(visible.length<limit){
      const rows=(await db.prepare(`SELECT id,center_id,path_program_id,running_class_id,primary_syllabus_id,local_date,scheduled_starts_at,scheduled_ends_at,time_zone,status,version FROM sessions WHERE status='SCHEDULED' ORDER BY scheduled_starts_at,id LIMIT ? OFFSET ?`).bind(pageSize,offset).all<{id:string;center_id:string;path_program_id:string;running_class_id:string|null;primary_syllabus_id:string|null;local_date:string;scheduled_starts_at:string;scheduled_ends_at:string;time_zone:string;status:string;version:number}>()).results;
      if(rows.length===0)break;
      const resources=rows.map(row=>({centerId:parseCanonicalId<"center">(row.center_id),pathId:parseCanonicalId<"path_program">(row.path_program_id),...(row.running_class_id?{runningClassId:parseCanonicalId<"running_class">(row.running_class_id)}:{})}) satisfies AccessResourceContext);
      const authorized=await access.evaluateAnyFeatureResources(principal,"BO",permissions,resources);
      for(let index=0;index<rows.length;index++){
        if(!authorized[index])continue;const row=rows[index]!,resource=resources[index]!;
        visible.push({id:parseCanonicalId<"session">(row.id),centerId:resource.centerId,runningClassId:row.running_class_id?parseCanonicalId<"running_class">(row.running_class_id):null,pathProgramId:resource.pathId,syllabusId:row.primary_syllabus_id?parseCanonicalId<"syllabus">(row.primary_syllabus_id):null,localDate:row.local_date,startsAt:row.scheduled_starts_at,endsAt:row.scheduled_ends_at,timeZone:row.time_zone,status:row.status,version:row.version});
        if(visible.length===limit)break;
      }
      offset+=rows.length;if(rows.length<pageSize)break;
    }
    return ok(visible);
  }

  const roster=/^sessions\/([0-9a-f-]{36})\/roster$/.exec(path);
  if(method==="GET"&&roster){const session=await required(await sessions.get(id<"session">(roster[1]!)),"Session"),resource=sessionResource(session);await permit(access,principal,surface,"session.roster.view",resource);return ok(await rosters.project(session.id));}

  const learningOptions=/^sessions\/([0-9a-f-]{36})\/learning-options$/.exec(path);
  if(method==="GET"&&learningOptions&&surface==="TOS"){const session=await required(await sessions.get(id<"session">(learningOptions[1]!)),"Session"),resource=sessionResource(session);await permit(access,principal,surface,"session.evidence.submit",resource);const learningSyllabusVersion=session.learningSyllabusVersionId?await sharedSyllabi.publishedVersion(session.learningSyllabusVersionId):null;if(session.learningSyllabusVersionId&&!learningSyllabusVersion)throw new DomainError({code:ErrorCode.SessionSyllabusVersionUnavailable,message:"Session exact Learning Syllabus version is unavailable",category:"infrastructure",httpStatus:503,retryable:true});const rows=(await db.prepare(`SELECT id,title,publication_status FROM syllabi WHERE path_program_id=? AND publication_status<>'ARCHIVED' ORDER BY sort_order,title,id LIMIT 200`).bind(session.pathProgramId).all<{id:string;title:string;publication_status:string}>()).results;return ok({sessionId:session.id,pathProgramId:session.pathProgramId,learningSyllabusVersionId:session.learningSyllabusVersionId,learningSyllabusVersion:learningSyllabusVersion?{id:learningSyllabusVersion.id,syllabusId:learningSyllabusVersion.syllabusId,versionNumber:learningSyllabusVersion.versionNumber,state:learningSyllabusVersion.state,title:learningSyllabusVersion.title,shortDescription:learningSyllabusVersion.shortDescription,publicDescription:learningSyllabusVersion.publicDescription,tags:learningSyllabusVersion.tags,thumbnailMediaId:learningSyllabusVersion.thumbnailMediaId,coverMediaId:learningSyllabusVersion.coverMediaId}:null,primarySyllabusId:session.primarySyllabusId,syllabi:rows.map(row=>({id:parseCanonicalId<"syllabus">(row.id),title:row.title,publicationStatus:row.publication_status}))});}

  const learningOwner=/^sessions\/([0-9a-f-]{36})\/learning-owner$/.exec(path);
  if(learningOwner&&method==="GET"){const session=await required(await sessions.get(id<"session">(learningOwner[1]!)),"Session"),resource=sessionResource(session);await permit(access,principal,surface,surface==="BO"?"session.learning_owner.manage":"session.evidence.submit",resource);return ok({sessionId:session.id,owner:await learningOwners.get(session.id)});}
  if(learningOwner&&method==="POST"&&surface==="BO"){const session=await required(await sessions.get(id<"session">(learningOwner[1]!)),"Session"),resource=sessionResource(session);await permit(access,principal,surface,"session.learning_owner.manage",resource);const replay=await replayEvidence(request,body);return ok(await learningOwners.assign(context,session.id,{...replay,staffMemberId:id<"staff_member">(body.staffMemberId),actorUserId:principal.userId,...(body.expectedVersion===undefined?{}:{expectedVersion:integer(body.expectedVersion,1)}),reason:optionalString(body.reason)}));}

  const studentContext=/^sessions\/([0-9a-f-]{36})\/students\/([0-9a-f-]{36})\/(learning-history|piano-history)$/.exec(path);
  if(method==="GET"&&studentContext){const session=await required(await sessions.get(id<"session">(studentContext[1]!)),"Session"),studentId=id<"student_profile">(studentContext[2]!);await required(await students.get(studentId),"Student Profile");await permit(access,principal,surface,"student.profile.view",sessionResource(session));const rosterProjection=await rosters.project(session.id);if(!rosterProjection.entries.some(entry=>entry.studentProfileId===studentId))notFound("Session roster Student");if(studentContext[3]==="piano-history")return ok(await piano.learningHistory(studentId));return ok(await learningHistory(db,studentId,body.includeHistorical===true));}

  const visitOpen=/^students\/([0-9a-f-]{36})\/visits\/open$/.exec(path);
  if(method==="GET"&&visitOpen&&surface==="TOS"){const studentId=id<"student_profile">(visitOpen[1]!),centerId=id<"center">(body.centerId);await required(await students.get(studentId),"Student Profile");await permit(access,principal,surface,"student.arrival.manage",{centerId});return ok(await visits.getOpen(studentId,centerId));}
  if(method==="POST"&&visitOpen&&surface==="TOS"){const studentId=id<"student_profile">(visitOpen[1]!),centerId=id<"center">(body.centerId);await required(await students.get(studentId),"Student Profile");await permit(access,principal,surface,"student.arrival.manage",{centerId});const accepted=await visits.checkInStudent(context,{studentProfileId:studentId,centerId,checkedInAt:string(body.checkedInAt),recordedByUserId:principal.userId,reason:optionalString(body.reason),sourceRegistrationId:optionalId<"registration">(body.sourceRegistrationId)});onVisit?.(accepted.id,centerId);return created(accepted);}
  const visit=/^visits\/([0-9a-f-]{36})\/(check-out|correct)$/.exec(path);
  if(method==="POST"&&visit&&surface==="TOS"){const visitId=id<"student_visit">(visit[1]!),current=await required(await visits.get(visitId),"Student Visit"),resource={centerId:current.centerId};await permit(access,principal,surface,"student.arrival.manage",resource);if(visit[2]==="check-out")return ok(await visits.checkOutStudent(context,{studentProfileId:current.studentProfileId,centerId:current.centerId,checkedOutAt:string(body.checkedOutAt),checkedOutByUserId:principal.userId,reason:string(body.reason),expectedVersion:integer(body.expectedVersion,1)}));return ok(await visits.correctVisit(context,visitId,{expectedVersion:integer(body.expectedVersion,1),checkedInAt:string(body.checkedInAt),checkedOutAt:optionalString(body.checkedOutAt),checkInReason:optionalString(body.checkInReason),checkoutReason:optionalString(body.checkoutReason),correctedByUserId:principal.userId,reason:string(body.reason)}));}

  const arrival=/^registrations\/([0-9a-f-]{36})\/arrival$/.exec(path);
  if(method==="POST"&&arrival&&surface==="TOS"){const registrationId=id<"registration">(arrival[1]!),registration=await required(await registrations.get(registrationId),"Registration"),session=await required(await sessions.get(registration.sessionId),"Session");await permit(access,principal,surface,"student.arrival.manage",sessionResource(session));return ok(await registrations.recordArrival(context,registrationId,{expectedVersion:integer(body.expectedVersion,1),arrivedAt:string(body.arrivedAt)}));}

  if(method==="POST"&&path==="participation/settle"&&surface==="TOS"){
    const session=await required(await sessions.get(id<"session">(body.sessionId)),"Session");
    const resource=sessionResource(session);
    await permit(access,principal,surface,"session.participation.manage",resource);
    await permit(access,principal,surface,"session.attendance.submit",resource);
    const status=attendanceStatus(body.attendanceStatus);
    if(status==="PRESENT")await permit(access,principal,surface,"session.evidence.submit",resource);
    const replay=await replayEvidence(request,body);
    const basis=participationBasis(body.basis);
    const canonicalBody=await canonicalSettlementBody(db,body,basis);
    const settlement=settlementInput(canonicalBody,replay,principal.userId,basis,status);
    const contractualSettlements=new ParticipationSettlementService(db,undefined,await readSubscriptionUnitWriteMode(db,context.environment));
    if(status==="PRESENT"){
      const diary=await canonicalDiaryInput(body.diary,session.id,learningOwners,staff);

      return created(await contractualSettlements.settleWithDiary(context,{...settlement,attendanceStatus:"PRESENT",diary}));
    }
    return created(await contractualSettlements.settle(context,{...settlement,attendanceStatus:"ABSENT"}));
  }

  const attendance=/^attendances\/([0-9a-f-]{36})\/correct$/.exec(path);
  if(method==="POST"&&attendance&&surface==="TOS"){const attendanceId=id<"attendance">(attendance[1]!),current=await required(await settlements.getAttendance(attendanceId),"Attendance"),participation=await required(await settlements.getParticipation(current.sessionParticipationId),"Session Participation"),session=await required(await sessions.get(participation.sessionId),"Session"),resource=sessionResource(session),status=attendanceStatus(body.status),replay=await replayEvidence(request,body);await permit(access,principal,surface,"session.attendance.submit",resource);if(status!==current.status){await permit(access,principal,surface,"session.evidence.submit",resource);if(status==="PRESENT"){const diary=await canonicalDiaryInput(body.diary,session.id,learningOwners,staff);return ok(await settlements.correctAttendanceOutcome(context,attendanceId,{...replay,status,expectedAttendanceVersion:integer(body.expectedAttendanceVersion,1),...(body.expectedDiaryVersion===undefined?{}:{expectedDiaryVersion:integer(body.expectedDiaryVersion,1)}),diary,...attendanceMetadata(body),correctedByUserId:principal.userId,reason:string(body.reason)}));}return ok(await settlements.correctAttendanceOutcome(context,attendanceId,{...replay,status,expectedAttendanceVersion:integer(body.expectedAttendanceVersion,1),expectedDiaryVersion:integer(body.expectedDiaryVersion,1),...attendanceMetadata(body),correctedByUserId:principal.userId,reason:string(body.reason)}));}return ok(await settlements.correctAttendance(context,attendanceId,{...replay,expectedVersion:integer(body.expectedAttendanceVersion,1),status,...attendanceMetadata(body),correctedByUserId:principal.userId,reason:string(body.reason)}));}

  const diary=/^diaries\/([0-9a-f-]{36})\/correct$/.exec(path);
  if(method==="POST"&&diary&&surface==="TOS"){const diaryId=id<"classroom_diary">(diary[1]!),current=await required(await diaries.get(diaryId),"Classroom Diary"),participation=await required(await settlements.getParticipation(current.sessionParticipationId),"Session Participation"),session=await required(await sessions.get(participation.sessionId),"Session"),resource=sessionResource(session),evidence=await canonicalDiaryInput(body,session.id,learningOwners,staff);await permit(access,principal,surface,"session.evidence.submit",resource);return ok(await diaries.correct(context,diaryId,{...evidence,expectedVersion:integer(body.expectedVersion,1),correctedByUserId:principal.userId,reason:string(body.reason)}));}

  const promotion=/^registrations\/([0-9a-f-]{36})\/first-present$/.exec(path);
  if(method==="POST"&&promotion&&surface==="TOS"){const registrationId=id<"registration">(promotion[1]!),registration=await required(await registrations.get(registrationId),"Registration"),session=await required(await sessions.get(registration.sessionId),"Session"),resource=sessionResource(session);for(const permission of ["student.arrival.manage","session.participation.manage","session.attendance.submit","session.evidence.submit"])await permit(access,principal,surface,permission,resource);const diary=await canonicalDiaryInput(body.diary,session.id,learningOwners,staff);const replay=await replayEvidence(request,body);return created(await promotions.promote(context,{...replay,registrationId,resolution:resolution(body),recordedAt:string(body.recordedAt),recordedByUserId:principal.userId,witnessedCheckInAt:optionalString(body.witnessedCheckInAt),checkInRecordedByUserId:principal.userId,checkInReason:optionalString(body.checkInReason),diary}));}

  const noShow=/^registrations\/([0-9a-f-]{36})\/(no-show|void-no-show)$/.exec(path);
  if(method==="POST"&&noShow&&surface==="TOS"){const registrationId=id<"registration">(noShow[1]!),registration=await required(await registrations.get(registrationId),"Registration"),session=await required(await sessions.get(registration.sessionId),"Session"),resource=sessionResource(session),claimId=await claimForRegistration(db,registrationId),replay=await replayEvidence(request,body);await permit(access,principal,surface,"session.attendance.submit",resource);if(claimId)await permit(access,principal,surface,"open_studio.manage",resource);if(noShow[2]==="void-no-show")return ok(await registrations.voidNoShow(context,registrationId,{...replay,expectedVersion:integer(body.expectedVersion,1),voidedAt:string(body.voidedAt),voidedByUserId:principal.userId,reason:string(body.reason)}));if(claimId)return ok(await openStudio.recordRegistrationNoShow(context,claimId,{...replay,recordedAt:string(body.recordedAt),recordedByUserId:principal.userId,reason:string(body.reason)}));return ok(await registrations.recordNoShow(context,registrationId,{...replay,expectedVersion:integer(body.expectedVersion,1),recordedAt:string(body.recordedAt),recordedByUserId:principal.userId,reason:string(body.reason)}));}

  const claim=/^open-studio\/claims\/([0-9a-f-]{36})\/(outcome|registration-present|cancel|summary)$/.exec(path);
  if(claim&&(surface==="TOS"||["cancel","summary"].includes(claim[2]!))){const claimId=id<"open_studio_pass_claim">(claim[1]!),summary=await openStudio.getClaimSettlementSummary(claimId),session=await required(await sessions.get(summary.reservation.sessionId),"Session"),resource=sessionResource(session),action=claim[2]!;await permit(access,principal,surface,"open_studio.manage",resource);if(method==="GET"&&action==="summary")return ok(summary);if(method==="POST"&&action==="cancel"){const replay=await replayEvidence(request,body);return ok(await openStudio.cancelReservation(context,claimId,{...replay,actorUserId:principal.userId,reason:string(body.reason),effectiveAt:string(body.effectiveAt)}));}if(method==="POST"&&action==="outcome"&&surface==="TOS"){await permit(access,principal,surface,"session.participation.manage",resource);await permit(access,principal,surface,"session.attendance.submit",resource);const status=attendanceStatus(body.attendanceStatus),replay=await replayEvidence(request,body);if(status==="PRESENT"){await permit(access,principal,surface,"session.evidence.submit",resource);const diary=await canonicalDiaryInput(body.diary,session.id,learningOwners,staff);return ok(await openStudio.settleOwnerOutcome(context,claimId,{...replay,attendanceStatus:status,recordedAt:string(body.recordedAt),recordedByUserId:principal.userId,diary,...attendanceMetadata(body)}));}return ok(await openStudio.settleOwnerOutcome(context,claimId,{...replay,attendanceStatus:status,recordedAt:string(body.recordedAt),recordedByUserId:principal.userId,...attendanceMetadata(body)}));}if(method==="POST"&&action==="registration-present"&&surface==="TOS"){for(const permission of ["student.arrival.manage","session.participation.manage","session.attendance.submit","session.evidence.submit"])await permit(access,principal,surface,permission,resource);const diary=await canonicalDiaryInput(body.diary,session.id,learningOwners,staff);const replay=await replayEvidence(request,body);return ok(await openStudio.settleRegistrationPresent(context,claimId,{...replay,registrationId:id<"registration">(summary.reservation.id),resolution:resolution(body),recordedAt:string(body.recordedAt),recordedByUserId:principal.userId,witnessedCheckInAt:optionalString(body.witnessedCheckInAt),checkInRecordedByUserId:principal.userId,checkInReason:optionalString(body.checkInReason),diary}));}}

  if(method==="POST"&&path==="piano/progress"&&surface==="TOS"){const item=await required(await catalog.getItem(id<"piano_repertoire_item">(body.pianoRepertoireItemId)),"Piano Repertoire Item");await permit(access,principal,surface,"session.evidence.submit",{pathId:item.pathProgramId});const replay=await replayEvidence(request,body);return created(await piano.startRepertoireProgress(context,{...replay,studentProfileId:id<"student_profile">(body.studentProfileId),pianoRepertoireItemId:item.id,startedAt:string(body.startedAt)}));}
  const progressRead=/^piano\/progress\/([0-9a-f-]{36})$/.exec(path);
  if(method==="GET"&&progressRead){const progressId=id<"student_repertoire_progress">(progressRead[1]!),current=await required(await piano.get(progressId),"Student Repertoire Progress"),item=await required(await catalog.getItem(current.pianoRepertoireItemId),"Piano Repertoire Item");await permit(access,principal,surface,"student.profile.view",{pathId:item.pathProgramId});return ok({progress:current,repertoireItem:item,achievements:(await db.prepare(`SELECT * FROM piano_milestone_achievements WHERE student_repertoire_progress_id=? ORDER BY achieved_at,id LIMIT 200`).bind(progressId).all()).results});}
  const progress=/^piano\/progress\/([0-9a-f-]{36})\/(resume|stop|achievements)$/.exec(path);
  if(method==="POST"&&progress&&surface==="TOS"){const progressId=id<"student_repertoire_progress">(progress[1]!),current=await required(await piano.get(progressId),"Student Repertoire Progress"),item=await required(await catalog.getItem(current.pianoRepertoireItemId),"Piano Repertoire Item");await permit(access,principal,surface,"session.evidence.submit",{pathId:item.pathProgramId});const staffId=id<"staff_member">(progress[2]==="achievements"?body.assessedByStaffId:body.staffMemberId);await activeStaff(staff,staffId);if(progress[2]==="resume")return ok(await piano.resumeRepertoireProgress(context,progressId,{resumedAt:string(body.resumedAt),resumedByStaffId:staffId,reason:string(body.reason),expectedVersion:integer(body.expectedVersion,1)}));if(progress[2]==="stop")return ok(await piano.stopRepertoireProgress(context,progressId,{stoppedAt:string(body.stoppedAt),stoppedByStaffId:staffId,reason:string(body.reason),expectedVersion:integer(body.expectedVersion,1)}));const replay=await replayEvidence(request,body);return created(await piano.achieveMilestone(context,{...replay,studentRepertoireProgressId:progressId,progressionMilestoneId:id<"piano_progression_milestone">(body.progressionMilestoneId),achievedAt:string(body.achievedAt),assessedByStaffId:staffId,sourceSessionId:optionalId<"session">(body.sourceSessionId),sourceClassroomDiaryId:optionalId<"classroom_diary">(body.sourceClassroomDiaryId),assessmentNote:optionalString(body.assessmentNote)}));}
  const achievement=/^piano\/achievements\/([0-9a-f-]{36})\/void$/.exec(path);
  if(method==="POST"&&achievement&&surface==="TOS"){const achievementId=id<"piano_milestone_achievement">(achievement[1]!),staffId=id<"staff_member">(body.voidedByStaffId);await activeStaff(staff,staffId);const source=await achievementResource(db,achievementId);await permit(access,principal,surface,"session.evidence.submit",source);const replay=await replayEvidence(request,body);return ok(await piano.voidMilestoneAchievement(context,{...replay,achievementId,voidedAt:string(body.voidedAt),voidedByStaffId:staffId,reason:string(body.reason)}));}
  return null;
}

async function permit(access:AccessService,principal:AccessPrincipal,surface:TeamSurface,permission:string,resource:AccessResourceContext){if(surface==="BO")await access.authorizeSurface(principal,surface,resource);await access.authorize(principal,permission,resource);}
async function authorizeAnyFeatureEntry(access:AccessService,principal:AccessPrincipal,permissions:readonly string[]){for(const permission of permissions){try{await access.authorizeFeatureEntry(principal,permission);return;}catch(error){if(!(error instanceof DomainError&&error.httpStatus===403))throw error;}}throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"This action is not permitted",category:"forbidden",httpStatus:403,details:{permissionKeys:permissions}});}
function sessionResource(value:{centerId:CanonicalId<"center">;pathProgramId:CanonicalId<"path_program">;runningClassId:CanonicalId<"running_class">|null}):AccessResourceContext{return{centerId:value.centerId,pathId:value.pathProgramId,...(value.runningClassId?{runningClassId:value.runningClassId}:{})};}
async function canonicalSettlementBody(db:D1Database,body:Record<string,unknown>,basis:ParticipationBasis):Promise<Record<string,unknown>>{if(basis!=="RECURRING")return body;const enrollmentId=id<"enrollment">(body.enrollmentId),row=await db.prepare(`SELECT subscription_id FROM enrollments WHERE id=?`).bind(enrollmentId).first<{subscription_id:string}>();if(!row)notFound("Enrollment");const subscriptionId=parseCanonicalId<"subscription">(row.subscription_id);if(body.subscriptionId!==undefined&&id<"subscription">(body.subscriptionId)!==subscriptionId)invalid("Recurring Subscription does not match Enrollment");return{...body,enrollmentId,subscriptionId};}
function settlementInput(body:Record<string,unknown>,replay:{idempotencyKeyHash:string;requestFingerprint:string},actor:CanonicalId<"access_user">,basis:ParticipationBasis,status:AttendanceStatus):SettlementInput{return{...replay,studentProfileId:id<"student_profile">(body.studentProfileId),sessionId:id<"session">(body.sessionId),basis,attendanceStatus:status,recordedAt:string(body.recordedAt),recordedByUserId:actor,subscriptionId:optionalId<"subscription">(body.subscriptionId),enrollmentId:optionalId<"enrollment">(body.enrollmentId),bookingId:optionalId<"booking">(body.bookingId),registrationId:optionalId<"registration">(body.registrationId),renewalGraceAuthorizationId:optionalId<"renewal_grace_authorization">(body.renewalGraceAuthorizationId),sourceAttendanceId:optionalId<"attendance">(body.sourceAttendanceId),sourceSessionId:optionalId<"session">(body.sourceSessionId),...(basis==="AUTHORIZED_EXCEPTION"?{authorizedByUserId:actor,authorizationReason:string(body.authorizationReason),authorizedConsequence:authorizedConsequence(body.authorizedConsequence)}:{}),...attendanceMetadata(body)};}
async function canonicalDiaryInput(value:unknown,sessionId:CanonicalId<"session">,owners:SessionLearningOwnerService,staff:StaffMemberService):Promise<DiaryInput>{const body=objectBody(value),owner=await owners.get(sessionId);if(!owner)throw new DomainError({code:ErrorCode.LearningOwnerNotAssigned,message:"Session Learning Owner is not assigned",category:"conflict",httpStatus:409});await activeStaff(staff,owner.staffMemberId);if(body.learningOwnerStaffId!==undefined&&id<"staff_member">(body.learningOwnerStaffId)!==owner.staffMemberId)throw new DomainError({code:ErrorCode.LearningOwnerConflict,message:"Caller Learning Owner does not match the canonical Session Learning Owner",category:"conflict",httpStatus:409});return{syllabusId:id<"syllabus">(body.syllabusId),learningOwnerStaffId:owner.staffMemberId,learningNote:optionalString(body.learningNote),observation:optionalString(body.observation)};}
function resolution(body:Record<string,unknown>):{mode:"CREATE_NEW_STUDENT"}|{mode:"LINK_EXISTING_STUDENT";studentProfileId:CanonicalId<"student_profile">;establishPrimaryGuardian?:boolean}{if(body.resolutionMode==="CREATE_NEW_STUDENT")return{mode:"CREATE_NEW_STUDENT"};if(body.resolutionMode==="LINK_EXISTING_STUDENT")return{mode:"LINK_EXISTING_STUDENT",studentProfileId:id<"student_profile">(body.studentProfileId),...(body.establishPrimaryGuardian===undefined?{}:{establishPrimaryGuardian:boolean(body.establishPrimaryGuardian)})};invalid("Resolution mode is invalid");}
function attendanceMetadata(body:Record<string,unknown>){return{...(body.late===undefined?{}:{late:boolean(body.late)}),lateDetail:optionalString(body.lateDetail),...(body.leftEarly===undefined?{}:{leftEarly:boolean(body.leftEarly)}),leftEarlyDetail:optionalString(body.leftEarlyDetail),note:optionalString(body.note)};}
async function learningHistory(db:D1Database,studentId:CanonicalId<"student_profile">,includeHistorical:boolean){const diaryJoin=includeHistorical?"LEFT JOIN classroom_diaries d ON d.session_participation_id=p.id":"LEFT JOIN classroom_diaries d ON d.session_participation_id=p.id AND d.record_state='ACTIVE'",participations=await db.prepare(`SELECT p.*,a.id attendance_id,a.status attendance_status,a.late,a.late_detail,a.left_early,a.left_early_detail,a.note attendance_note,a.recorded_at,a.version attendance_version,d.id diary_id,d.syllabus_id,d.learning_owner_staff_id,d.learning_note,d.observation,d.record_state,d.state_changed_at,d.state_changed_by_user_id,d.state_change_reason,d.version diary_version FROM session_participations p JOIN attendance_records a ON a.session_participation_id=p.id ${diaryJoin} WHERE p.student_profile_id=? ORDER BY a.recorded_at DESC,p.id LIMIT 200`).bind(studentId).all();const visits=await db.prepare(`SELECT * FROM student_visits WHERE student_profile_id=? ORDER BY checked_in_at DESC,id LIMIT 100`).bind(studentId).all();return{view:includeHistorical?"HISTORICAL":"CURRENT",participations:participations.results,visits:visits.results};}
async function claimForRegistration(db:D1Database,registrationId:CanonicalId<"registration">){const row=await db.prepare(`SELECT id FROM open_studio_pass_claims WHERE registration_id=?`).bind(registrationId).first<{id:string}>();return row?parseCanonicalId<"open_studio_pass_claim">(row.id):null;}
async function achievementResource(db:D1Database,achievementId:CanonicalId<"piano_milestone_achievement">):Promise<AccessResourceContext>{const row=await db.prepare(`SELECT i.path_program_id FROM piano_milestone_achievements a JOIN student_repertoire_progress p ON p.id=a.student_repertoire_progress_id JOIN piano_repertoire_items i ON i.id=p.piano_repertoire_item_id WHERE a.id=?`).bind(achievementId).first<{path_program_id:string}>();if(!row)notFound("Piano Milestone Achievement");return{pathId:parseCanonicalId<"path_program">(row.path_program_id)};}
async function activeStaff(service:StaffMemberService,id:CanonicalId<"staff_member">){await service.requireStatus(id,"active");}
async function replayEvidence(request:DayOfLearningRequest,body:Record<string,unknown>){const key=request.idempotencyKey;if(typeof key!=="string"||!key.trim())invalid("Idempotency-Key is required");return{idempotencyKeyHash:await sha256(key.trim()),requestFingerprint:await sha256(JSON.stringify({method:request.method.toUpperCase(),path:request.path.replace(/^\/+|\/+$/g,""),body}))};}
async function sha256(value:string){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function string(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function localDateValue(value:unknown):string{const result=string(value);if(!/^\d{4}-\d{2}-\d{2}$/.test(result))invalid("Local date is invalid");return result;}
function optionalString(value:unknown):string|null{if(value===undefined||value===null)return null;return string(value);}
function integer(value:unknown,min:number):number{if(!Number.isSafeInteger(value)||Number(value)<min)invalid("Integer field is invalid");return Number(value);}
function boolean(value:unknown):boolean{if(typeof value!=="boolean")invalid("Boolean field is invalid");return value;}
function id<T extends string>(value:unknown):CanonicalId<T>{
  const raw=string(value);
  try{return parseCanonicalId<T>(raw);}catch{invalid("Canonical ID must be a lowercase UUIDv7 string");}
}
function optionalId<T extends string>(value:unknown):CanonicalId<T>|null{return value===undefined||value===null?null:id<T>(value);}
function attendanceStatus(value:unknown):AttendanceStatus{if(value!=="PRESENT"&&value!=="ABSENT")invalid("Attendance status is invalid");return value;}
function participationBasis(value:unknown):ParticipationBasis{if(!["RECURRING","EXPLORE","MAKE_UP","PAID_EXTRA","CAMPAIGN_EVENT","AUTHORIZED_EXCEPTION","OCCURRENCE_SWAP","ADVANCE_UNIT","RENEWAL_GRACE"].includes(String(value)))invalid("Participation basis is invalid");return value as ParticipationBasis;}
function authorizedConsequence(value:unknown):Exclude<CommercialConsequence,"DEFERRED_RENEWAL_GRACE">{if(value!=="CONSUME_SERVICE_UNIT"&&value!=="NO_SERVICE_UNIT")invalid("Authorized-exception consequence is invalid");return value;}
function ok(data:unknown):DayOfLearningResult{return{status:200,body:{data}};}function created(data:unknown):DayOfLearningResult{return{status:201,body:{data}};}
function required<T>(value:T|null,subject:string):Promise<T>{if(value===null)notFound(subject);return Promise.resolve(value);}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound(subject:string):never{throw new DomainError({code:ErrorCode.NotFound,message:`${subject} was not found`,category:"not_found",httpStatus:404});}
