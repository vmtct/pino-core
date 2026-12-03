import { randomInt, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { getPlatformProxy } from "wrangler";
import { StaffRegistrationService, type StaffRegistrationSubmissionInput } from "../src/app/staff-registration-service";
import { createTeamRegistrationClient, requireTeamStagingUrl, type TeamRegistrationClient } from "./workforce-onboarding-staging-registration";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import type { BoAccessRequest, BoAccessResponse } from "../src/transport/bo/bo-transport";
import type { StaffPinResponse } from "../src/transport/tos/staff-pin-transport";
import type { WorkforceRequest, WorkforceResponse } from "../src/transport/workforce/workforce-transport";

interface ProbeEnv {
  DB: D1Database;
  BO_ACCESS: { executeWithStaffPassword(request: BoAccessRequest, token: string): Promise<BoAccessResponse> };
  STAFF_PASSWORD: { login(input:{email:string;password:string}):Promise<{token:string;userId:string;staffMemberId:string|null;email:string;founderBootstrapCreated:boolean;founderPasswordCredentialCreated:boolean}> };
  STAFF_PIN: {
    statusWithStaffPassword(token:string):Promise<StaffPinResponse>;
    configureWithStaffPassword(token:string,input:{pin:string}):Promise<StaffPinResponse>;
    login(input:{loginIdentifier:string;pin:string}):Promise<StaffPinResponse>;
  };
  WORKFORCE: { executeWithStaffPassword(request: WorkforceRequest, token:string):Promise<WorkforceResponse> };
}
interface BootstrapRow { founder_user_id:string; normalized_email:string }
interface RoleRow { id:string; status:string }
const CORE_SHA=requiredSha(process.env.CORE_SHA);
const RUN_KEY=requiredRunKey(process.env.GITHUB_RUN_ID,process.env.GITHUB_RUN_ATTEMPT);
const FIXTURE_KEY=`${CORE_SHA.slice(0,12)}-${RUN_KEY}`;
const MANAGER_EMAIL=`greenfield-manager-${FIXTURE_KEY}@pino.invalid`;
const MANAGER_PASSWORD=`Pino-Manager-${randomUUID()}!`;
const STAFF_EMAIL=`greenfield-onboarding-${FIXTURE_KEY}@pino.invalid`;
const STAFF_PASSWORD=`Pino-Staff-${randomUUID()}!`;
const STAFF_PIN_CODE=String(randomInt(0,1_000_000)).padStart(6,"0");
const MANAGER_ROLE_KEY="workforce-onboarding-greenfield-staging-manager";
const SELF_ROLE_KEY="workforce-tos-self-service-staging";
const MANAGER_PERMISSIONS=["team.bo.access","access.role.view","access.user.view","staff.record.view","staff.record.create","access.user.manage","access.role.assign"] as const;
const SELF_PERMISSIONS=["staff.profile.view_self","staff.profile.update_self","staff.schedule.view_self","staff.timekeeping.view_self","staff.timekeeping.record_self","workforce.availability.submit"] as const;
const context=createRequestContext("staging");
const TEAM_AUTH_FILE=requiredAuthFile(process.env.STAGING_TEAM_AUTH_FILE,process.env.RUNNER_TEMP);
const registration=createTeamRegistrationClient(requireTeamStagingUrl(process.env.TEAM_STAGING_URL));
const platform=await getPlatformProxy<ProbeEnv>({configPath:"ops/wrangler.workforce-onboarding-staging.jsonc",remoteBindings:true,persist:false,envFiles:[]});

try{
  const {DB:db,BO_ACCESS:bo,STAFF_PASSWORD:passwords,STAFF_PIN:pins,WORKFORCE:workforce}=platform.env;
  assert(db&&bo&&passwords&&pins&&workforce,"STAGING_BINDING_UNAVAILABLE");
  const founder=await founderPrincipal(db,passwords);
  assert((await bo.executeWithStaffPassword({method:"GET",path:"ho/admission"},founder.token)).status===200,"STAGING_FOUNDER_ADMISSION_FAILED");
  await ensurePermissionRegistry(db,context);
  const access=new AccessService(db);
  const bootstrapRegistration=new StaffRegistrationService(db);
  await bootstrapRegistration.setIntakeEnabled(context,founder.principal,true);
  const managerRoleId=await ensureRole(db,access,founder.principal,MANAGER_ROLE_KEY,"Workforce Onboarding Greenfield Staging Manager",MANAGER_PERMISSIONS);
  const managerUserId=await ensureManager(db,access,founder.principal,registration,bootstrapRegistration,managerRoleId,bo,founder.token);
  const selfRoleId=await ensureRole(db,access,founder.principal,SELF_ROLE_KEY,"Workforce Self-Service Staging",SELF_PERMISSIONS);
  const managerLogin=await passwords.login({email:MANAGER_EMAIL,password:MANAGER_PASSWORD});
  assert(managerLogin.userId===managerUserId&&managerLogin.staffMemberId,"MANAGER_LOGIN_PRINCIPAL_DRIFT");
  const intake=await bo.executeWithStaffPassword({method:"POST",path:"workforce/staff-registration-settings",body:{enabled:true}},managerLogin.token);
  assert(intake.status===200,"REGISTRATION_INTAKE_ENABLE_FAILED");
  assert((await registration.status()).enabled,"REGISTRATION_INTAKE_NOT_ENABLED");

  const submission=submissionFor(STAFF_EMAIL,STAFF_PASSWORD);
  const submitted=await registration.submit(submission);
  assert(submitted.status==="PENDING","REGISTRATION_SUBMIT_FAILED");
  const queue=requireDataArray(await bo.executeWithStaffPassword({method:"GET",path:"workforce/staff-registration-requests"},managerLogin.token),200,"REGISTRATION_QUEUE_FAILED");
  const pending=queue.map(record).find((row)=>row.email===STAFF_EMAIL);
  assert(pending,"REGISTRATION_PENDING_NOT_FOUND");
  const requestId=canonicalString(pending.id,"REGISTRATION_REQUEST_ID_INVALID");
  const approveRequest:BoAccessRequest={method:"POST",path:`workforce/staff-registration-requests/${requestId}/approve`,idempotencyKey:`approve-${FIXTURE_KEY}`,body:{assignments:[{roleId:selfRoleId,scopeType:"GLOBAL",scopeId:null}]}};
  const approved=requireDataRecord(await bo.executeWithStaffPassword(approveRequest,managerLogin.token),201,"REGISTRATION_APPROVE_FAILED");
  const replay=requireDataRecord(await bo.executeWithStaffPassword(approveRequest,managerLogin.token),201,"REGISTRATION_APPROVE_REPLAY_FAILED");
  assert(JSON.stringify(approved)===JSON.stringify(replay),"REGISTRATION_APPROVE_REPLAY_DRIFT");
  assert(approved.authenticationMethod==="LOCAL_PASSWORD"&&approved.accessState==="PROVISIONED_PASSWORD_READY","REGISTRATION_APPROVAL_AUTH_STATE_INVALID");

  const staffLogin=await passwords.login({email:STAFF_EMAIL,password:STAFF_PASSWORD});
  assert(staffLogin.staffMemberId,"REGISTRATION_STAFF_LOGIN_MISSING_STAFF");
  const pinStatus=requirePinData(await pins.statusWithStaffPassword(staffLogin.token),200,"STAFF_PIN_STATUS_FAILED");
  if(pinStatus.state==="NOT_CONFIGURED") requirePinData(await pins.configureWithStaffPassword(staffLogin.token,{pin:STAFF_PIN_CODE}),200,"STAFF_PIN_CONFIGURE_FAILED");
  const pinLogin=requirePinData<{token:string;expiresAt:string;principal:Record<string,unknown>}>(await pins.login({loginIdentifier:STAFF_EMAIL,pin:STAFF_PIN_CODE}),200,"STAFF_PIN_LOGIN_FAILED");
  assert(pinLogin.token&&typeof pinLogin.token==="string","STAFF_PIN_SESSION_MISSING");
  const workforceContext=requireWorkforceData(await workforce.executeWithStaffPassword({method:"GET",path:"context"},staffLogin.token),200,"WORKFORCE_CONTEXT_FAILED");
  assert(workforceContext.userId===staffLogin.userId&&workforceContext.staffMemberId===staffLogin.staffMemberId,"WORKFORCE_CONTEXT_PRINCIPAL_DRIFT");
  const profile=requireWorkforceData(await workforce.executeWithStaffPassword({method:"GET",path:"profile"},staffLogin.token),200,"WORKFORCE_PROFILE_FAILED");
  assert(profile.id===staffLogin.staffMemberId&&profile.status==="active","WORKFORCE_PROFILE_INVALID");

  const audit=(await db.prepare(`SELECT action FROM audit_events WHERE subject_id IN (?,?) AND action IN ('ACCESS_STAFF_PASSWORD_PROVISIONED','WORKFORCE_STAFF_REGISTRATION_APPROVED') ORDER BY action`).bind(staffLogin.userId,requestId).all<{action:string}>()).results.map((row)=>row.action);
  assert(audit.includes("ACCESS_STAFF_PASSWORD_PROVISIONED"),"PASSWORD_PROVISION_AUDIT_MISSING");
  assert(audit.includes("WORKFORCE_STAFF_REGISTRATION_APPROVED"),"REGISTRATION_APPROVAL_AUDIT_MISSING");
  await writeFile(TEAM_AUTH_FILE,JSON.stringify({email:STAFF_EMAIL,password:STAFF_PASSWORD}),{encoding:"utf8",mode:0o600});

  console.log(JSON.stringify({status:"PASS",managerLogin:true,staffMemberId:staffLogin.staffMemberId,userId:staffLogin.userId,authentication:"LOCAL_PASSWORD",pinConfigured:true,registrationRequestId:requestId,managerRole:MANAGER_ROLE_KEY,selfRole:SELF_ROLE_KEY}));
}finally{await platform.dispose();}

async function founderPrincipal(db:D1Database,passwords:ProbeEnv["STAFF_PASSWORD"]):Promise<{principal:AccessPrincipal;token:string}>{
  const clean=process.env.REQUIRE_CLEAN_FOUNDER_BOOTSTRAP==="true";
  const email=requiredEmail(process.env.PINO_STAGING_FOUNDER_EMAIL);
  const password=requiredPassword(process.env.PINO_STAGING_FOUNDER_PASSWORD);
  const before=await db.prepare(`SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'`).first<BootstrapRow>();
  if(clean){
    assert(!before,"STAGING_FOUNDER_BOOTSTRAP_NOT_CLEAN");
  }else{
    assert(before,"STAGING_FOUNDER_BOOTSTRAP_MISSING");
    assert(before.normalized_email===email,"STAGING_FOUNDER_BOOTSTRAP_LOGIN_DRIFT");
    const existing=await db.prepare("SELECT 1 present FROM access_staff_password_credentials WHERE user_id=? AND login_identifier=?").bind(before.founder_user_id,email).first<{present:number}>();
    assert(existing,"STAGING_FOUNDER_EXISTING_CREDENTIAL_REQUIRED");
  }
  const login=await passwords.login({email,password});
  if(clean){
    assert(login.founderBootstrapCreated===true,"STAGING_FOUNDER_NOT_CREATED_BY_REVIEWED_RUNTIME");
    assert(login.founderPasswordCredentialCreated===true,"STAGING_FOUNDER_PASSWORD_NOT_CREATED_BY_REVIEWED_RUNTIME");
  }else{
    assert(login.founderBootstrapCreated===false&&login.founderPasswordCredentialCreated===false,"STAGING_FOUNDER_UNEXPECTED_BOOTSTRAP");
  }
  assert(login.staffMemberId===null,"STAGING_FOUNDER_BOOTSTRAP_STAFF_LINK_INVALID");
  const row=await db.prepare(`SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'`).first<BootstrapRow>();
  assert(row&&login.userId===row.founder_user_id&&login.email===row.normalized_email&&row.normalized_email===email,"STAGING_FOUNDER_BOOTSTRAP_LOGIN_DRIFT");
  assert(clean||before?.founder_user_id===row.founder_user_id,"STAGING_FOUNDER_IDENTITY_DRIFT");
  assert(login.token,"STAGING_FOUNDER_SESSION_MISSING");
  return{principal:{userId:parseCanonicalId<"access_user">(row.founder_user_id),staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${row.founder_user_id}`,email:row.normalized_email},token:login.token};
}

async function ensureManager(
  db:D1Database,
  access:AccessService,
  founder:AccessPrincipal,
  registration:TeamRegistrationClient,
  bootstrapRegistration:StaffRegistrationService,
  managerRoleId:CanonicalId<"access_role">,
  bo:ProbeEnv["BO_ACCESS"],
  founderToken:string,
){
  const row=await db.prepare(`SELECT u.id user_id,u.staff_member_id,u.status,w.status staff_status FROM access_staff_password_credentials p JOIN access_users u ON u.id=p.user_id LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id WHERE p.login_identifier=?`).bind(MANAGER_EMAIL).first<{user_id:string;staff_member_id:string|null;status:string;staff_status:string|null}>();
  if(row){
    assert(row.status==="active"&&row.staff_member_id&&row.staff_status==="active","STAGING_MANAGER_INVALID");
    const userId=parseCanonicalId<"access_user">(row.user_id),staffMemberId=parseCanonicalId<"staff_member">(row.staff_member_id);
    await access.validatePrincipal({userId,staffMemberId,externalProvider:"local_password",externalSubject:`local-password:${userId}`,email:MANAGER_EMAIL});
    await ensureGlobalAssignment(db,access,founder,userId,managerRoleId);
    return userId;
  }
  const submitted=await registration.submit(submissionFor(MANAGER_EMAIL,MANAGER_PASSWORD,`Staging Workforce Manager ${FIXTURE_KEY}`));
  assert(submitted.status==="PENDING","STAGING_MANAGER_REGISTRATION_SUBMIT_FAILED");
  const pending=(await bootstrapRegistration.listPending(founder)).find((request)=>request.email===MANAGER_EMAIL);
  assert(pending,"STAGING_MANAGER_PENDING_NOT_FOUND");
  // The canonical approval decrypts original evidence only inside the Core runtime.
  const approval=requireDataRecord(await bo.executeWithStaffPassword({method:"POST",path:`workforce/staff-registration-requests/${pending.id}/approve`,idempotencyKey:`staging-manager-${FIXTURE_KEY}`,body:{assignments:[{roleId:managerRoleId,scopeType:"GLOBAL",scopeId:null}],pinoriaIdentity:{mode:"CREATE_STAFF_ONLY_PERSON"}}},founderToken),201,"STAGING_MANAGER_APPROVAL_FAILED");
  assert(approval.authenticationMethod==="LOCAL_PASSWORD"&&approval.accessState==="PROVISIONED_PASSWORD_READY","STAGING_MANAGER_AUTH_STATE_INVALID");
  assert(approval.registrationRequestId===pending.id&&approval.status==="APPROVED","STAGING_MANAGER_APPROVAL_RECEIPT_DRIFT");
  return parseCanonicalId<"access_user">(canonicalString(approval.userId,"STAGING_MANAGER_APPROVAL_USER_INVALID"));
}
async function ensureRole(db:D1Database,access:AccessService,founder:AccessPrincipal,key:string,label:string,permissions:readonly string[]):Promise<CanonicalId<"access_role">>{
  const existing=await db.prepare(`SELECT id,status FROM access_roles WHERE role_key=?`).bind(key).first<RoleRow>();
  if(existing){assert(existing.status==="active",`ROLE_INACTIVE_${key}`);return parseCanonicalId<"access_role">(existing.id);}
  return access.createRole(context,founder,{roleKey:key,displayName:label,permissionKeys:[...permissions]});
}
async function ensureGlobalAssignment(db:D1Database,access:AccessService,founder:AccessPrincipal,userId:CanonicalId<"access_user">,roleId:CanonicalId<"access_role">){
  const row=await db.prepare(`SELECT id FROM access_role_assignments WHERE user_id=? AND role_id=? AND scope_type='GLOBAL' AND scope_id IS NULL AND status='active' LIMIT 1`).bind(userId,roleId).first<{id:string}>();
  if(!row)await access.assignRole(context,founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});
}
function submissionFor(email:string,password:string,displayLabel=`Greenfield Staff ${FIXTURE_KEY}`):StaffRegistrationSubmissionInput{
  const front=new Uint8Array([1,2,3,4]).buffer,back=new Uint8Array([5,6,7,8]).buffer;
  return{displayLabel,email,password,mobile:"0900000000",dateOfBirth:"1995-05-15",currentAddress:"Can Tho, Viet Nam",governmentIdNumber:"079123456789",bankName:"Vietcombank",bankAccountNumber:"1234567890",bankAccountHolder:"GREENFIELD STAFF",bankBranch:null,governmentIdFront:{fileName:"cccd-front.jpg",mimeType:"image/jpeg",byteSize:front.byteLength,body:front},governmentIdBack:{fileName:"cccd-back.jpg",mimeType:"image/jpeg",byteSize:back.byteLength,body:back}};
}
function requireDataRecord(response:BoAccessResponse,status:number,code:string){assert(response.status===status,`${code}_${response.status}`);return record(record(response.body).data);}
function requireDataArray(response:BoAccessResponse,status:number,code:string):unknown[]{assert(response.status===status,`${code}_${response.status}`);const value=record(response.body).data;assert(Array.isArray(value),code);return value as unknown[];}
function requireWorkforceData(response:WorkforceResponse,status:number,code:string){assert(response.status===status,`${code}_${response.status}`);return record(record(response.body).data);}
function requirePinData<T extends Record<string,unknown>=Record<string,unknown>>(response:StaffPinResponse,status:number,code:string):T{assert(response.status===status,`${code}_${response.status}`);return record(record(response.body).data) as T;}
function record(value:unknown):Record<string,unknown>{assert(value!==null&&typeof value==="object"&&!Array.isArray(value),"EXPECTED_OBJECT");return value as Record<string,unknown>;}
function canonicalString(value:unknown,code:string){assert(typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value),code);return value;}
function requiredEmail(value:string|undefined){const normalized=value?.trim().toLowerCase()??"";assert(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized),"STAGING_FOUNDER_EMAIL_SOURCE_INVALID");return normalized;}
function requiredPassword(value:string|undefined){const password=value??"";assert(password.length>=10&&password.length<=128,"STAGING_FOUNDER_PASSWORD_SOURCE_INVALID");return password;}
function requiredSha(value:string|undefined){const normalized=value?.trim().toLowerCase()??"";assert(/^[0-9a-f]{40}$/.test(normalized),"CORE_SHA_INVALID");return normalized;}
function requiredRunKey(id:string|undefined,attempt:string|undefined){const a=id?.trim()??"",b=attempt?.trim()??"";assert(/^\d{1,20}$/.test(a)&&/^[1-9]\d{0,5}$/.test(b),"GITHUB_RUN_KEY_INVALID");return`${a}-${b}`;}
function requiredAuthFile(value:string|undefined,runnerTemp:string|undefined){const root=(runnerTemp?.trim()??"").replace(/\/$/,"");const path=value?.trim()??"";assert(root&&path===`${root}/workforce-staging-team-auth.json`,"STAGING_TEAM_AUTH_FILE_INVALID");return path;}
function assert(value:unknown,code:string):asserts value{if(!value)throw new Error(code);}
