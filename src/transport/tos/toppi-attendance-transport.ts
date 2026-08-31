import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { CenterService } from "../../modules/center/application/center-service";
import { D1CenterRepository } from "../../modules/center/infrastructure/d1/center-repository";
import { D1CenterHouseClosureReader } from "../../modules/delivery/application/center-house-closure-reader";
import { IdentityToppiLearnerEligibilityReader } from "../../modules/identity/application/toppi-learner-eligibility-reader";
import { D1ToppiEnrollmentRepository } from "../../modules/toppi/infrastructure/d1/toppi-enrollment-repository";
import { ToppiSessionService } from "../../modules/toppi/application/toppi-session-service";
import { D1ToppiSessionRepository } from "../../modules/toppi/infrastructure/d1/toppi-session-repository";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../command-replay-evidence";
import type { DayOfLearningRequest } from "./day-of-learning-transport";

export interface ToppiDayOfResult { status:number;body:{data:unknown} }

export async function dispatchToppiAttendanceTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:DayOfLearningRequest):Promise<ToppiDayOfResult|null>{
  const method=request.method.toUpperCase(),path=request.path.replace(/^\/+|\/+$/g,""),body=objectBody(request.body),db=env.DB;
  if(!path.startsWith("toppi/"))return null;
  const repository=new D1ToppiSessionRepository(db);
  const service=new ToppiSessionService(repository,new D1ToppiEnrollmentRepository(db),new IdentityToppiLearnerEligibilityReader(db),new CenterService(new D1CenterRepository(db)),new D1CenterHouseClosureReader(db));

  if(method==="GET"&&path==="toppi/sessions/day"){
    const centerId=id<"center">(body.centerId),localDate=string(body.localDate);
    await access.authorize(principal,"toppi.attendance.view",{centerId});
    return ok({centerId,localDate,sessions:await service.listDay(centerId,localDate)});
  }
  if(method==="POST"&&path==="toppi/sessions/materialize-day"){
    const centerId=id<"center">(body.centerId),localDate=string(body.localDate);
    await access.authorize(principal,"toppi.attendance.manage",{centerId});
    const replay=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
    const sessions=await service.materializeDay(context,{...replay,actorUserId:principal.userId,centerId},localDate);
    return created({centerId,localDate,sessions});
  }
  const roster=/^toppi\/sessions\/([0-9a-f-]{36})\/roster$/.exec(path);
  if(method==="GET"&&roster){
    const session=await service.getSession(parseCanonicalId<"toppi_session">(roster[1]!));
    await access.authorize(principal,"toppi.attendance.view",{centerId:session.centerId});
    return ok(await service.roster(session.id));
  }
  const attendance=/^toppi\/sessions\/([0-9a-f-]{36})\/attendance$/.exec(path);
  if(method==="POST"&&attendance){
    const session=await service.getSession(parseCanonicalId<"toppi_session">(attendance[1]!));
    await access.authorize(principal,"toppi.attendance.manage",{centerId:session.centerId});
    const replay=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
    return created(await service.recordAttendance(context,{...replay,actorUserId:principal.userId,sessionId:session.id,enrollmentId:id<"toppi_enrollment">(body.enrollmentId),outcome:outcome(body.outcome),recordedAt:string(body.recordedAt)}));
  }
  const correction=/^toppi\/attendance\/([0-9a-f-]{36})\/correct$/.exec(path);
  if(method==="POST"&&correction){
    const attendanceId=parseCanonicalId<"toppi_attendance">(correction[1]!),current=await service.getAttendance(attendanceId),session=await service.getSession(current.sessionId);
    await access.authorize(principal,"toppi.attendance.manage",{centerId:session.centerId});
    const replay=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
    return ok(await service.correctAttendance(context,{...replay,actorUserId:principal.userId,attendanceId,expectedVersion:integer(body.expectedVersion),outcome:outcome(body.outcome),reason:string(body.reason)}));
  }
  return null;
}

function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function string(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function integer(value:unknown):number{if(!Number.isSafeInteger(value)||Number(value)<1)invalid("Required integer is invalid");return Number(value);}
function id<T extends string>(value:unknown):CanonicalId<T>{return parseCanonicalId<T>(string(value));}
function outcome(value:unknown):"PRESENT"|"ABSENT"{if(value!=="PRESENT"&&value!=="ABSENT")invalid("Toppi Attendance outcome is invalid");return value;}
function ok(data:unknown):ToppiDayOfResult{return{status:200,body:{data}};}
function created(data:unknown):ToppiDayOfResult{return{status:201,body:{data}};}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
