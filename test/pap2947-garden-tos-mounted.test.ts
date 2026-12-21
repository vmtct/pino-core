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
  await db.prepare("DELETE FROM access_role_permissions WHERE role_id=?").bind(gardenRole).run();
  await expect(access.authorizeGardenPaActor(principal,center,proof)).rejects.toMatchObject({httpStatus:403});
  expect((await submit(center)).status).toBe(403);
  expect(await db.prepare("SELECT count(*) AS n FROM pinoria_garden_actions WHERE actor_id=?").bind(userId).first()).toMatchObject({n:0});
});
