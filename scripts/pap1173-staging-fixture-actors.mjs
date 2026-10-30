import {createHash} from "node:crypto";

// Staging-only Actor provisioning, through authenticated Team/Core application APIs.
// No raw database writes, no identity-document fixtures and no Production routes.
const STAGE = {
  bo: "https://bo.staging.pinohouse.art",
  tos: "https://tos.staging.pinohouse.art",
  registration: "https://pino-team-os-staging.minhtri-van42.workers.dev",
  centerId: "0199f001-0000-7000-8000-000000000001",
  centerName: "Staging Delivery Syllabus",
  roleKey: "pap1173-salary-e2e-staging-tos",
  actorDomain: "pino.invalid",
};
const ACTORS = [
  {email: "pap1173-payroll-draft-20261029@pino.invalid", label: "[UI TEST] PAP1173 PAYROLL DRAFT A"},
  {email: "pap1173-payroll-checkout-20261029@pino.invalid", label: "[UI TEST] PAP1173 PAYROLL CHECKOUT B"},
];
const PERMISSIONS = ["staff.profile.view_self","staff.schedule.view_self","staff.timekeeping.view_self","staff.timekeeping.record_self"];
function ensure(test, code){if(!test)throw Error(code)}
function sha(value){return createHash("sha256").update(value).digest("hex")}
function secretFor(email){return sha(process.env.PINO_STAGING_STAFF_PASSWORD+"|PAP1173|"+email)}
async function api(base,path,{method="GET",cookie,body,idempotencyKey}={}){
  const headers=new Headers({"accept":"application/json"});
  if(cookie)headers.set("cookie",cookie);
  if(method!=="GET" && method!=="HEAD")headers.set("origin",new URL(base).origin);
  if(body!==undefined)headers.set("content-type","application/json");
  if(idempotencyKey)headers.set("idempotency-key",idempotencyKey);
  const result=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:"manual"});
  const data=await result.json().catch(()=>null);
  return {status:result.status,data:data?.data,error:data?.error,cookie:result.headers.get("set-cookie")?.split(";")[0]};
}
function requireSuccess(result,key,expected=200){ensure(result.status===expected,key+"_HTTP_"+result.status+(result.error?.code?"_"+result.error.code:""));return result.data}
async function run(){
  ensure(process.env.PINO_FIXTURE_APPROVED==="PAP-1173" && process.env.PINO_CORE_SHA?.match(/^[0-9a-f]{40}$/),"UNAUTHORIZED_STAGING_FIXTURE_RUN");
  ensure(process.env.STAGING_FOUNDER_RECOVERY_PASSWORD?.length>=10 && process.env.PINO_STAGING_STAFF_PASSWORD?.length>=10,"GHA_CUSTODY_SECRET_UNAVAILABLE");
  const reg=requireSuccess(await api(STAGE.registration,"/api/staff-registration"),"STAGING_PUBLIC_REGISTRATION");
  ensure(reg.enabled===true,"STAGING_REGISTRATION_CLOSED");
  const login=await api(STAGE.bo,"/api/staff-auth/login",{method:"POST",body:{email:"minhtri.van42@gmail.com",password:process.env.STAGING_FOUNDER_RECOVERY_PASSWORD}});
  const founder=requireSuccess(login,"STAGING_FOUNDER_LOGIN");
  ensure(login.cookie?.startsWith("pino_staff_password_session="),"FOUNDER_SESSION_COOKIE_MISSING");
  const cookie=login.cookie;
  const ctx=requireSuccess(await api(STAGE.bo,"/api/bo/context",{cookie}),"FOUNDER_CONTEXT");
  ensure(ctx.userId===founder.userId && ctx.email==="minhtri.van42@gmail.com" && ctx.surface==="BO" && ctx.entitled===true,"FOUNDER_CONTEXT_MISMATCH");
  for(const p of ["staff.record.create","access.user.manage","access.role.assign","access.role.create"])ensure(ctx.permissionKeys?.includes(p),"FOUNDER_PERMISSION_MISSING_"+p);
  const centers=requireSuccess(await api(STAGE.bo,"/api/bo/centers",{cookie}),"CENTERS");
  const center=(Array.isArray(centers)?centers:centers.data??[]).find(x=>x.id===STAGE.centerId);
  ensure(center && (center.displayName===STAGE.centerName || center.name===STAGE.centerName),"ISOLATED_CENTER_MISMATCH");
  async function assertLockedSnapshot(){
    const snapshot=requireSuccess(await api(STAGE.bo,"/api/bo/workforce/payroll/periods/01a171ed-eb78-7941-b1de-dd4c020457b7/settlements?centerId="+STAGE.centerId,{cookie}),"IMMUTABLE_SNAPSHOT");
    ensure(snapshot.settlements?.length===1 && snapshot.settlements[0]?.id==="01a185d3-f3d4-70c9-9f8b-bc24c114e7c8" && snapshot.settlements[0]?.amountMinor===62400 && snapshot.settlements[0]?.status==="FINALIZED" && !snapshot.settlements[0]?.paidAt, "PROTECTED_FINANCIAL_SNAPSHOT_DRIFT");
  }
  await assertLockedSnapshot();
  const roles=requireSuccess(await api(STAGE.bo,"/api/bo/access/roles",{cookie}),"ACCESS_ROLES");
  let existingRole=roles.filter(x=>x.roleKey===STAGE.roleKey);
  ensure(existingRole.length<=1,"FIXTURE_ROLE_COLLISION");
  let role=existingRole[0];
  if(!role){
    const r=await api(STAGE.bo,"/api/bo/access/roles",{method:"POST",cookie,body:{roleKey:STAGE.roleKey,displayName:"[UI TEST] Salary E2E Self Attendance",description:"PAP-1173 isolated Staging Center, self timekeeping only",permissionKeys:PERMISSIONS},idempotencyKey:"pap1173-salary-actor-role-v1"});
    const created=requireSuccess(r,"CREATE_FIXTURE_ROLE",201);
    ensure(typeof created.id==="string","CREATED_ROLE_ID_MISSING");
    const refreshed=requireSuccess(await api(STAGE.bo,"/api/bo/access/roles",{cookie}),"CREATED_ROLE_READBACK");
    const matches=refreshed.filter(x=>x.roleKey===STAGE.roleKey);
    ensure(matches.length===1 && matches[0].id===created.id,"CREATED_ROLE_READBACK_MISMATCH");
    role=matches[0];
  }
  ensure(role.id && role.status==="active","FIXTURE_ROLE_NOT_ACTIVE");
  const currentUsers=requireSuccess(await api(STAGE.bo,"/api/bo/access/users",{cookie}),"ACCESS_USERS");
  const initial=(Array.isArray(currentUsers)?currentUsers:currentUsers.data??[]);
  for(const actor of ACTORS){
    const known=initial.filter(x=>x.email?.toLowerCase()===actor.email);
    ensure(known.length<=1,"FIXTURE_ACTOR_COLLISION");
    if(known.length===1){
      ensure(known[0].status==="active"&&known[0].staffMemberId&&known[0].assignments?.some(x=>x.roleId===role.id&&x.scopeType==="CENTER"&&x.scopeId===STAGE.centerId),"FIXTURE_EXISTING_ACTOR_SCOPE_MISMATCH");
      console.log("PAP1173_ACTOR_ALREADY_ACTIVE",actor.email,known[0].staffMemberId);continue;
    }
    const form=new FormData();
    for(const [k,v] of Object.entries({legalName:actor.label,email:actor.email,password:secretFor(actor.email),confirmPassword:secretFor(actor.email),confirmAccuracy:"yes"}))form.set(k,v);
    const submission=await fetch(STAGE.registration+"/api/staff-registration",{method:"POST",body:form,redirect:"manual"});
    const response=await submission.json().catch(()=>({}));
    ensure(submission.status===202&&response?.data?.status==="PENDING","STAGING_ACTOR_REGISTRATION_FAILED_"+submission.status);
    const pending=requireSuccess(await api(STAGE.bo,"/api/bo/workforce/staff-registration-requests",{cookie}),"PENDING_REGISTRATIONS");
    const matches=pending.filter(x=>x.email===actor.email&&x.displayLabel===actor.label);
    ensure(matches.length===1,"UNIQUE_PENDING_REGISTRATION_MISSING");
    const review=await api(STAGE.bo,"/api/bo/workforce/staff-registration-requests/"+matches[0].id+"/approve",{
      method:"POST",cookie,idempotencyKey:"pap1173-approve-"+sha(actor.email).slice(0,20),
      body:{assignments:[{roleId:role.id,scopeType:"CENTER",scopeId:STAGE.centerId}],pinoriaIdentity:{mode:"CREATE_STAFF_ONLY_PERSON"}},
    });
    const result=requireSuccess(review,"APPROVE_SYNTHETIC_STAFF",201);
    ensure(result.staffMemberId&&result.userId&&result.accessState==="PROVISIONED_PASSWORD_READY","ACTOR_APPROVAL_MISMATCH");
    console.log("PAP1173_ACTOR_CREATED",JSON.stringify({email:actor.email,staffId:result.staffMemberId,userId:result.userId}));
  }
  const users=requireSuccess(await api(STAGE.bo,"/api/bo/access/users",{cookie}),"ACCESS_VERIFY");
  for(const actor of ACTORS){
    const user=users.find(x=>x.email===actor.email);
    ensure(user?.staffMemberId && user?.assignments?.some(x=>x.roleId===role.id&&x.scopeId===STAGE.centerId),"ACTOR_READBACK_FAILED");
    const signin=await api(STAGE.tos,"/api/staff-auth/login",{method:"POST",body:{email:actor.email,password:secretFor(actor.email)}});
    const a=requireSuccess(signin,"SYNTHETIC_TOS_LOGIN");
    ensure(a.staffMemberId===user.staffMemberId && signin.cookie?.startsWith("pino_staff_password_session="),"SYNTHETIC_TOS_LOGIN_IDENTITY_MISMATCH");
    const tos=requireSuccess(await api(STAGE.tos,"/api/workforce/context",{cookie:signin.cookie}),"TOS_CONTEXT");
    ensure(tos.staffMemberId===user.staffMemberId && tos.centers?.some(x=>(x.centerId??x.id)===STAGE.centerId),"SYNTHETIC_CENTER_AUTH_MISMATCH");
    await api(STAGE.tos,"/api/staff-auth/logout",{method:"POST",cookie:signin.cookie});
    console.log("PAP1173_ACTOR_TOS_PASS",JSON.stringify({email:actor.email,staffId:user.staffMemberId,centerId:STAGE.centerId}));
  }
  await assertLockedSnapshot();
  console.log("PAP1173_FIXTURE_ACTORS_PASS_NO_PRODUCTION_MUTATION");
}
await run().catch(e=>{console.error("PAP1173_FIXTURE_FAIL_SAFE",e?.message||"unknown");process.exitCode=1});
