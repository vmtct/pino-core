/* eslint-disable @typescript-eslint/require-await -- in-memory test doubles */
import {describe,it,expect} from "vitest";
import type {AccessPrincipal,StaffMemberAccessProof} from "../src/modules/access-control/domain/types";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {RequestContext} from "../src/app/request-context";
import {projectTosEligibleMissions} from "../src/transport/tos/tos-eligible-mission-transport";
import {missionAssignmentDefinitionReadiness} from "../src/modules/learning-mission/application/tos-mission-assignment-authority";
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
const row={id:id(10),code:"ART-1",name:"Artist Mission",level:1,assignment_id:id(11),
 status:"ACTIVE",reconciliation_status:"READY",path_program_id:path as string|null,
 prerequisite_mission_id:null as string|null,prerequisite_code_snapshot:null as string|null};
const rejected=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403});
function setup(options:{empty?:boolean;missionRows?:Array<typeof row>;noOccurrence?:boolean;studentId?:string;contextKey?:string;pathId?:string;noSurface?:boolean;noFeature?:boolean;noGrant?:boolean;ambiguous?:boolean;overlap?:boolean;missingPrerequisite?:boolean}={}){
 const calls:string[]=[];let queries=0,pageSize=0;
 const fakeDb={prepare:(sql:string)=>{queries++;return {bind:(...params:unknown[])=>{calls.push("SQL:"+params.length);
   if(sql.includes("FROM global_tag_associations")){
    expect(params[0]).toBe("learning_mission");
    const visible=JSON.parse(String(params[1])) as string[];
    expect(visible).toEqual((options.missionRows??[row]).slice(0,pageSize).map(m=>m.id));
    return {all:async()=>({results:visible.includes(row.id)?[
     {recordId:row.id,id:id(55),key:"qa",label:"QA tag",status:"ACTIVE",color:"neutral",version:1}
    ]:[]})};
   }
   if(sql.startsWith("WITH scope AS")){
    expect(params.slice(0,4)).toEqual([center,student,path,date]);
    const wanted=JSON.parse(String(params[4])) as string[];
    const subscriptions=options.ambiguous||options.overlap?[id(60),id(61)]:[id(60)];
    return {all:async()=>({results:(options.missionRows??[row]).filter(m=>wanted.includes(m.id)&&m.path_program_id===path).flatMap(m=>subscriptions.map((subscription_id,index)=>({
     mission_id:m.id,code:m.code,name:m.name,level:m.level,subscription_count:subscriptions.length,subscription_id,
     specialty_id:id(50),grant_start:options.noGrant||(options.overlap&&index===1)?null:"2026-10-30",
     prerequisite_id:options.missingPrerequisite?id(51):null,prerequisite_completed:0,
    })))})};
   }
   expect(sql).toContain("m.status='ACTIVE'");
   expect(sql).toContain("m.reconciliation_status='READY'");
   expect(sql).toContain("(m.category IS NULL OR m.category='PINO Afterschool')");
   expect(sql).toContain("m.path_program_id=? OR m.path_key_snapshot=?");
   expect(sql).toContain("a.center_id=?");
   expect(sql).toContain("a.student_profile_id=?");
   expect(sql).toContain("a.status='ASSIGNED'");
   expect(params.slice(0,2)).toEqual([center,student]);
   expect(params.slice(4,6)).toEqual([path,path]);
   pageSize=Number(params.at(-2))-1;
   return {all:async()=>({results:options.empty?[]:options.missionRows??[row]})};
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
    items:[{missionId:row.id,code:row.code,name:row.name,assignmentId:row.assignment_id,
      assignmentDefinitionEligible:true,assignmentDefinitionBlockReason:null,available:true,lockReasons:[]}]});
  expect(result).not.toHaveProperty("description");
  expect(result.items[0]?.tags).toEqual([{id:id(55),key:"qa",label:"QA tag",status:"ACTIVE",color:"neutral",version:1}]);
  expect(s.calls).toEqual(["surface","project","feature","SQL:8","SQL:2","SQL:5"]);
 });
 it("PAP-1529 retains Diary choices but explains canonical Assignment CREATE readiness",async()=>{
  const prereq={...row,id:id(20),prerequisite_mission_id:id(21)};
  const snapshotPrereq={...row,id:id(22),prerequisite_code_snapshot:"ART-0"};
  const snapshotOnly={...row,id:id(23),path_program_id:null};
  const s=setup({missionRows:[row,prereq,snapshotPrereq,snapshotOnly]});
  const choices=(await call(s)).items;
  expect(choices).toHaveLength(4); // no silent filter of Diary's shared catalog
  expect(choices.map(x=>({id:x.missionId,allowed:x.assignmentDefinitionEligible,reason:x.assignmentDefinitionBlockReason})))
   .toEqual([
    {id:row.id,allowed:true,reason:null},
    {id:prereq.id,allowed:false,reason:"PREREQUISITE_PROOF_UNAVAILABLE"},
    {id:snapshotPrereq.id,allowed:false,reason:"PREREQUISITE_PROOF_UNAVAILABLE"},
    {id:snapshotOnly.id,allowed:false,reason:"MISSION_INELIGIBLE"},
   ]);
  expect(choices[0]?.assignmentId).toBe(row.assignment_id); // persisted Assignment still rendered
  expect(s.queries).toBe(3);
 });
 it("PAP-1494 exposes locked and available rows without cross-Subscription inheritance",async()=>{
  for(const options of [{noGrant:true},{ambiguous:true}]){
   const s=setup(options);
   const result=await call(s);
   expect(result.items).toHaveLength(1);
   expect(result.items[0]?.available).toBe(false);
   expect(result.items[0]?.lockReasons[0]?.code).toBe("NO_EFFECTIVE_SPECIALTY_GRANT");
   expect(result.items[0]?.assignmentDefinitionEligible).toBe(true); // definition only, never a write permit
  }
  const overlap=await call(setup({overlap:true}));
  expect(overlap.items).toHaveLength(1);
  expect(overlap.items[0]).toMatchObject({available:true,lockReasons:[],assignmentDefinitionEligible:true});
 });
 it("PAP-1494 preserves independent Mission prerequisite and same-Subscription reasons",async()=>{
  const prior={...row,prerequisite_mission_id:id(21)};
  const result=await call(setup({missionRows:[prior],missingPrerequisite:true}));
  expect(result.items[0]?.available).toBe(false);
  expect(result.items[0]?.lockReasons).toEqual([
   {code:"PREREQUISITE_SPECIALTY_INCOMPLETE",relatedId:id(50)},
   {code:"MISSION_PREREQUISITE_INCOMPLETE",relatedId:id(21)},
  ]);
 });
 it("PAP-1494 snapshot-only legacy rows remain visible but cannot acquire a grant",async()=>{
  const legacy={...row,path_program_id:null};
  const result=await call(setup({missionRows:[legacy]}));
  expect(result.items[0]?.available).toBe(false);
  expect(result.items[0]?.lockReasons).toEqual([{code:"NO_EFFECTIVE_SPECIALTY_GRANT"}]);
 });
 it("PAP-1494 preserves the bounded page and hasMore",async()=>{
  const second={...row,id:id(25)};
  const result=await call(setup({missionRows:[row,second]}),{...input,limit:1});
  expect(result.hasMore).toBe(true);
  expect(result.items.map(x=>x.missionId)).toEqual([row.id]);
 });
 it("PAP-1529 uses the same definition predicate for READ metadata and CREATE authorization",()=>{
  expect(missionAssignmentDefinitionReadiness(row,path)).toEqual({allowed:true,reason:null});
  for(const variant of [{...row,status:"INACTIVE"},{...row,reconciliation_status:"PENDING"},
   {...row,path_program_id:id(90)},{...row,path_program_id:null}]){
   expect(missionAssignmentDefinitionReadiness(variant,path)).toEqual({allowed:false,reason:"MISSION_INELIGIBLE"});
  }
  for(const variant of [{...row,prerequisite_mission_id:id(88)},
   {...row,prerequisite_code_snapshot:"ART-001"}]){
   expect(missionAssignmentDefinitionReadiness(variant,path)).toEqual({allowed:false,reason:"PREREQUISITE_PROOF_UNAVAILABLE"});
  }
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
