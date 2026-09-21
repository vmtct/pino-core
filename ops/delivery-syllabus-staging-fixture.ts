import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";

interface BootstrapRow { founder_user_id:string; normalized_email:string }
interface CenterRow { id:string; center_key:string; display_name:string; time_zone:string; status:string }
interface PathRow { id:string; code:string; display_name:string; status:string }
interface RoleRow { id:string; role_key:string; display_name:string; role_type:string; status:string; description:string|null }
interface CredentialRow { user_id:string; password_hash:string; password_salt:string; kdf:string; iterations:number; pepper_version:number }
interface ActorRow { user_id:string; staff_member_id:string|null; user_status:string; staff_status:string|null; email:string|null; display_label:string|null }
interface SyllabusRow { id:string; owner_type:string; owner_id:string; code:string; lifecycle:string }
interface VersionRow { id:string; syllabus_id:string; version_number:number; state:string; title:string }
interface SessionRow { id:string; center_id:string; path_program_id:string; learning_syllabus_version_id:string|null; status:string; version:number }

const ACCOUNT_ID="952c3c8a236f8e4cbcf6ee10b86ad70c";
const DATABASE_ID="a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const SOURCE_EMAIL=(process.env.PINO_STAGING_STAFF_EMAIL??"").trim().toLowerCase();
const token=process.env.CLOUDFLARE_API_TOKEN?.trim();
const context=createRequestContext("staging");

export const DELIVERY_SYLLABUS_FIXTURE={
  centerId:"0199f001-0000-7000-8000-000000000001",
  pathId:"0199f001-0000-7000-8000-000000000002",
  syllabusId:"0199f001-0000-7000-8000-000000000003",
  v1Id:"0199f001-0000-7000-8000-000000000004",
  v2Id:"0199f001-0000-7000-8000-000000000005",
  sessionId:"0199f001-0000-7000-8000-000000000006",
  staffId:"0199f001-0000-7000-8000-000000000007",
  userId:"0199f001-0000-7000-8000-000000000008",
  roleId:"0199f001-0000-7000-8000-000000000009",
  assignmentId:"0199f001-0000-7000-8000-00000000000a",
  targetEmail:"delivery-syllabus-staging-probe@pino.invalid",
} as const;

assert(token,"CLOUDFLARE_API_TOKEN_UNAVAILABLE");
assert(SOURCE_EMAIL,"STAGING_SOURCE_EMAIL_REQUIRED");
assert(SOURCE_EMAIL!==DELIVERY_SYLLABUS_FIXTURE.targetEmail,"STAGING_SOURCE_TARGET_ALIAS");
assertSafeMutationWindow();

const db=createD1RestDatabase({accountId:ACCOUNT_ID,databaseId:DATABASE_ID,token});
await ensurePermissionRegistry(db,context);
const bootstrap=await db.prepare("SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'").first<BootstrapRow>();
assert(bootstrap,"STAGING_FOUNDER_BOOTSTRAP_MISSING");

await ensureCenter();
await ensurePath();
await ensureActor();
await ensureRoleAndAssignment(bootstrap.founder_user_id);
await ensureSyllabus(bootstrap.founder_user_id);
await ensureVersions(bootstrap.founder_user_id);
await ensureSession(bootstrap.founder_user_id);
await verifyPersistedFixture();

console.log(JSON.stringify({
  status:"PASS",
  fixture:"DELIVERY_SYLLABUS_EXACT_VERSION_V1",
  targetEmail:DELIVERY_SYLLABUS_FIXTURE.targetEmail,
  centerId:DELIVERY_SYLLABUS_FIXTURE.centerId,
  pathId:DELIVERY_SYLLABUS_FIXTURE.pathId,
  sessionId:DELIVERY_SYLLABUS_FIXTURE.sessionId,
  boundVersionId:DELIVERY_SYLLABUS_FIXTURE.v1Id,
  newerVersionId:DELIVERY_SYLLABUS_FIXTURE.v2Id,
}));

async function ensureCenter(){
  const rows=await db.prepare("SELECT id,center_key,display_name,time_zone,status FROM centers WHERE id=? OR center_key='staging-delivery-syllabus'").bind(DELIVERY_SYLLABUS_FIXTURE.centerId).all<CenterRow>();
  assert(rows.results.length<=1,"STAGING_DELIVERY_CENTER_AMBIGUOUS");
  if(!rows.results.length){
    assertSafeMutationWindow(); const at=new Date().toISOString();
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'staging-delivery-syllabus','Staging Delivery Syllabus','Asia/Ho_Chi_Minh','active',?,?)").bind(DELIVERY_SYLLABUS_FIXTURE.centerId,at,at).run();
    return;
  }
  const row=rows.results[0]!;
  assert(row.id===DELIVERY_SYLLABUS_FIXTURE.centerId&&row.center_key==="staging-delivery-syllabus"&&row.display_name==="Staging Delivery Syllabus"&&row.time_zone==="Asia/Ho_Chi_Minh"&&row.status==="active","STAGING_DELIVERY_CENTER_DRIFT");
}

async function ensurePath(){
  const rows=await db.prepare("SELECT id,code,display_name,status FROM path_programs WHERE id=? OR code='staging-delivery-syllabus'").bind(DELIVERY_SYLLABUS_FIXTURE.pathId).all<PathRow>();
  assert(rows.results.length<=1,"STAGING_DELIVERY_PATH_AMBIGUOUS");
  if(!rows.results.length){
    assertSafeMutationWindow(); const at=new Date().toISOString();
    await db.prepare("INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,'staging-delivery-syllabus','Staging Delivery Syllabus','ACTIVE',?,?,1)").bind(DELIVERY_SYLLABUS_FIXTURE.pathId,at,at).run();
    return;
  }
  const row=rows.results[0]!;
  assert(row.id===DELIVERY_SYLLABUS_FIXTURE.pathId&&row.code==="staging-delivery-syllabus"&&row.display_name==="Staging Delivery Syllabus"&&row.status==="ACTIVE","STAGING_DELIVERY_PATH_DRIFT");
}

async function ensureActor(){
  const source=await db.prepare("SELECT user_id,password_hash,password_salt,kdf,iterations,pepper_version FROM access_staff_password_credentials WHERE login_identifier=?").bind(SOURCE_EMAIL).first<CredentialRow>();
  assert(source,"STAGING_SOURCE_CREDENTIAL_UNAVAILABLE");
  const existing=await db.prepare(`SELECT u.id user_id,u.staff_member_id,u.status user_status,w.status staff_status,w.email,w.display_label
    FROM access_users u LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id
    WHERE u.id=? OR w.email=?`).bind(DELIVERY_SYLLABUS_FIXTURE.userId,DELIVERY_SYLLABUS_FIXTURE.targetEmail).all<ActorRow>();
  assert(existing.results.length<=1,"STAGING_DELIVERY_ACTOR_AMBIGUOUS");
  const at=new Date().toISOString();
  if(!existing.results.length){
    assertSafeMutationWindow();
    await db.batch([
      db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,email,role_label,created_at,updated_at) VALUES(?,'Staging Delivery Syllabus Probe','active',?,'STAGING_DELIVERY_SYLLABUS_V1',?,?)").bind(DELIVERY_SYLLABUS_FIXTURE.staffId,DELIVERY_SYLLABUS_FIXTURE.targetEmail,at,at),
      db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(DELIVERY_SYLLABUS_FIXTURE.userId,DELIVERY_SYLLABUS_FIXTURE.staffId,at,at),
      db.prepare(`INSERT INTO access_staff_password_credentials(user_id,login_identifier,password_hash,password_salt,kdf,iterations,pepper_version,failed_attempt_count,locked_until,configured_at,updated_at,version)
        VALUES(?,?,?,?,?,?,?,0,NULL,?,?,1)`).bind(DELIVERY_SYLLABUS_FIXTURE.userId,DELIVERY_SYLLABUS_FIXTURE.targetEmail,source.password_hash,source.password_salt,source.kdf,source.iterations,source.pepper_version,at,at),
    ]);
    return;
  }
  const row=existing.results[0]!;
  assert(row.user_id===DELIVERY_SYLLABUS_FIXTURE.userId&&row.staff_member_id===DELIVERY_SYLLABUS_FIXTURE.staffId&&row.user_status==="active"&&row.staff_status==="active"&&row.email===DELIVERY_SYLLABUS_FIXTURE.targetEmail&&row.display_label==="Staging Delivery Syllabus Probe","STAGING_DELIVERY_ACTOR_DRIFT");
  const target=await db.prepare("SELECT password_hash,password_salt,kdf,iterations,pepper_version FROM access_staff_password_credentials WHERE user_id=? AND login_identifier=?").bind(DELIVERY_SYLLABUS_FIXTURE.userId,DELIVERY_SYLLABUS_FIXTURE.targetEmail).first<Omit<CredentialRow,"user_id">>();
  assert(target,"STAGING_DELIVERY_TARGET_CREDENTIAL_MISSING");
  if(target.password_hash!==source.password_hash||target.password_salt!==source.password_salt||target.kdf!==source.kdf||target.iterations!==source.iterations||target.pepper_version!==source.pepper_version){
    assertSafeMutationWindow();
    await db.prepare("UPDATE access_staff_password_credentials SET password_hash=?,password_salt=?,kdf=?,iterations=?,pepper_version=?,failed_attempt_count=0,locked_until=NULL,updated_at=?,version=version+1 WHERE user_id=?").bind(source.password_hash,source.password_salt,source.kdf,source.iterations,source.pepper_version,at,DELIVERY_SYLLABUS_FIXTURE.userId).run();
    await db.prepare("UPDATE access_staff_sessions SET revoked_at=?,revocation_reason='staging delivery credential reconciled',version=version+1 WHERE user_id=? AND revoked_at IS NULL").bind(at,DELIVERY_SYLLABUS_FIXTURE.userId).run();
  }
}

async function ensureRoleAndAssignment(founderUserId:string){
  const permission=await db.prepare("SELECT id,permission_key FROM access_permissions WHERE permission_key='session.evidence.submit'").first<{id:string;permission_key:string}>();
  assert(permission,"STAGING_DELIVERY_PERMISSION_MISSING");
  const roleRows=await db.prepare("SELECT id,role_key,display_name,role_type,status,description FROM access_roles WHERE id=? OR role_key='delivery-syllabus-staging-probe'").bind(DELIVERY_SYLLABUS_FIXTURE.roleId).all<RoleRow>();
  assert(roleRows.results.length<=1,"STAGING_DELIVERY_ROLE_AMBIGUOUS");
  const at=new Date().toISOString();
  if(!roleRows.results.length){
    assertSafeMutationWindow();
    await db.batch([
      db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,description,created_at,updated_at,archived_at) VALUES(?,'delivery-syllabus-staging-probe','Delivery Syllabus Staging Probe','custom','active','STAGING_DELIVERY_SYLLABUS_V1: TOS exact-version proof',?,?,NULL)").bind(DELIVERY_SYLLABUS_FIXTURE.roleId,at,at),
      db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)").bind(DELIVERY_SYLLABUS_FIXTURE.roleId,permission.id,at),
    ]);
  }else{
    const role=roleRows.results[0]!;
    assert(role.id===DELIVERY_SYLLABUS_FIXTURE.roleId&&role.role_key==="delivery-syllabus-staging-probe"&&role.display_name==="Delivery Syllabus Staging Probe"&&role.role_type==="custom"&&role.status==="active"&&role.description==="STAGING_DELIVERY_SYLLABUS_V1: TOS exact-version proof","STAGING_DELIVERY_ROLE_DRIFT");
    const permissions=await db.prepare("SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=? ORDER BY p.permission_key").bind(DELIVERY_SYLLABUS_FIXTURE.roleId).all<{permission_key:string}>();
    assert(JSON.stringify(permissions.results.map(x=>x.permission_key))===JSON.stringify(["session.evidence.submit"]),"STAGING_DELIVERY_ROLE_PERMISSION_DRIFT");
  }
  const assignments=await db.prepare("SELECT id,user_id,role_id,scope_type,scope_id,status FROM access_role_assignments WHERE user_id=? AND status='active'").bind(DELIVERY_SYLLABUS_FIXTURE.userId).all<{id:string;user_id:string;role_id:string;scope_type:string;scope_id:string|null;status:string}>();
  const exact=assignments.results.filter(x=>x.id===DELIVERY_SYLLABUS_FIXTURE.assignmentId&&x.role_id===DELIVERY_SYLLABUS_FIXTURE.roleId&&x.scope_type==="CENTER"&&x.scope_id===DELIVERY_SYLLABUS_FIXTURE.centerId);
  assert(assignments.results.length===exact.length,"STAGING_DELIVERY_ACTOR_AUTHORITY_DRIFT");
  if(!exact.length){
    assertSafeMutationWindow();
    await db.prepare(`INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,effective_until,status,created_at,created_by_user_id,removed_at,removed_by_user_id)
      VALUES(?,?,?,'CENTER',?,?,NULL,'active',?,?,NULL,NULL)`).bind(DELIVERY_SYLLABUS_FIXTURE.assignmentId,DELIVERY_SYLLABUS_FIXTURE.userId,DELIVERY_SYLLABUS_FIXTURE.roleId,DELIVERY_SYLLABUS_FIXTURE.centerId,at,at,founderUserId).run();
  }
}

async function ensureSyllabus(founderUserId:string){
  const rows=await db.prepare("SELECT id,owner_type,owner_id,code,lifecycle FROM learning_syllabi WHERE id=? OR (owner_type='HOUSE_PATH' AND owner_id=? AND code='staging-delivery-syllabus')").bind(DELIVERY_SYLLABUS_FIXTURE.syllabusId,DELIVERY_SYLLABUS_FIXTURE.pathId).all<SyllabusRow>();
  assert(rows.results.length<=1,"STAGING_DELIVERY_SYLLABUS_AMBIGUOUS");
  if(!rows.results.length){
    assertSafeMutationWindow(); const at=new Date().toISOString();
    await db.prepare("INSERT INTO learning_syllabi(id,owner_type,owner_id,code,lifecycle,revision,created_by_user_id,created_at) VALUES(?,'HOUSE_PATH',?,'staging-delivery-syllabus','ACTIVE',1,?,?)").bind(DELIVERY_SYLLABUS_FIXTURE.syllabusId,DELIVERY_SYLLABUS_FIXTURE.pathId,founderUserId,at).run();
    return;
  }
  const row=rows.results[0]!;
  assert(row.id===DELIVERY_SYLLABUS_FIXTURE.syllabusId&&row.owner_type==="HOUSE_PATH"&&row.owner_id===DELIVERY_SYLLABUS_FIXTURE.pathId&&row.code==="staging-delivery-syllabus"&&row.lifecycle==="ACTIVE","STAGING_DELIVERY_SYLLABUS_DRIFT");
}

async function ensureVersions(founderUserId:string){
  const rows=await db.prepare("SELECT id,syllabus_id,version_number,state,title FROM learning_syllabus_versions WHERE syllabus_id=? ORDER BY version_number").bind(DELIVERY_SYLLABUS_FIXTURE.syllabusId).all<VersionRow>();
  if(!rows.results.length){
    assertSafeMutationWindow(); const at=new Date().toISOString();
    await db.batch([
      db.prepare("INSERT INTO learning_syllabus_versions(id,syllabus_id,version_number,state,title,tags_json,revision,created_by_user_id,created_at,updated_at,published_by_user_id,published_at) VALUES(?,?,1,'PUBLISHED','Staging exact V1','[]',1,?,?,?,?,?)").bind(DELIVERY_SYLLABUS_FIXTURE.v1Id,DELIVERY_SYLLABUS_FIXTURE.syllabusId,founderUserId,at,at,founderUserId,at),
      db.prepare("INSERT INTO learning_syllabus_versions(id,syllabus_id,version_number,state,title,tags_json,revision,created_by_user_id,created_at,updated_at,published_by_user_id,published_at) VALUES(?,?,2,'PUBLISHED','Staging newer V2','[]',1,?,?,?,?,?)").bind(DELIVERY_SYLLABUS_FIXTURE.v2Id,DELIVERY_SYLLABUS_FIXTURE.syllabusId,founderUserId,at,at,founderUserId,at),
    ]);
    return;
  }
  assert(rows.results.length===2,"STAGING_DELIVERY_VERSION_COUNT_DRIFT");
  const [v1,v2]=rows.results;
  assert(v1?.id===DELIVERY_SYLLABUS_FIXTURE.v1Id&&v1.version_number===1&&v1.state==="PUBLISHED"&&v1.title==="Staging exact V1","STAGING_DELIVERY_V1_DRIFT");
  assert(v2?.id===DELIVERY_SYLLABUS_FIXTURE.v2Id&&v2.version_number===2&&v2.state==="PUBLISHED"&&v2.title==="Staging newer V2","STAGING_DELIVERY_V2_DRIFT");
}

async function ensureSession(founderUserId:string){
  const row=await db.prepare("SELECT id,center_id,path_program_id,learning_syllabus_version_id,status,version FROM sessions WHERE id=?").bind(DELIVERY_SYLLABUS_FIXTURE.sessionId).first<SessionRow>();
  if(!row){
    assertSafeMutationWindow(); const at=new Date().toISOString();
    await db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at,learning_syllabus_version_id)
      VALUES(?,?,?,'2099-01-01','2099-01-01T09:00','2099-01-01T10:00','2099-01-01T02:00:00.000Z','2099-01-01T03:00:00.000Z','Asia/Ho_Chi_Minh','[]','SCHEDULED',1,?,?,?,?)`).bind(DELIVERY_SYLLABUS_FIXTURE.sessionId,DELIVERY_SYLLABUS_FIXTURE.centerId,DELIVERY_SYLLABUS_FIXTURE.pathId,founderUserId,at,at,DELIVERY_SYLLABUS_FIXTURE.v1Id).run();
    return;
  }
  assert(row.center_id===DELIVERY_SYLLABUS_FIXTURE.centerId&&row.path_program_id===DELIVERY_SYLLABUS_FIXTURE.pathId&&row.learning_syllabus_version_id===DELIVERY_SYLLABUS_FIXTURE.v1Id&&row.status==="SCHEDULED","STAGING_DELIVERY_SESSION_DRIFT");
}


async function verifyPersistedFixture(){
  const center=await db.prepare("SELECT id,center_key,display_name,time_zone,status FROM centers WHERE id=?").bind(DELIVERY_SYLLABUS_FIXTURE.centerId).first<CenterRow>();
  assert(center&&center.id===DELIVERY_SYLLABUS_FIXTURE.centerId&&center.center_key==="staging-delivery-syllabus"&&center.status==="active","STAGING_DELIVERY_CENTER_VERIFY_FAILED");
  const versions=await db.prepare("SELECT id,syllabus_id,version_number,state,title FROM learning_syllabus_versions WHERE syllabus_id=? ORDER BY version_number").bind(DELIVERY_SYLLABUS_FIXTURE.syllabusId).all<VersionRow>();
  assert(versions.results.length===2,"STAGING_DELIVERY_VERSION_VERIFY_COUNT_FAILED");
  const [v1,v2]=versions.results;
  assert(v1?.id===DELIVERY_SYLLABUS_FIXTURE.v1Id&&v1.version_number===1&&v1.state==="PUBLISHED"&&v1.title==="Staging exact V1","STAGING_DELIVERY_V1_VERIFY_FAILED");
  assert(v2?.id===DELIVERY_SYLLABUS_FIXTURE.v2Id&&v2.version_number===2&&v2.state==="PUBLISHED"&&v2.title==="Staging newer V2","STAGING_DELIVERY_V2_VERIFY_FAILED");
  const session=await db.prepare("SELECT id,center_id,path_program_id,learning_syllabus_version_id,status,version FROM sessions WHERE id=?").bind(DELIVERY_SYLLABUS_FIXTURE.sessionId).first<SessionRow>();
  assert(session&&session.center_id===DELIVERY_SYLLABUS_FIXTURE.centerId&&session.path_program_id===DELIVERY_SYLLABUS_FIXTURE.pathId&&session.learning_syllabus_version_id===DELIVERY_SYLLABUS_FIXTURE.v1Id&&session.status==="SCHEDULED","STAGING_DELIVERY_SESSION_VERIFY_FAILED");
}

function currentMinute(){
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Ho_Chi_Minh",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date()).map(p=>[p.type,p.value]));
  return `${parts.hour}:${parts.minute}`;
}
function assertSafeMutationWindow(){const minute=currentMinute();assert(!(minute>="23:30"&&minute<="23:59"),"STAGING_DELIVERY_UNSAFE_MUTATION_WINDOW");}
function assert(value:unknown,code:string):asserts value{if(!value)throw new Error(code);}
