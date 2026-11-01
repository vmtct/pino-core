/* eslint-disable @typescript-eslint/require-await -- in-memory test doubles */
import {describe,it,expect} from "vitest";
import type {AccessPrincipal,StaffMemberAccessProof} from "../src/modules/access-control/domain/types";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {RequestContext} from "../src/app/request-context";
import {projectTosEligibleMissions} from "../src/transport/tos/tos-eligible-mission-transport";
import {dispatchTosMissionRead} from "../src/transport/tos/learning-mission-transport";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";

const id=(n:number)=>"01900000-0000-7000-8000-"+String(n).padStart(12,"0");
const center=id(1),otherCenter=id(2),runningClass=id(3),student=id(4),otherStudent=id(5),path=id(6),staff=id(7),user=id(8);
const date="2026-11-01",contextKey=runningClass+":"+date;
const principal={userId:user,staffMemberId:staff,externalProvider:"local_password",externalSubject:"pap1319",email:"staff@example.invalid"} as AccessPrincipal;
const proof={staffMemberId:staff,active:true} as StaffMemberAccessProof;
const context={actor:{actorType:"user",actorId:user},requestId:id(9),environment:"staging"} as RequestContext;
const input={centerId:center,runningClassId:runningClass,studentId:student,localDate:date,teachingContextKey:contextKey,limit:50,offset:0};
const row={id:id(10),code:"ART-1",name:"Artist Mission",level:1,assignment_id:id(11)};
const rejected=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403});
function setup(options:{empty?:boolean;noOccurrence?:boolean;studentId?:string;contextKey?:string;pathId?:string;noSurface?:boolean;noFeature?:boolean}={}){
 const calls:string[]=[];let queries=0;
 const fakeDb={prepare:(sql:string)=>{queries++;return {bind:(...params:unknown[])=>{calls.push("SQL:"+params.length);
   expect(sql).toContain("m.status='ACTIVE'");
   expect(sql).toContain("m.reconciliation_status='READY'");
   expect(sql).toContain("m.path_program_id=? OR m.path_key_snapshot=?");
   expect(sql).toContain("a.center_id=?");
   expect(sql).toContain("a.student_profile_id=?");
   expect(sql).toContain("a.status='ASSIGNED'");
   expect(params.slice(0,2)).toEqual([center,student]);
   expect(params.slice(4,6)).toEqual([path,path]);
   return {all:async()=>({results:options.empty?[]:[row]})};
  }};}} as unknown as D1Database;
 const fakeAccess={
  authorizeSurface:async(_p:unknown,_s:unknown,_res:unknown,gotProof:StaffMemberAccessProof|null)=>{
   calls.push("surface");expect(gotProof).toMatchObject(proof);if(options.noSurface)throw rejected();
  },
  authorize:async(_p:unknown,key:string,res:Record<string,unknown>)=>{
   calls.push("feature");expect(key).toBe("session.roster.view");
   expect(res).toEqual({centerId:center,pathId:options.pathId||path,runningClassId:runningClass});
   if(options.noFeature)throw rejected();
  },
 } as unknown as AccessService;
 const projector={
  projectDay:async({centerId}:{centerId:string})=>{
   calls.push("project");if(centerId!==center) return {occurrences:[]};
   return {occurrences:options.noOccurrence?[]:[{runningClassId:runningClass,teachingContextKey:options.contextKey??contextKey,
    occurrence:{pathProgramId:options.pathId??path},
    roster:[{studentProfileId:options.studentId??student,status:"CANDIDATE"}]}]};
  },
 } as never;
 return {calls,db:fakeDb,access:fakeAccess,projector,get queries(){return queries}};
}
const call=(s:ReturnType<typeof setup>,params=input,staffProof:StaffMemberAccessProof|null=proof)=>
 projectTosEligibleMissions(s.db,context,s.access,principal,staffProof,params,s.projector);
describe("PAP-1319 TOS Mission eligible read: authorized Staff and scoped projection",()=>{
 it("returns only ACTIVE+READY exact Path Mission and matching student Assignment, no global catalog",async()=>{
  const s=setup();const result=await call(s);
  expect(result).toMatchObject({centerId:center,runningClassId:runningClass,studentId:student,pathProgramId:path,hasMore:false,
    items:[{missionId:row.id,code:row.code,name:row.name,assignmentId:row.assignment_id}]});
  expect(result).not.toHaveProperty("description");
  expect(s.calls).toEqual(["surface","project","feature","SQL:8"]);
 });
 it("returns bounded empty catalog rather than fake choices",async()=>{
  const s=setup({empty:true});expect((await call(s)).items).toEqual([]);
 });
 it("rejects missing, inactive or different Staff proof before DB read",async()=>{
  for(const p of [null,{staffMemberId:staff,active:false},{staffMemberId:id(20),active:true}]){
   const s=setup();await expect(call(s,input,p as StaffMemberAccessProof|null)).rejects.toMatchObject({httpStatus:403});expect(s.queries).toBe(0);
  }
 });
 it("rejects surface or scoped roster permission without DB data",async()=>{
  for(const options of [{noSurface:true},{noFeature:true}]){
   const s=setup(options);await expect(call(s)).rejects.toMatchObject({httpStatus:403});expect(s.queries).toBe(0);
  }
 });
 it("denies wrong Center, Student, occurrence and conflict roster before Mission SQL",async()=>{
  for(const config of [{params:{...input,centerId:otherCenter}}, {options:{studentId:otherStudent}},
   {options:{noOccurrence:true}},{options:{contextKey:id(30)+":"+date}}]){
   const s=setup(config.options);
   await expect(call(s,config.params||input)).rejects.toMatchObject({httpStatus:403});expect(s.queries).toBe(0);
  }
 });
 it("denies wrong or forged teaching date, missing context, invalid page",async()=>{
  for(const params of [{...input,localDate:"2026-02-30"},{...input,teachingContextKey:"forged"},
   {...input,limit:101},{...input,offset:-1}]){
   const s=setup();await expect(call(s,params)).rejects.toMatchObject({httpStatus:400});expect(s.queries).toBe(0);
  }
 });
 it("does not return all Path catalog if Staff has no right to specific Path",async()=>{
  const s=setup({pathId:id(18),noFeature:true});
  await expect(call(s)).rejects.toMatchObject({httpStatus:403});expect(s.queries).toBe(0);
 });
 it("routes scoped eligible read separately, disallows POST and preserves global BO-only gate",async()=>{
  const s=setup();
  const query=new URLSearchParams({...input,limit:String(input.limit),offset:String(input.offset)});
  const read=await dispatchTosMissionRead({DB:s.db} as Env,context,s.access,principal,
   {method:"GET",path:"learning/missions/eligible?"+query.toString()},proof,s.projector);
  expect(read?.body).toMatchObject({data:{items:[{missionId:row.id}]}});
  // Actual Team OS facade serializes GET search parameters into Core request.body.
  const viaFacade=await dispatchTosMissionRead({DB:s.db} as Env,context,s.access,principal,
    {method:'GET',path:'/learning/missions/eligible',body:{...input,limit:50,offset:'0'}},proof,s.projector);
  expect(viaFacade?.body).toMatchObject({data:{items:[{missionId:row.id}]}});
  await expect(dispatchTosMissionRead({DB:s.db} as Env,context,s.access,principal,
   {method:"POST",path:"learning/missions/eligible?"+query.toString()},proof)).rejects.toMatchObject({httpStatus:405});
  const access={...s.access,authorizeSurface:async()=>{},authorize:async(_:unknown,key:string)=>{expect(key).toBe("catalog.learning.view");throw rejected()}};
  await expect(dispatchTosMissionRead({DB:s.db} as Env,context,access as unknown as AccessService,principal,
    {method:"GET",path:"learning/missions"},proof)).rejects.toMatchObject({httpStatus:403});
 });
});
