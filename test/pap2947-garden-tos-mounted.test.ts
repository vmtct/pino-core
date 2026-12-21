import {activeGardenShift} from "../src/transport/tos/pinoria-garden-classroom";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {env} from "cloudflare:test";
import {it,expect} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {StaffPasswordService} from "../src/modules/access-control/application/staff-password-service";
import {executeTosLearningPasswordRequest} from "../src/transport/tos/tos-transport";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {WorkforceStaffMemberAccessProofProvider} from "../src/modules/workforce/application/staff-member-access-proof-provider";

it("PAP-2947 TOS PA Execution rechecks Center, assignment and Garden grant in one password session",async()=>{
  const db=env.DB, context=createRequestContext("development");
  const pepper="synthetic-PAP2947-pa-fixture-pepper-32", password="QA-Garden-Synthetic-password!";
  await ensurePermissionRegistry(db,context);
  const staffMemberId=createCanonicalId<"staff_member">(), userId=createCanonicalId<"access_user">();
  const center=createCanonicalId<"center">(), other=createCanonicalId<"center">();
  const role=createCanonicalId<"access_role">(), gardenRole=createCanonicalId<"access_role">(), now=new Date().toISOString();
  const email="qa-garden-pa@pino.invalid";
  await db.batch([
    ...[center,other].map(id=>db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,"qa-"+id.slice(-8),"QA "+id.slice(-8),now,now)),
    db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(staffMemberId,email,now,now),
    db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(userId,staffMemberId,now,now),
    db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'pa-staff','PA fixture','custom','active',?,?)").bind(role,now,now),
    db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key IN ('session.roster.view')").bind(role,now),
    db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,'CENTER',?,?,'active',?)").bind(createCanonicalId(),userId,role,center,now,now),
    db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'garden-action','Garden action','custom','active',?,?)").bind(gardenRole,now,now),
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
  const centerId=center, staffId=staffMemberId, at=now, workDate="2026-10-13";
  const pathId=createCanonicalId<"path_program">(), spaceA=createCanonicalId<"learning_space">();
  const runningClassId=createCanonicalId<"running_class">(), templateId=createCanonicalId<"shift_template">();
  const assignmentId=createCanonicalId<"shift_assignment">(), responsibilityId=createCanonicalId<"running_class_responsibility">();
  const code=createCanonicalId().slice(-8);
  await db.batch([
    db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`)
      .bind(pathId, `garden-${code}`, `Garden ${code}`, at, at),
    db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,'Garden A',6,8,'ACTIVE',1,?,?)`)
      .bind(spaceA, centerId, `a-${code}`, at, at),
    db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,2,'18:00','19:30','FIXED_COHORT',90,6,8,'ACTIVE',1,?,?)`)
      .bind(runningClassId, centerId, pathId, spaceA, `Garden ${code}`, at, at),
    db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'Garden Shift','17:30','21:00','ACTIVE',?,?)`)
      .bind(templateId, centerId, `shift-${code}`, at, at),
  ]);
  await db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`)
    .bind(assignmentId, staffId, centerId, workDate, templateId, `${workDate}T17:30`, `${workDate}T21:00`, JSON.stringify({sourceType:'SHIFT_TEMPLATE',shiftTemplateId:templateId}), userId, at, userId, at, at, at).run();
  await db.prepare(`INSERT INTO workforce_running_class_responsibilities(id,shift_assignment_id,role_type,running_class_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at) VALUES(?,?,'TEACHING_ASSISTANT',?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)`)
    .bind(responsibilityId, assignmentId, runningClassId, userId, at, at, at).run();
  const target={centerId,runningClassId,selfId:createCanonicalId<"pinoria_self">(),teachingContextKey:"qa-class"};
  const shift=(hour:string)=>activeGardenShift(db,target,staffId,workDate,workDate+"T"+hour);
  expect(await shift("18:30")).toBe("TEACHING_ASSISTANT");
  expect(await shift("21:00")).toBeNull();
  expect(await activeGardenShift(db,{...target,centerId:other},staffId,workDate,workDate+"T18:30")).toBeNull();
  await db.prepare("DELETE FROM access_role_permissions WHERE role_id=?").bind(gardenRole).run();
  await expect(access.authorizeGardenPaActor(principal,center,proof)).rejects.toMatchObject({httpStatus:403});
  expect((await submit(center)).status).toBe(403);
  expect(await db.prepare("SELECT count(*) AS n FROM pinoria_garden_actions WHERE actor_id=?").bind(userId).first()).toMatchObject({n:0});
});
