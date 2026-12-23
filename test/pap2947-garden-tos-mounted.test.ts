import {RunningClassService} from "../src/modules/delivery/application/running-class-service";
import {activeGardenShift,gardenClassResponsibility} from "../src/transport/tos/pinoria-garden-classroom";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {env} from "cloudflare:test";
import {SessionFreeClassroomTodayService} from "../src/modules/participation/application/session-free-classroom-today-service";
import {it,expect,vi,afterEach} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {StaffPasswordService} from "../src/modules/access-control/application/staff-password-service";
import {executeTosLearningPasswordRequest} from "../src/transport/tos/tos-transport";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {WorkforceStaffMemberAccessProofProvider} from "../src/modules/workforce/application/staff-member-access-proof-provider";

afterEach(()=>{vi.useRealTimers();});

for(const assignedCenterLabel of ["A","B"] as const){
it("PAP-2947 TOS PA Execution Center "+assignedCenterLabel+" rechecks Center, assignment and Garden grant in one password session",{timeout:30_000},async()=>{

  const db=env.DB;
  // Revision timestamps come from SQLite's clock. Use the next Tuesday after today.
  const workDate=await db.prepare("SELECT date('now','+7 hours','+1 day','weekday 2') AS day").first<string>("day");
  if(!workDate)throw new Error("Missing local D1 fixture date");
  vi.useFakeTimers({toFake:["Date"]});
  vi.setSystemTime(new Date(workDate+"T11:30:00.000Z"));
  const context=createRequestContext("development");
  const pepper="synthetic-PAP2947-pa-fixture-pepper-32", password="QA-Garden-Synthetic-password!";
  await ensurePermissionRegistry(db,context);
  const staffMemberId=createCanonicalId<"staff_member">(), userId=createCanonicalId<"access_user">();
  const a=createCanonicalId<"center">(), b=createCanonicalId<"center">();
  const [center,other]=assignedCenterLabel==="A"?[a,b] as const:[b,a] as const;
  const sharedPa=await db.prepare("SELECT id FROM access_roles WHERE role_key='pa-staff'").first<string>("id");
  const role=sharedPa??createCanonicalId<"access_role">(), gardenRole=createCanonicalId<"access_role">(), now=new Date().toISOString();
  const suffix=assignedCenterLabel.toLowerCase();
  const email="qa-garden-pa-"+assignedCenterLabel.toLowerCase()+"@pino.invalid";
  await db.batch([
    ...[a,b].map(id=>db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,"qa-"+id.slice(-8),"QA "+id.slice(-8),now,now)),
    db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(staffMemberId,email,now,now),
    db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(userId,staffMemberId,now,now),
    ...(sharedPa?[]:[db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,'PA fixture','custom','active',?,?)").bind(role,"pa-staff",now,now),
    db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key IN ('session.roster.view')").bind(role,now)]),
    db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,'CENTER',?,?,'active',?)").bind(createCanonicalId(),userId,role,center,now,now),
    db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,'Garden action','custom','active',?,?)").bind(gardenRole,"garden-action-"+suffix,now,now),
    db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key='pinoria.garden.execute'").bind(gardenRole,now),
    db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,'CENTER',?,?,'active',?)").bind(createCanonicalId(),userId,gardenRole,center,now,now),
  ]);
  const passwords=new StaffPasswordService(db,pepper);
  await passwords.establishFromExternalIdentity(context,{userId,staffMemberId,email,externalProvider:"cloudflare_access",externalSubject:userId},password,{staffMemberId,active:true});
  const {token}=await passwords.login(context,{loginIdentifier:email,password});
  const staging={...env,APP_ENV:"staging",STAFF_PASSWORD_PEPPER:pepper} as Env;
  const principal=await passwords.resolve(token);
  const proof=await new WorkforceStaffMemberAccessProofProvider(db).getProof(staffMemberId);
  const access=new AccessService(db);
  await access.authorizeGardenPaActor(principal,center,proof);
  await expect(access.authorizeGardenPaActor(principal,other,proof)).rejects.toMatchObject({httpStatus:403});
  const path="pinoria/garden/learners/"+createCanonicalId()+"/worlds/"+createCanonicalId()+"/execute";
  const body={centerId:center,runningClassId:createCanonicalId(),teachingContextKey:"qa-class",
    kind:"pot",slot:"1.1",potId:createCanonicalId(),revision:1,reason:"Garden QA",windowId:createCanonicalId(),worldVersion:1,version:1};
  const submit=(centerId:string)=>executeTosLearningPasswordRequest(staging,{method:"POST",path,idempotencyKey:"garden-qa",body:{...body,centerId}},token);
  expect((await submit(other)).status).toBe(403);
  expect((await submit(center)).status).toBe(403);
  const centerId=center, staffId=staffMemberId, at=now;
  const pathId=createCanonicalId<"path_program">(), spaceA=createCanonicalId<"learning_space">();
  const templateId=createCanonicalId<"shift_template">();
  const assignmentId=createCanonicalId<"shift_assignment">(), responsibilityId=createCanonicalId<"running_class_responsibility">();
  const code=createCanonicalId().slice(-8);
  await db.batch([
    db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`)
      .bind(pathId, `garden-${code}`, `Garden ${code}`, at, at),
    db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,'Garden A',6,8,'ACTIVE',1,?,?)`)
      .bind(spaceA, centerId, `a-${code}`, at, at),
    db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'Garden Shift','17:30','21:00','ACTIVE',?,?)`)
      .bind(templateId, centerId, `shift-${code}`, at, at),
  ]);
  const {id:runningClassId}=await new RunningClassService(db).create(context,{
    centerId,pathProgramId:pathId,learningSpaceId:spaceA,operationalName:"Garden "+code,
    weekdayIso:2,windowStartsLocal:"18:00",windowEndsLocal:"19:30",deliveryTopology:"FIXED_COHORT",
    optimalConcurrentCapacity:6,hardConcurrentCapacity:8,
  });
  await db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`)
    .bind(assignmentId, staffId, centerId, workDate, templateId, `${workDate}T17:30`, `${workDate}T21:00`, JSON.stringify({sourceType:'SHIFT_TEMPLATE',shiftTemplateId:templateId}), userId, at, userId, at, at, at).run();
  await db.prepare(`INSERT INTO workforce_running_class_responsibilities(id,shift_assignment_id,role_type,running_class_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at) VALUES(?,?,'TEACHING_ASSISTANT',?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)`)
    .bind(responsibilityId, assignmentId, runningClassId, userId, at, at, at).run();
  const target={centerId,runningClassId,selfId:createCanonicalId<"pinoria_self">(),teachingContextKey:"qa-class"};
  const shift=(hour:string)=>activeGardenShift(db,target,staffId,workDate,workDate+"T"+hour);
  expect(await shift("18:30")).toBe("TEACHING_ASSISTANT");
  expect(await shift("21:00")).toBeNull();
  expect(await activeGardenShift(db,{...target,centerId:other},staffId,workDate,workDate+"T18:30")).toBeNull();
  const student=createCanonicalId<"student_profile">(),person=createCanonicalId<"person">(),selfId=target.selfId;
  await db.batch([
  db.prepare("INSERT INTO persons(id,full_name,created_at,updated_at,version) VALUES(?,'Synthetic Learner',?,?,1)").bind(person,at,at),
  db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(student,at,at),
  db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(student,person,at),
  db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(student,centerId,student,at,userId),
  db.prepare("INSERT INTO pinoria_selfs(id,person_id,created_at,updated_at) VALUES(?,?,?,?)").bind(selfId,person,at,at),
  ]);
  const id = createCanonicalId<"subscription">();
  const enrollmentId = createCanonicalId<"enrollment">();

  await db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,'DRAFT',?,2,?,?,1)")
    .bind(id, student, pathId, workDate, at, at).run();
  await db.prepare("INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,created_at) VALUES(?,?,'PURCHASED',12,?)")
    .bind(createCanonicalId<"service_unit_movement">(), id, at).run();
  await db.prepare("INSERT INTO enrollments(id,subscription_id,running_class_id,effective_from_local_date,effective_until_exclusive_local_date,seat_continuity_key,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,1)")
    .bind(enrollmentId, id, runningClassId, workDate, null, createCanonicalId(), at, at).run();
  await db.prepare("UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=version+1 WHERE id=? AND lifecycle='DRAFT'")
    .bind(at, at, id).run();
  const day=await new SessionFreeClassroomTodayService(db).projectDay({centerId,localDate:workDate,asOfEffectiveInstant:now});
  const lesson=day.occurrences.find(o=>o.runningClassId===runningClassId);
  if(!lesson)throw new Error("Missing assigned Garden classroom");
  expect(lesson.roster).toContainEqual(expect.objectContaining({studentProfileId:student,status:"CANDIDATE"}));
  const assigned={...target,teachingContextKey:lesson.teachingContextKey};
  expect(await gardenClassResponsibility(db,access,principal,proof,assigned)).toBe("TEACHING_ASSISTANT");
  expect(await gardenClassResponsibility(db,access,principal,proof,{...assigned,teachingContextKey:"other"})).toBeNull();
  expect(await db.prepare("SELECT count(*) AS n FROM pinoria_garden_actions WHERE actor_id=?").bind(userId).first()).toMatchObject({n:0});
  const world=createCanonicalId(), instance=createCanonicalId(), pot=body.potId;
  await db.batch([
    db.prepare("INSERT INTO pinoria_worlds(id,world_key,display_name,world_type,status,created_by_user_id,created_at,updated_at) VALUES(?,?,'Garden QA','CORE','ACTIVE',?,?,?)").bind(world,"gardenqa-"+suffix,userId,at,at),
    db.prepare("INSERT INTO pinoria_world_instances(id,student_profile_id,world_id,display_label,status,granted_by_user_id,granted_at,created_at,updated_at) VALUES(?,?,?,'QA','LIVE',?,?,?,?)").bind(instance,student,world,userId,at,at,at),
    db.prepare("INSERT INTO pinoria_garden_templates VALUES(?,1,'ACTIVE','GARDEN-4X5','{}',?,?)").bind(world,userId,at),
    db.prepare("INSERT INTO pinoria_garden_items VALUES(?,?,'POT','QUANTITY')").bind(pot,"POT-QA-"+suffix),
    db.prepare("INSERT INTO pinoria_garden_item_revisions VALUES(?,1,'Pot','{}',?,?)").bind(pot,userId,at),
    db.prepare("INSERT INTO pinoria_garden_item_heads VALUES(?,1,1)").bind(pot),
  ]);
  const crop=createCanonicalId(), seed=createCanonicalId(), expert=createCanonicalId();
  await db.prepare("INSERT INTO pinoria_garden_items VALUES(?,?,'CROP','QUANTITY')").bind(crop,"QA-CROP-"+suffix).run();
  for(const [item,kind,policy,config] of [
    [crop,"CROP","QUANTITY",{}],
    [seed,"SEED","QUANTITY",{crop,units:2,lifecycle:"single",growthMs:1000}],
    [expert,"EXPERT","UNIQUE",{levelCosts:[1,2]}],
  ] as const){
    if(item!==crop)await db.prepare("INSERT INTO pinoria_garden_items VALUES(?,?,?,?)").bind(item,"QA-"+suffix+"-"+kind,kind,policy).run();
    await db.prepare("INSERT INTO pinoria_garden_item_revisions VALUES(?,1,?,?,?,?)").bind(item,kind,JSON.stringify(config),userId,at).run();
    await db.prepare("INSERT INTO pinoria_garden_item_heads VALUES(?,1,1)").bind(item).run();
  }
  for(const [index,kind] of ["INIT","UNLOCK","UNLOCK","UNLOCK","GRANT","GRANT","GRANT"].entries()){
    const grant=[pot,seed,expert][index-4]??null;
    const key=String(index+(assignedCenterLabel==="A"?1:21)).padStart(64,"0");
    await db.prepare("INSERT INTO pinoria_garden_commands(id,world_instance_id,self_id,center_id,actor_user_id,kind,expected_version,world_version,item_id,item_revision,quantity,lane,slot,reason,key_hash,fingerprint,occurred_at) VALUES(?,?,?,?,?,?,?,1,?,?,?,?,?,'QA',?,?,?)")
      .bind(createCanonicalId(),instance,selfId,centerId,userId,kind,index,grant,kind==="GRANT"?1:null,kind==="GRANT"?2:null,kind==="UNLOCK"?1:null,kind==="UNLOCK"?index-1:null,key,key,at).run();
  }
  const {gardenCatalog}=await import("../src/modules/pinoria/application/pinoria-garden-catalog");
  const {gardenActivities}=await import("../src/modules/pinoria/application/pinoria-garden-activity");
  const fixture={...context,environment:"staging" as const,actor:{actorType:"user" as const,actorId:userId,subject:"fixture"}};
  const ho=gardenCatalog(db,fixture,()=>Promise.resolve({surface:"HO",role:"Founder",actorId:userId} as const),"roots");
  const draft=await ho.write({action:"create",kind:"ACTIVITY",key:"class-"+suffix,name:"Class",config:{actions:["pot","formation","plant","swap","replace","harvest"]},reason:"qa",requestKey:"draft-"+suffix});
  await ho.write({action:"publish",itemId:draft.itemId,expected:1,requestKey:"pub-"+suffix,reason:"qa"});
  const ops=gardenActivities(db,fixture,()=>Promise.resolve({surface:"BO",role:"Manager",actorId:userId,centerId} as const));
  const opened=await ops.change({rootId:draft.itemId,expected:0,revision:2,enabled:true,startMs:Date.now()-60000,endMs:Date.now()+60000,requestKey:"open-"+suffix,reason:"qa"});
  const fromRoster=(profile:string,selectedCenter:string=centerId)=>executeTosLearningPasswordRequest(staging,{
    method:"POST",path:"pinoria/garden/students/"+profile+"/snapshot",
    body:{centerId:selectedCenter,runningClassId,teachingContextKey:lesson.teachingContextKey}},token);
  expect(await fromRoster(student)).toMatchObject({status:200,body:{data:{selfId,worldInstanceId:instance,version:7}}});
  expect((await fromRoster(student,other)).status).toBe(403);
  expect((await fromRoster(createCanonicalId())).status).toBe(403);
  const snapshot=(classId:string=runningClassId)=>executeTosLearningPasswordRequest(staging,{
    method:"POST",path:"pinoria/garden/learners/"+selfId+"/worlds/"+instance+"/snapshot",
    body:{centerId,runningClassId:classId,teachingContextKey:lesson.teachingContextKey}},token);
  expect(await snapshot()).toMatchObject({status:200,body:{data:{version:7,team:{unlocked:[1],experts:[{id:expert}],formation:{version:0,lanes:[]}},potStock:[{itemId:pot,quantity:2}],pots:{},emptySlots:["1.1","1.2"],seeds:[{itemId:seed,name:"SEED",quantity:2,revision:1}],placements:[],windows:[{windowId:opened.id}]}}});
  expect((await snapshot(createCanonicalId())).status).toBe(403);
  const mount=(idempotencyKey="garden-mount",patch:Record<string,unknown>={})=>executeTosLearningPasswordRequest(staging,{method:"POST",path:"pinoria/garden/learners/"+selfId+"/worlds/"+instance+"/execute",idempotencyKey,body:{...body,runningClassId,teachingContextKey:lesson.teachingContextKey,windowId:opened.id,version:7,...patch}},token);
  expect((await mount()).status).toBe(200);
  expect((await mount()).status).toBe(200);
  expect((await mount("garden-stale")).status).toBe(409);
  expect((await mount("garden-mount",{reason:"changed"})).status).toBe(409);
  expect((await mount("garden-other-class",{runningClassId:createCanonicalId()})).status).toBe(403);
  const replaceBody={centerId,runningClassId,teachingContextKey:lesson.teachingContextKey,windowId:opened.id,
    version:8,worldVersion:1,kind:"replace",seed:createCanonicalId(),slot:"1.1",revision:1,reason:"QA"};
  const replace=await executeTosLearningPasswordRequest(staging,{method:"POST",
    path:"pinoria/garden/learners/"+selfId+"/worlds/"+instance+"/execute",
    idempotencyKey:"garden-no-loss-confirmation",body:replaceBody},token);
  expect(replace.status).toBe(400);
  // The class shift is still active at the exclusive end of the BO window.
  const activeTime=Date.now();
  vi.setSystemTime(activeTime+60000);
  expect((await fromRoster(student)).status).toBe(403);
  expect((await mount()).status).toBe(403);
  expect((await snapshot()).status).toBe(403);
  vi.setSystemTime(activeTime);
  expect((await mount()).status).toBe(200);
  expect(await db.prepare("SELECT quantity FROM pinoria_garden_inventory WHERE self_id=? AND item_id=?").bind(selfId,pot).first()).toMatchObject({quantity:1});
  const act=(version:number,kind:string,details:Record<string,unknown>)=>executeTosLearningPasswordRequest(staging,{
    method:"POST",path:"pinoria/garden/learners/"+selfId+"/worlds/"+instance+"/execute",
    idempotencyKey:"garden-"+kind,body:{centerId,runningClassId,teachingContextKey:lesson.teachingContextKey,
      windowId:opened.id,worldVersion:1,version,kind,reason:"QA",...details}},token);
  expect((await act(8,"formation",{expectedFormation:0,desired:[{lane:1,expertId:expert}]})).status).toBe(200);
  expect((await act(9,"plant",{slot:"1.1",seed,revision:1})).status).toBe(200);
  expect((await act(10,"swap",{slot:"1.1",to:"1.2"})).status).toBe(200);
  expect(await snapshot()).toMatchObject({status:200,body:{data:{version:11,team:{formation:{version:1,lanes:[{lane:1,expertId:expert}]}},potStock:[{itemId:pot,quantity:1}],pots:{"1.1":{itemId:pot,revision:1}},emptySlots:["1.1"],seeds:[{itemId:seed,quantity:1}],placements:[{slot:"1.2",seed,canHarvest:false}]}}});
  // Use the occupied slot and the last valid seed. A rejected replacement must
  // preserve both the exact plant and the available inventory in each Center.
  const beforeReplacement=await snapshot();
  const attemptReplacement=(version:number,confirmLoss:boolean)=>executeTosLearningPasswordRequest(staging,{
    method:"POST",path:"pinoria/garden/learners/"+selfId+"/worlds/"+instance+"/execute",
    idempotencyKey:"garden-replace-"+version+"-"+String(confirmLoss),
    body:{...replaceBody,slot:"1.2",seed,version,confirmLoss}},token);
  expect((await attemptReplacement(11,false)).status).toBe(400);
  expect((await snapshot()).body).toEqual(beforeReplacement.body);
  expect((await attemptReplacement(10,true)).status).toBe(409);
  expect((await snapshot()).body).toEqual(beforeReplacement.body);
  expect((await act(11,"replace",{slot:"1.2",seed,revision:1,confirmLoss:true})).status).toBe(200);
  vi.setSystemTime(activeTime+2000);
  expect(await snapshot()).toMatchObject({status:200,body:{data:{version:12,placements:[{slot:"1.2",canHarvest:true}]}}});
  const harvest=()=>act(12,"harvest",{slot:"1.2"});
  expect((await harvest()).status).toBe(200);
  expect((await harvest()).status).toBe(200);
  expect(await db.prepare("SELECT quantity FROM pinoria_garden_inventory WHERE self_id=? AND item_id=?").bind(selfId,crop).first()).toMatchObject({quantity:2});
  expect(await snapshot()).toMatchObject({status:200,body:{data:{version:13,emptySlots:["1.1","1.2"],seeds:[],placements:[]}}});
  await db.prepare("DELETE FROM access_role_permissions WHERE role_id=?").bind(gardenRole).run();
  expect((await snapshot()).status).toBe(403);
  await expect(access.authorizeGardenPaActor(principal,center,proof)).rejects.toMatchObject({httpStatus:403});
  expect((await mount()).status).toBe(403);
  expect(await db.prepare("SELECT count(*) AS n FROM pinoria_garden_actions WHERE actor_id=? AND self_id=? AND world_id=?").bind(userId,selfId,instance).first()).toMatchObject({n:6});
});

}
