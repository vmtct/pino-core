import {createHash} from "node:crypto";

const CENTER="0199f001-0000-7000-8000-000000000001";
const PERIOD="01a171ed-eb78-7941-b1de-dd4c020457b7";
const FINALIZED="01a185d3-f3d4-70c9-9f8b-bc24c114e7c8";
const WORK_DATE="2026-10-30";
const ORIGINS={bo:"https://bo.staging.pinohouse.art",tos:"https://tos.staging.pinohouse.art"};
const ACTORS=[
  {kind:"CLOSED",email:"pap1173-payroll-draft-20261029@pino.invalid",staffId:"01a18a28-6d8e-7db7-acbb-a18a942a5e72",assignmentId:"01a18a2f-ccf1-7481-87bc-5c82fd79b40e",recoverySessionId:"01a18b4a-05e7-77f5-a5ff-e40b0fb2bdc7"},
  {kind:"OPEN",email:"pap1173-payroll-checkout-20261029@pino.invalid",staffId:"01a18a28-83a5-736a-8535-bff2f8fd69e4",assignmentId:"01a18a2f-ce14-76e6-af60-6e65c1994d8a"},
];
const assert=(value,message)=>{if(!value)throw new Error(message)};
function credential(email){return createHash("sha256").update(process.env.PINO_STAGING_STAFF_PASSWORD+"|PAP1173|"+email).digest("hex")}
async function api(origin,path,{method="GET",cookie,body,key}={}){
  const headers={"accept":"application/json"};
  if(cookie)headers.cookie=cookie;
  if(body!==undefined)headers["content-type"]="application/json";
  if(key)headers["idempotency-key"]=key;
  if(method!=="GET")headers.origin=origin;
  const response=await fetch(origin+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:"manual",signal:AbortSignal.timeout(12000)});
  const raw=await response.json().catch(()=>({}));
  return{status:response.status,data:raw.data,error:raw.error?.code??null,cookie:response.headers.get("set-cookie")?.split(";")[0]??null};
}
function ok(r,tag,code=200){assert(r.status===code,tag+"_HTTP_"+r.status+(r.error?"_"+r.error:""));return r.data}
async function login(origin,email,password){
  const response=await api(origin,"/api/staff-auth/login",{method:"POST",body:{email,password}});
  const user=ok(response,"STAGING_LOGIN");
  assert(response.cookie?.startsWith("pino_staff_password_session="),"LOGIN_COOKIE_MISSING");
  return{user,cookie:response.cookie};
}
function hcmDate(){return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date())}
async function assertFinalized(cookie){
  const d=ok(await api(ORIGINS.bo,"/api/bo/workforce/payroll/periods/"+PERIOD+"/settlements?centerId="+CENTER,{cookie}),"FINALIZED_GUARD");
  assert(d?.settlements?.length===1&&d.settlements[0].id===FINALIZED&&d.settlements[0].status==="FINALIZED"&&d.settlements[0].amountMinor===62400&&!d.settlements[0].paidAt,"IMMUTABLE_OCTOBER_FINALIZED_DRIFT");
}
async function run(){
  assert(process.env.PINO_FIXTURE_APPROVED==="PAP-1173-TIMEKEEPING","TIMEKEEPING_AUTHORITY_MISSING");
  assert(/^[0-9a-f]{40}$/.test(process.env.PINO_CORE_SHA??""),"EXACT_CORE_SHA_MISSING");
  assert(process.env.PINO_STAGING_STAFF_PASSWORD?.length>=10 && process.env.STAGING_FOUNDER_RECOVERY_PASSWORD?.length>=10,"MANAGED_STAGING_SECRETS_MISSING");
  assert(hcmDate()===WORK_DATE,"STAGING_PAYROLL_WORKDATE_CHANGED");
  const founder=await login(ORIGINS.bo,"minhtri.van42@gmail.com",process.env.STAGING_FOUNDER_RECOVERY_PASSWORD);
  const fc=ok(await api(ORIGINS.bo,"/api/bo/context",{cookie:founder.cookie}),"FOUNDER_BO_CONTEXT");
  assert(fc.userId===founder.user.userId&&fc.surface==="BO"&&fc.entitled===true,"FOUNDER_CONTEXT_MISMATCH");
  await assertFinalized(founder.cookie);
  for(const actor of ACTORS){
    const staff=await login(ORIGINS.tos,actor.email,credential(actor.email));
    assert(staff.user.staffMemberId===actor.staffId,"ACTOR_STAFF_ID_MISMATCH");
    const ctx=ok(await api(ORIGINS.tos,"/api/workforce/context",{cookie:staff.cookie}),"TOS_CONTEXT");
    assert(ctx.staffMemberId===actor.staffId&&ctx.centers?.some(x=>(x.id??x.centerId)===CENTER),"ACTOR_CENTER_SCOPE_MISMATCH");
    const schedule=ok(await api(ORIGINS.tos,"/api/workforce/schedule?centerId="+CENTER+"&startDate="+WORK_DATE+"&endDate="+WORK_DATE,{cookie:staff.cookie}),"TOS_SCHEDULE");
    assert(Array.isArray(schedule)&&schedule.some(s=>s.id===actor.assignmentId||s.assignmentId===actor.assignmentId),"ASSIGNMENT_NOT_VISIBLE_ON_TOS");
    const current=ok(await api(ORIGINS.tos,"/api/workforce/timekeeping/current?centerId="+CENTER,{cookie:staff.cookie}),"TOS_CURRENT");
    let checkedIn;
    if(current!==null){
      // One strictly bounded recovery: first authorized attempt wrote Staff A's check-in,
      // then its test harness incorrectly rejected HTTP 201. Never adopt arbitrary sessions.
      assert(actor.kind==="CLOSED"&&current.id===actor.recoverySessionId&&current.staffMemberId===actor.staffId&&current.centerId===CENTER&&current.assignmentId===actor.assignmentId&&current.workDate===WORK_DATE&&current.status==="OPEN"&&current.checkOutAt==null,"UNEXPECTED_EXISTING_OPEN_TIMEKEEPING_SESSION");
      checkedIn=current;
      console.log("PAP1173_APPROVED_CHECKIN_RECOVERY",JSON.stringify({kind:actor.kind,staffId:actor.staffId,sessionId:current.id}));
    }else{
      assert(!actor.recoverySessionId,"AUTHORIZED_CHECKIN_RECOVERY_MISSING");
      checkedIn=ok(await api(ORIGINS.tos,"/api/workforce/timekeeping/check-in",{method:"POST",cookie:staff.cookie,key:"pap1173-e2e-self-checkin-20261030-"+actor.kind,body:{centerId:CENTER,assignmentId:actor.assignmentId}}),"SELF_CHECKIN",201);
      console.log("PAP1173_SELF_CHECKIN_PASS",JSON.stringify({kind:actor.kind,staffId:actor.staffId,sessionId:checkedIn?.id}));
    }
    assert(checkedIn?.id&&checkedIn.staffMemberId===actor.staffId&&checkedIn.assignmentId===actor.assignmentId&&checkedIn.status==="OPEN","CHECKIN_RECEIPT_MISMATCH");
    if(actor.kind==="CLOSED"){
      const closed=ok(await api(ORIGINS.tos,"/api/workforce/timekeeping/check-out",{method:"POST",cookie:staff.cookie,key:"pap1173-e2e-self-checkout-20261030-A",body:{expectedSessionId:checkedIn.id}}),"SELF_CHECKOUT",201);
      assert(closed?.id===checkedIn.id&&closed.status==="CLOSED"&&closed.checkOutAt,"CHECKOUT_RECEIPT_MISMATCH");
      console.log("PAP1173_SELF_CHECKOUT_PASS",JSON.stringify({staffId:actor.staffId,sessionId:closed.id}));
    }
    const history=ok(await api(ORIGINS.tos,"/api/workforce/timekeeping/history?centerId="+CENTER+"&startDate="+WORK_DATE+"&endDate="+WORK_DATE,{cookie:staff.cookie}),"TOS_TIMEKEEPING_HISTORY");
    assert(Array.isArray(history)&&history.some(s=>s.id===checkedIn.id&&s.status===actor.kind),"TIMEKEEPING_HISTORY_MISMATCH");
    await api(ORIGINS.tos,"/api/staff-auth/logout",{method:"POST",cookie:staff.cookie});
  }
  await assertFinalized(founder.cookie);
  console.log("PAP1173_STAGING_SELF_TIMEKEEPING_PASS");
}
await run().catch(error=>{console.error("PAP1173_STAGING_SELF_TIMEKEEPING_FAIL_SAFE",error?.message??"unknown");process.exitCode=1});
