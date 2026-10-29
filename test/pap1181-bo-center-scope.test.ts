import {env} from "cloudflare:test";
import {expect,it} from "vitest";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {executeBoAccessAsPrincipal} from "../src/transport/bo/bo-transport";
it("PAP1181 BO enforces separate Center A/B scoped read principals",async()=>{
 const db=env.DB,at=new Date().toISOString();
 const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"pap1181-bo-scope@pino.invalid");
 await ensurePermissionRegistry(db,createRequestContext("development"));
 const centerA=createCanonicalId<"center">(),centerB=createCanonicalId<"center">();
 for(const [id,key] of [[centerA,"pap1181-a"],[centerB,"pap1181-b"]] as const)
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,key,key,at,at).run();
 const studentId=createCanonicalId<"student_profile">(),pathId=createCanonicalId<"path_program">(),subscriptionId=createCanonicalId<"subscription">();
 await db.prepare("INSERT INTO student_profiles(id,display_name,birth_precision,status,created_at,updated_at,version) VALUES(?,'PAP1181 cross-center fixture','UNKNOWN','ACTIVE',?,?,1)").bind(studentId,at,at).run();
 await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'FOUNDER_LEGACY','PAP1181-BO-ACL',?)").bind(studentId,centerA,at).run();
 await db.prepare("INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at) VALUES(?,'pap1181-bo-test','PAP1181 path','ACTIVE',?,?)").bind(pathId,at,at).run();
 await db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,weekly_session_commitment,created_at,updated_at) VALUES(?,?,?,'DRAFT',2,?,?)").bind(subscriptionId,studentId,pathId,at,at).run();
 await db.prepare("INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,created_at) VALUES(?,?,'PURCHASED',8,?)").bind(createCanonicalId<"service_unit_movement">(),subscriptionId,at).run();
 await db.prepare("UPDATE subscriptions SET lifecycle='ACTIVE',service_starts_on='2026-10-30',activated_at=?,updated_at=? WHERE id=?").bind(at,at,subscriptionId).run();
 expect((await db.prepare("SELECT count(*) n FROM enrollments WHERE subscription_id=?").bind(subscriptionId).first<{n:number}>())?.n).toBe(0);
 const role=createCanonicalId<"access_role">();
 await db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'pap1181-readonly','PAP1181 read','custom','active',?,?)").bind(role,at,at).run();
 for(const key of ["team.bo.access","student.profile.view","membership.subscription.view"])
  await db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key=?").bind(role,at,key).run();
 for(const centerId of [centerA,centerB]){
  const userId=createCanonicalId<"access_user">();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at).run();
  await db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at,created_by_user_id) VALUES(?,?,?,'CENTER',?,?,'active',?,?)").bind(createCanonicalId<"access_role_assignment">(),userId,role,centerId,at,at,bootstrap.founderUserId).run();
  const principal:AccessPrincipal={userId,staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${userId}`,email:`pap1181-${centerId}@pino.invalid`};
  expect((await executeBoAccessAsPrincipal(env,{method:"GET",path:"learners",body:{},resource:{centerId}},principal)).status).toBe(200);
  const learners=await executeBoAccessAsPrincipal(env,{method:"GET",path:"learners",body:{},resource:{centerId}},principal);
  const subscriptions=await executeBoAccessAsPrincipal(env,{method:"GET",path:"subscriptions",body:{centerId}},principal);
  expect(subscriptions.status).toBe(200);
  expect(JSON.stringify(learners.body).includes(studentId)).toBe(centerId===centerA);
  expect(JSON.stringify(subscriptions.body).includes(subscriptionId)).toBe(centerId===centerA);
  const other=centerId===centerA?centerB:centerA;
  expect((await executeBoAccessAsPrincipal(env,{method:"GET",path:"learners",body:{},resource:{centerId:other}},principal)).status).toBe(403);
 }
});
