/**
 * PAP-901 / PAP-1028: persistent synthetic BO Workforce acceptance fixture.
 * Target: exact pino-core-staging only; no Production, outbound, existing PINO Staff,
 * broad table deletes or invented payroll truth. Every fixture owns a stable prefix.
 * Run from the explicit guarded staging workflow, never from CI/PR builds.
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { prepareStaffAccessProvisioning } from "../src/modules/access-control/application/staff-access-provisioning";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { OperatingCycleService } from "../src/modules/operating-cycle/application/operating-cycle-service";
import { D1OperatingCycleRepository } from "../src/modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import { StaffRecordsService } from "../src/modules/workforce/application/staff-records-service";
import { WorkforceShiftOperationsService } from "../src/modules/workforce/application/shift-operations-service";
import { WorkforceWeekControlService } from "../src/modules/workforce/application/workforce-week-control-service";
import { PolicyResolver } from "../src/modules/policy-center/application/policy-resolver";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { StaffCenterAssignmentReader } from "../src/modules/access-control/application/staff-center-assignment";
import { DomainError } from "../src/platform/errors/domain-error";
import type { WorkforcePlanningRequest, WorkforcePlanningResponse } from "../src/transport/workforce/workforce-planning-transport";

interface Env {
  DB: D1Database;
  PLANNING: {executePlanningWithStaffPassword(req:WorkforcePlanningRequest, token:string):Promise<WorkforcePlanningResponse>};
  STAFF_PASSWORD: {login(input:{email:string,password:string}):Promise<{token:string}>};
}
const PREFIX="pap901-bo-workforce-20261027";
const CENTER_KEY="staging-workforce-planning-probe";
const SECONDARY_CENTER_KEY=PREFIX+"-secondary-center";
const TERM_CODE=PREFIX+"-global";
const STARTS=["2026-11-16","2026-11-23","2026-11-30","2026-12-07"];
const ENDS=["2026-11-22","2026-11-29","2026-12-06","2026-12-13"];
const STAFF_LABELS=["[FIXTURE PAP901] An - Reception","[FIXTURE PAP901] Binh - Teaching Assistant","[FIXTURE PAP901] Chi - Inactive"];
const TEMPLATES=[
  {code:PREFIX+"-morning",displayLabel:"[FIXTURE] Morning 09:00–12:00",startLocalTime:"09:00",endLocalTime:"12:00"},
  {code:PREFIX+"-evening",displayLabel:"[FIXTURE] Evening 18:00–21:00",startLocalTime:"18:00",endLocalTime:"21:00"},
  {code:PREFIX+"-overlap",displayLabel:"[FIXTURE] Overlap 10:00–11:00",startLocalTime:"10:00",endLocalTime:"11:00"},
];
const hash=(v:string)=>createHash("sha256").update(v).digest("hex");
const evidence=(id:string,payload:unknown)=>({idempotencyKeyHash:hash(PREFIX+":"+id),requestFingerprint:hash(JSON.stringify({id,payload}))});
function assert(ok:unknown,message:string):asserts ok {if(!ok)throw new Error("PAP901_FIXTURE_"+message);}
const ctx=createRequestContext("staging");
if(process.env.PINO_FIXTURE_CONFIRM!=="PAP901_STAGING_ONLY")throw new Error("STAGING_ONLY_ADMISSION_REQUIRED");
const p=await getPlatformProxy<Env>({configPath:"ops/wrangler.workforce-planning-staging.jsonc",remoteBindings:true,persist:false,envFiles:[]});
try {
 const db=p.env.DB;
 assert(db&&p.env.PLANNING&&p.env.STAFF_PASSWORD,"REMOTE_BINDINGS_UNAVAILABLE");
 await ensurePermissionRegistry(db,ctx);
 const key=await db.prepare("SELECT id FROM centers WHERE center_key=? AND status='active'").bind(CENTER_KEY).first<{id:string}>();
 assert(key,"SYNTHETIC_CENTER_NOT_BOOTSTRAPPED");
 const centerId=parseCanonicalId<"center">(key.id);
 const founderRow=await db.prepare("SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'").first<{founder_user_id:string;normalized_email:string}>();
 assert(founderRow,"FOUNDER_BOOTSTRAP_MISSING");
 const founder:AccessPrincipal={userId:parseCanonicalId<"access_user">(founderRow.founder_user_id),staffMemberId:null,externalProvider:"local_password",externalSubject:PREFIX+"-runner",email:founderRow.normalized_email};
 const access=new AccessService(db);
 await access.validatePrincipal(founder);
 const centers=new CenterService(new D1CenterRepository(db));
 const cycles=new OperatingCycleService(new D1OperatingCycleRepository(db),centers);
 // Owned staging-only secondary Center: same GLOBAL week, independent Center Shift Plan.
 const centerRepo=new D1CenterRepository(db);
 const secondaryExisting=await centerRepo.findByKey(SECONDARY_CENTER_KEY);
 assert(!secondaryExisting||secondaryExisting.status==="active","SECONDARY_CENTER_INACTIVE");
 const secondCenterId=secondaryExisting?.id??createCanonicalId<"center">();
 if(!secondaryExisting){
  const at=new Date().toISOString();
  await centerRepo.insertIfMissing({id:secondCenterId,key:SECONDARY_CENTER_KEY,displayName:"[FIXTURE PAP901] Secondary Center",timeZone:"Asia/Ho_Chi_Minh",status:"active",createdAt:at,updatedAt:at});
 }
 const secondCenter=await centerRepo.findByKey(SECONDARY_CENTER_KEY);
 assert(secondCenter?.id===secondCenterId&&secondCenter.status==="active","SECONDARY_CENTER_PROVENANCE_MISMATCH");
 const termRow=await db.prepare("SELECT id,scope_type,start_date,end_date FROM terms WHERE center_id=? AND code=?").bind(centerId,TERM_CODE).first<{id:string;scope_type:string;start_date:string;end_date:string}>();
 if(termRow)assert(termRow.scope_type==="GLOBAL"&&termRow.start_date===STARTS[0]&&termRow.end_date===ENDS[3],"GLOBAL_TERM_DRIFT");
 const termId=termRow?parseCanonicalId<"term">(termRow.id):(await cycles.createTerm({scopeType:"GLOBAL",centerId,code:TERM_CODE,displayName:"[FIXTURE PAP901] Workforce BO acceptance",startDate:STARTS[0]!,endDate:ENDS[3]!})).id;
 const weeks:Array<CanonicalId<"term-week">>=[];
 for(let i=0;i<4;i++){
  const code=PREFIX+"-W"+(i+1);
  const existing=await db.prepare("SELECT id,start_date,end_date FROM term_weeks WHERE term_id=? AND code=?").bind(termId,code).first<{id:string;start_date:string;end_date:string}>();
  if(existing)assert(existing.start_date===STARTS[i]&&existing.end_date===ENDS[i],"WEEK_DRIFT_"+i);
  const weekId=existing?parseCanonicalId<"term-week">(existing.id):(await cycles.createTermWeek({termId,code,ordinal:i+1,startDate:STARTS[i]!,endDate:ENDS[i]!,rhythmKey:"MON_SUN"})).id;
  weeks.push(weekId);
 }
 const roleKey=PREFIX+"-tos";
 const roleRow=await db.prepare("SELECT id,status FROM access_roles WHERE role_key=?").bind(roleKey).first<{id:string;status:string}>();
 if(roleRow)assert(roleRow.status==="active","ROLE_INACTIVE");
 const roleId=roleRow?parseCanonicalId<"access_role">(roleRow.id):await access.createRole(ctx,founder,{roleKey,displayName:"[FIXTURE PAP901] TOS Availability",description:"Test-only Center scoped synthetic Staff; no real login",permissionKeys:["workforce.availability.submit"]});
 const records=new StaffRecordsService(db,{authorize:access.authorize.bind(access),authorizeInternalDirectoryRead:()=>Promise.reject(new Error("NOT_USED"))});
 const synthetic:Array<{staffId:CanonicalId<"staff_member">;userId:CanonicalId<"access_user">;principal:AccessPrincipal}>=[];
 for(let i=0;i<3;i++){
   const label=STAFF_LABELS[i]!;
   const row=await db.prepare("SELECT id,status FROM workforce_staff_members WHERE display_label=?").bind(label).first<{id:string;status:string}>();
   const staffId=row?parseCanonicalId<"staff_member">(row.id):await records.create(ctx,founder,{displayLabel:label,department:"Fixture",roleLabel:"Workforce UI test"});
   if(row&&i!==2)assert(row.status==="active","STAFF_STATUS_DRIFT_"+i);
   const u=await db.prepare("SELECT id FROM access_users WHERE staff_member_id=?").bind(staffId).first<{id:string}>();
   let userId:CanonicalId<"access_user">;
   if(u)userId=parseCanonicalId<"access_user">(u.id);
   else {
     userId=createCanonicalId<"access_user">();
     const assignmentId=createCanonicalId<"access_role_assignment">();
     const grant=await prepareStaffAccessProvisioning(db,ctx,founder,{staffMemberId:staffId,email:"pap901-fixture-"+i+"@example.invalid",assignments:[{roleId,scopeType:"CENTER",scopeId:centerId}]},{userId,assignmentIds:[assignmentId]},new Date().toISOString());
     await new D1AtomicWriter(db).commit(grant.statements);
   }
   const activeRole=await db.prepare("SELECT 1 ok FROM access_role_assignments WHERE user_id=? AND role_id=? AND scope_type='CENTER' AND scope_id=? AND status='active' LIMIT 1").bind(userId,roleId,centerId).first<{ok:number}>();
   assert(activeRole,"SYNTHETIC_STAFF_ROLE_MISSING_"+i);
   synthetic.push({staffId,userId,principal:{userId,staffMemberId:staffId,externalProvider:"local_password",externalSubject:PREFIX+"-"+i,email:"pap901-fixture-"+i+"@example.invalid"}});
 }
 const inactive=synthetic[2]!.staffId;
 const inactiveRow=await db.prepare("SELECT status FROM workforce_staff_members WHERE id=?").bind(inactive).first<{status:string}>();
 if(inactiveRow?.status==="active")await records.setStatus(ctx,founder,inactive,"inactive");
 const policy=new PolicyResolver(db);
 const control=new WorkforceWeekControlService(db,access,policy);
 const shifts=new WorkforceShiftOperationsService(db,access,cycles,{decide:()=>Promise.resolve({allowed:true})},{
  getAccessProof:async(staffId)=>{
   const row=await db.prepare("SELECT status FROM workforce_staff_members WHERE id=?").bind(staffId).first<{status:string}>();
   return {staffMemberId:staffId,active:row?.status==="active"};
  }
 },()=>new Date(),control);
 const templates:Array<CanonicalId<"shift_template">>=[];
 for(const t of TEMPLATES){
  const row=await db.prepare("SELECT id,status FROM workforce_shift_templates WHERE center_id=? AND code=?").bind(centerId,t.code).first<{id:string;status:string}>();
  const id=row?parseCanonicalId<"shift_template">(row.id):(await shifts.createShiftTemplate(founder,{centerId,...t})).id;
  assert(!row||row.status==="ACTIVE","SHIFT_TEMPLATE_DRIFT");
  templates.push(id);
 }
 const ensurePlan=async(index:number,open:boolean)=>{
   const week=weeks[index]!;
   let state=await control.availability(centerId,week);
   if(!state.shiftPlanExists){
      state=await control.createShiftPlan(ctx,founder,{centerId,termWeekId:week,open,expectedVersion:state.controlVersion,reason:PREFIX+" acceptance",...evidence("plan-"+index,{centerId,week,open})});
   }
   return state;
 };
 const openWindow=async(kind:"AVAILABILITY"|"PLANNING",index:number)=>{
   const week=weeks[index]!;
   const now=kind==="AVAILABILITY"?await control.availability(centerId,week):await control.planning(centerId,week);
   if(now.state==="OPEN")return;
   // Sunday 23:00 Center-local time is before the guarded end-of-week exclusive bound.
   const until=ENDS[index]+"T14:00:00.000Z";
   if(kind==="AVAILABILITY")await control.reopenAvailability(ctx,founder,{centerId,termWeekId:week,expectedVersion:now.controlVersion,reason:PREFIX+" test window",until,...evidence("reopen-avail-"+index,{week,until})});
   else await control.reopenPlanning(ctx,founder,{centerId,termWeekId:week,expectedVersion:now.controlVersion,reason:PREFIX+" test window",until,...evidence("reopen-plan-"+index,{week,until})});
 };
 for(const i of [0,1,2])await ensurePlan(i,true);
 const globalWeek=weeks[0]!;
 let secondWindow=await control.availability(secondCenterId,globalWeek);
 if(!secondWindow.shiftPlanExists){
  secondWindow=await control.createShiftPlan(ctx,founder,{
   centerId:secondCenterId,termWeekId:globalWeek,open:false,expectedVersion:secondWindow.controlVersion,
   reason:PREFIX+" independent GLOBAL TermWeek Center Shift Plan",
   ...evidence("second-center-plan",{centerId:secondCenterId,globalWeek,open:false})
  });
 }
 const primaryWindow=await control.availability(centerId,globalWeek);
 secondWindow=await control.availability(secondCenterId,globalWeek);
 assert(primaryWindow.shiftPlanExists&&primaryWindow.availabilityRegistrationOpen,"PRIMARY_PLAN_OPEN_INVARIANT");
 assert(secondWindow.shiftPlanExists&&!secondWindow.availabilityRegistrationOpen,"SECONDARY_PLAN_CLOSED_INVARIANT");
 // A Staff member scoped to the primary Center cannot enter the secondary Center.
 let crossCenterStaffDenied=false;
 try{await new StaffCenterAssignmentReader(db).require(synthetic[0]!.staffId,secondCenterId,new Date().toISOString());}
 catch(error){crossCenterStaffDenied=error instanceof DomainError&&error.httpStatus===403;}
 assert(crossCenterStaffDenied,"STAFF_SECONDARY_CENTER_ACCESS_WIDENED");
 for(const i of [0,1]){await openWindow("AVAILABILITY",i);await openWindow("PLANNING",i);}
 const availability:Array<{id:string;status:string;week:string;staff:string}>=[];
 async function submit(index:number,staffIndex:number,items:Array<{workDate:string;shiftTemplateId:CanonicalId<"shift_template">}>,submit=true){
  const staff=synthetic[staffIndex]!;
  let d=await shifts.getOrCreateOwnAvailabilityDraft(staff.principal,weeks[index]!,centerId);
  if(d.status==="DRAFT"&&d.items.length===0&&items.length)d=await shifts.replaceOwnAvailabilityItems(staff.principal,d.id,d.version,items);
  if(submit&&d.status==="DRAFT")d=await shifts.submitOwnAvailability(ctx,staff.principal,d.id,d.version);
  availability.push({id:d.id,status:d.status,week:weeks[index]!,staff:staff.staffId});
  return d;
 }
 await submit(0,0,[{workDate:"2026-11-17",shiftTemplateId:templates[0]!},{workDate:"2026-11-18",shiftTemplateId:templates[1]!}]);
 await submit(0,1,[{workDate:"2026-11-17",shiftTemplateId:templates[1]!}]);
 await submit(1,0,[{workDate:"2026-11-24",shiftTemplateId:templates[0]!}]);
 await submit(1,1,[{workDate:"2026-11-25",shiftTemplateId:templates[1]!}],false);
 const assignments:Array<{id:string;status:string;date:string;staff:string;replaces:string|null}>=[];
 async function assigned(label:string,staffIndex:number,date:string,templateIndex:number,weekIndex:number,replacesAssignmentId?:CanonicalId<"shift_assignment">){
  const row=await db.prepare("SELECT id,status,replaces_assignment_id FROM workforce_shift_assignments WHERE center_id=? AND staff_member_id=? AND work_date=? AND shift_template_id=? ORDER BY created_at,id LIMIT 1").bind(centerId,synthetic[staffIndex]!.staffId,date,templates[templateIndex]!).first<{id:string;status:string;replaces_assignment_id:string|null}>();
  const p={staffMemberId:synthetic[staffIndex]!.staffId,centerId,workDate:date,shiftTemplateId:templates[templateIndex]!,termWeekId:weeks[weekIndex]!,...(replacesAssignmentId?{replacesAssignmentId}:{})};
  const created=row?{id:parseCanonicalId<"shift_assignment">(row.id),status:row.status}:await shifts.createAssignment(ctx,founder,{...p,...evidence(label,p)});
  assignments.push({id:created.id,status:created.status,date,staff:p.staffMemberId,replaces:replacesAssignmentId??null});
  return created;
 }
 await assigned("A1",0,"2026-11-17",0,0);
 await assigned("A2",1,"2026-11-17",1,0);
 const obsolete=await assigned("A3-old",0,"2026-11-18",0,0);
 if(obsolete.status==="ACTIVE"){
   const cancelled=await shifts.cancelAssignment(ctx,founder,obsolete.id,"[FIXTURE] Cancelled for correction",evidence("A3-cancel",{assignmentId:obsolete.id}));
   assignments[assignments.length-1]!.status=cancelled.status;
 }
 await assigned("A3-replacement",0,"2026-11-18",1,0,obsolete.id);
 await assigned("B1",0,"2026-11-24",0,1);
 let duplicateRejected=false;
 try{await shifts.createAssignment(ctx,founder,{staffMemberId:synthetic[0]!.staffId,centerId,workDate:"2026-11-17",shiftTemplateId:templates[0]!,termWeekId:weeks[0]!,...evidence("duplicate-negative",{})});}catch{duplicateRejected=true;}
 assert(duplicateRejected,"DUPLICATE_ASSIGNMENT_NOT_REJECTED");
 let overlapRejected=false;
 try{await shifts.createAssignment(ctx,founder,{staffMemberId:synthetic[0]!.staffId,centerId,workDate:"2026-11-17",shiftTemplateId:templates[2]!,termWeekId:weeks[0]!,...evidence("overlap-negative",{})});}catch{overlapRejected=true;}
 assert(overlapRejected,"OVERLAP_ASSIGNMENT_NOT_REJECTED");
 let inactiveRejected=false;
 try{await shifts.createAssignment(ctx,founder,{staffMemberId:synthetic[2]!.staffId,centerId,workDate:"2026-11-19",shiftTemplateId:templates[0]!,termWeekId:weeks[0]!,...evidence("inactive-negative",{})});}catch{inactiveRejected=true;}
 assert(inactiveRejected,"INACTIVE_ASSIGNMENT_NOT_REJECTED");
 // A locked published plan/closed registration is a persisted L1 status state, not a fake UI label.
 {
   const week=weeks[2]!;
   const avail=await control.availability(centerId,week);
   if(avail.availabilityRegistrationOpen)await control.setAvailabilityRegistration(ctx,founder,{centerId,termWeekId:week,open:false,expectedVersion:avail.controlVersion,reason:PREFIX+" closed case",...evidence("close-W3",{week})});
   const plan=await control.planning(centerId,week);
   if(plan.state!=="LOCKED")await control.publishPlanning(ctx,founder,{centerId,termWeekId:week,expectedVersion:plan.controlVersion,reason:PREFIX+" published case",...evidence("publish-W3",{week})});
 }
 const login=await p.env.STAFF_PASSWORD.login({email:process.env.PINO_STAGING_STAFF_EMAIL??"",password:process.env.PINO_STAGING_STAFF_PASSWORD??""});
 assert(login.token,"PASSWORD_MANAGER_LOGIN_UNAVAILABLE");
 const snapshots:Array<{week:string;plan:boolean;availability:number;assignments:number;state:string}>=[];
 for(let i=0;i<4;i++){
  const r=await p.env.PLANNING.executePlanningWithStaffPassword({method:"GET",path:"weekly",body:{centerId,termWeekId:weeks[i]!}},login.token);
  assert(r.status===200,"API_WEEK_"+(i+1)+"_"+r.status);
  const body=r.body as {data?:{availability?:unknown[];assignments?:unknown[];windows?:{availability?:{shiftPlanExists?:boolean;state?:string}}}};
  const data=body.data??{};
  snapshots.push({week:weeks[i]!,plan:data.windows?.availability?.shiftPlanExists??false,availability:data.availability?.length??0,assignments:data.assignments?.length??0,state:data.windows?.availability?.state??"UNKNOWN"});
 }
 assert(snapshots[0]?.plan&&snapshots[0].availability>=2&&snapshots[0].assignments>=4,"W1_CASE_INCOMPLETE");
 assert(snapshots[1]?.plan&&snapshots[1].availability>=1&&snapshots[1].assignments>=1,"W2_CASE_INCOMPLETE");
 assert(snapshots[2]?.plan&&snapshots[2].availability===0,"W3_CASE_INCOMPLETE");
 assert(!snapshots[3]?.plan&&snapshots[3]?.availability===0,"W4_EMPTY_CASE_INCOMPLETE");
 const secondaryResponse=await p.env.PLANNING.executePlanningWithStaffPassword({method:"GET",path:"weekly",body:{centerId:secondCenterId,termWeekId:globalWeek}},login.token);
 assert(secondaryResponse.status===200,"SECONDARY_WEEK_API_"+secondaryResponse.status);
 const secondaryData=(secondaryResponse.body as {data?:{centerId?:string;termWeekId?:string;availability?:unknown[];assignments?:unknown[];windows?:{availability?:{shiftPlanExists?:boolean;availabilityRegistrationOpen?:boolean}}}}).data;
 assert(secondaryData?.centerId===secondCenterId&&secondaryData.termWeekId===globalWeek,"SECONDARY_WEEK_SCOPE");
 assert(secondaryData.windows?.availability?.shiftPlanExists&&!secondaryData.windows.availability.availabilityRegistrationOpen,"SECONDARY_WEEK_WINDOW_STATE");
 assert(secondaryData.availability?.length===0&&secondaryData.assignments?.length===0,"SECONDARY_WEEK_UNEXPECTED_WORKFORCE");
 const result={kind:"PAP901_WORKFORCE_STAGING_FIXTURE",runId:PREFIX,coreTarget:"pino-core-staging",database:"pino-core-staging",persistentFounderAcceptance:true,cleanBy:"cancel-assignment/void-availability/retire-synthetic-role-per-domain-workflow",realStaffMutated:false,outbound:false,termId,centerId,secondCenterId,secondCenterPlanWeek:globalWeek,weeks,staff:synthetic.map(x=>({userId:x.userId,staffId:x.staffId})),templates,availability,assignments,snapshots,negative:{duplicateRejected,overlapRejected,inactiveRejected,crossCenterStaffDenied}};
 writeFileSync(process.env.RUNNER_TEMP ? process.env.RUNNER_TEMP+"/pap901-workforce-fixture-receipt.json" : "pap901-workforce-fixture-receipt.json",JSON.stringify(result,null,2));
 console.log(JSON.stringify({status:"PASS",runId:PREFIX,centerId,termId,cases:snapshots,negative:result.negative,staffCount:synthetic.length}));
} finally {await p.dispose();}
