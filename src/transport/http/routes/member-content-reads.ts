import type {RequestContext} from "../../../app/request-context";
import {PianoCatalogService} from "../../../modules/catalog/application/piano-catalog-service";
import {PathProgramService} from "../../../modules/catalog/application/path-program-service";
import {SyllabusService} from "../../../modules/catalog/application/syllabus-service";
import {ParentAuthService} from "../../../modules/identity/application/parent-auth-service";
import {ParentStudentAccessService} from "../../../modules/identity/application/parent-student-access-service";
import type {AccessibleStudentSummary} from "../../../modules/identity/domain/parent-auth";
import type {StudentProfileId} from "../../../modules/identity/domain/student-profile";
import {PianoProgressService} from "../../../modules/learning-progress/application/piano-progress-service";
import {HouseMembershipService} from "../../../modules/membership/application/house-membership-service";
import {MemberContentMembershipReader} from "../../../modules/membership/application/member-content-membership-reader";
import {MemberContentAuthorityService} from "../../../modules/member-content/application/member-content-authority-service";
import {MemberContentReadService} from "../../../modules/member-content/application/member-content-read-service";
import {PianoContentAccessService} from "../../../modules/member-content/application/piano-content-access-service";
import {OpenStudioMemberPassReader} from "../../../modules/open-studio/application/open-studio-member-pass-reader";
import {PolicyResolver} from "../../../modules/policy-center/application/policy-resolver";
import {PianoPracticeService} from "../../../modules/piano-practice/application/piano-practice-service";
import {PracticePublicationCertificateService} from "../../../modules/piano-practice/application/practice-publication-certificate";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {MemberPrincipalResolver} from "../../member/member-principal";

export interface MemberContentReadPort{summary(student:AccessibleStudentSummary,effectiveAt:string):Promise<unknown>;library(studentId:StudentProfileId,pathProgramId:CanonicalId<"path_program">,effectiveAt:string):Promise<unknown>;repertoire(studentId:StudentProfileId,itemId:CanonicalId<"piano_repertoire_item">,effectiveAt:string):Promise<unknown>;openStudioPasses(studentId:StudentProfileId,effectiveAt:string):Promise<unknown>}
export interface MemberContentReadDependencies{resolver:Pick<MemberPrincipalResolver,"resolve"|"requireStudent">;reads:MemberContentReadPort;clock:()=>Date}

export async function memberContentReads(request:Request,env:Env,context:RequestContext,dependencies?:MemberContentReadDependencies):Promise<Response|null>{
  const url=new URL(request.url),summary=/^\/v1\/member\/students\/([0-9a-f-]{36})\/summary$/.exec(url.pathname),library=/^\/v1\/member\/students\/([0-9a-f-]{36})\/piano\/library$/.exec(url.pathname),detail=/^\/v1\/member\/students\/([0-9a-f-]{36})\/piano\/repertoire\/([0-9a-f-]{36})$/.exec(url.pathname),passes=/^\/v1\/member\/students\/([0-9a-f-]{36})\/open-studio\/passes$/.exec(url.pathname);
  if(!summary&&!library&&!detail&&!passes)return null;
  if(request.method!=="GET")methodNotAllowed();
  const services=dependencies??defaults(env),effectiveAt=services.clock().toISOString(),member=await services.resolver.resolve(request,context,effectiveAt),studentId=canonicalId<"student_profile">((summary??library??detail??passes)![1]!);
  const student=await services.resolver.requireStudent(member.principal,studentId,effectiveAt);
  if(summary){noQuery(url);return json(await services.reads.summary(student,effectiveAt));}
  if(library){exactQuery(url,["pathProgramId"]);return json(await services.reads.library(student.id,queryId<"path_program">(url,"pathProgramId"),effectiveAt));}
  if(detail){noQuery(url);return json(await services.reads.repertoire(student.id,canonicalId<"piano_repertoire_item">(detail[2]!),effectiveAt));}
  noQuery(url);return json(await services.reads.openStudioPasses(student.id,effectiveAt));
}

function defaults(env:Env):MemberContentReadDependencies{const clock=()=>new Date(),auth=new ParentAuthService(env.DB,{deliver:()=>Promise.reject(new Error("Member read routes do not deliver OTP"))},clock),students=new ParentStudentAccessService(env.DB),catalog=new PianoCatalogService(env.DB),progress=new PianoProgressService(env.DB,catalog),authority=new MemberContentAuthorityService(env.DB),access=new PianoContentAccessService(catalog,progress,new MemberContentMembershipReader(env.DB),authority,new PolicyResolver(env.DB)),practice=new PianoPracticeService(env.DB,clock,undefined,undefined,new PracticePublicationCertificateService(env.PRACTICE_PUBLICATION_HMAC_KEY_V1));return{resolver:new MemberPrincipalResolver(auth,students),reads:new MemberContentReadService(env.DB,new PathProgramService(env.DB),catalog,new SyllabusService(env.DB),progress,access,new HouseMembershipService(env.DB),new OpenStudioMemberPassReader(env.DB),practice,authority),clock};}
function exactQuery(url:URL,keys:string[]){const actual=[...url.searchParams.keys()];if(actual.length!==keys.length||actual.some(key=>!keys.includes(key)))invalid("Query parameters are invalid");}
function noQuery(url:URL){exactQuery(url,[]);}
function queryId<T extends string>(url:URL,key:string){const value=url.searchParams.get(key);if(!value)invalid(`${key} is required`);return canonicalId<T>(value);}
function canonicalId<T extends string>(value:string){try{return parseCanonicalId<T>(value);}catch(cause){invalid("Canonical ID is invalid",cause);}}
function invalid(message:string,cause?:unknown):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400,...(cause===undefined?{}:{cause})});}
function methodNotAllowed():never{throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Method is not allowed for this MEMBER read route",category:"validation",httpStatus:405});}
function json(data:unknown){return Response.json({data},{headers:{"cache-control":"no-store","x-content-type-options":"nosniff"}});}
