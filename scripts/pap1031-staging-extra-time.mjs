import {createHash} from "node:crypto";
const CENTER="0199f001-0000-7000-8000-000000000001";
const PERIOD="01a171ed-eb78-7941-b1de-dd4c020457b7";
const FINALIZED="01a185d3-f3d4-70c9-9f8b-bc24c114e7c8";
const STAFF="01a18a28-6d8e-7db7-acbb-a18a942a5e72";
const ASSIGNMENT="01a18a2f-ccf1-7481-87bc-5c82fd79b40e";
const SESSION="01a18b4a-05e7-77f5-a5ff-e40b0fb2bdc7";
const WORK_DATE="2026-10-30";
const START="2026-10-30T12:35:00+07:00",END="2026-10-30T12:47:00+07:00";
const APPROVED_START="2026-10-30T12:35:00+07:00",APPROVED_END="2026-10-30T12:40:00+07:00";
const ORIGINS={bo:"https://bo.staging.pinohouse.art",tos:"https://tos.staging.pinohouse.art"};
const ACTOR="pap1173-payroll-draft-20261029@pino.invalid";
const reason="[SYNTHETIC PAP-1031] Staging-only partial overtime request on already closed isolated Staff A attendance";
const decisionReason="[SYNTHETIC PAP-1031] Approve only 5 of requested 12 minutes, entirely outside ordinary payable interval";
const fail=(tag)=>{throw Error(tag)};
const assert=(v,m)=>{if(!v)fail(m)};
const hcmDate=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const cred=(email)=>createHash("sha256").update(process.env.PINO_STAGING_STAFF_PASSWORD+"|PAP1173|"+email).digest("hex");
async function api(origin,path,{method="GET",cookie,body,key}={}){
 const h={"accept":"application/json"};
 if(cookie)h.cookie=cookie;
 if(body!==undefined)h["content-type"]="application/json";
 if(key)h["idempotency-key"]=key;
 if(method!=="GET")h.origin=origin;
 const response=await fetch(origin+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body),redirect:"manual",signal:AbortSignal.timeout(12000)});
 const raw=await response.json().catch(()=>({}));
 return{status:response.status,data:raw.data,error:raw.error?.code??null,cookie:response.headers.get("set-cookie")?.split(";")[0]??null};
}
function ok(r,tag,code=200){assert(r.status===code,tag+"_HTTP_"+r.status+(r.error?"_"+r.error:""));return r.data}
async function login(origin,email,password){
 const r=await api(origin,"/api/staff-auth/login",{method:"POST",body:{email,password}});
 const data=ok(r,"LOGIN",200);assert(r.cookie?.startsWith("pino_staff_password_session="),"MISSING_LOGIN_COOKIE");
 return{data,cookie:r.cookie};
}
async function guardFinalized(cookie){
 const p=ok(await api(ORIGINS.bo,"/api/bo/workforce/payroll/periods/"+PERIOD+"/settlements?centerId="+CENTER,{cookie}),"IMMUTABLE_SETTLEMENT");
 assert(p?.settlements?.length===1&&p.settlements[0].id===FINALIZED&&p.settlements[0].status==="FINALIZED"&&p.settlements[0].amountMinor===62400&&!p.settlements[0].paidAt&&p.paidStaffCount===0,"FINALIZED_62400_DRIFT");
}
const previewUrl="/api/bo/workforce/payroll/periods/"+PERIOD+"/staff/"+STAFF+"/preview?centerId="+CENTER;
const ownUrl="/api/tos-learning/workforce/payroll/extra-time";
const reviewsUrl="/api/bo/workforce/payroll/extra-time/reviews";
function page(d){return d?.data??null}
async function run(){
 assert(process.env.PINO_FIXTURE_APPROVED==="PAP-1031-EXTRA-TIME","MISSING_FIXTURE_AUTHORITY");
 assert(/^[0-9a-f]{40}$/.test(process.env.PINO_CORE_SHA??""),"INVALID_CORE_SHA");
 assert(process.env.PINO_STAGING_STAFF_PASSWORD?.length>=10&&process.env.STAGING_FOUNDER_RECOVERY_PASSWORD?.length>=10,"MANAGED_SECRETS_MISSING");
 assert(hcmDate()===WORK_DATE,"WORKDATE_CHANGED");
 const founder=await login(ORIGINS.bo,"minhtri.van42@gmail.com",process.env.STAGING_FOUNDER_RECOVERY_PASSWORD);
 const fc=ok(await api(ORIGINS.bo,"/api/bo/context",{cookie:founder.cookie}),"FOUNDER_CONTEXT");
 assert(fc.userId===founder.data.userId&&fc.surface==="BO"&&fc.entitled===true&&fc.permissionKeys?.includes("payroll.extra_time.review.manage"),"FOUNDER_REVIEW_AUTH_MISSING");
 await guardFinalized(founder.cookie);
 const priorPreview=ok(await api(ORIGINS.bo,previewUrl,{cookie:founder.cookie}),"PREVIEW_BEFORE");
 assert(priorPreview.amountMinor===44400&&priorPreview.days?.length===1&&priorPreview.days[0].status==="READY"&&priorPreview.days[0].paidMinutes===74&&priorPreview.extraTimeMinor===0,"STAFF_A_PREVIEW_PRECONDITION");
 const intervals=priorPreview.days[0].base?.payableIntervals??[];
 assert(intervals.length>0&&intervals.every(w=>Date.parse(w.startsAt)>=Date.parse(APPROVED_END)||Date.parse(w.endsAt)<=Date.parse(APPROVED_START)),"APPROVAL_OVERLAPS_STANDARD_PAID");
 const staff=await login(ORIGINS.tos,ACTOR,cred(ACTOR));
 assert(staff.data.staffMemberId===STAFF,"STAFF_ID_MISMATCH");
 const ctx=ok(await api(ORIGINS.tos,"/api/workforce/context",{cookie:staff.cookie}),"STAFF_CONTEXT");
 assert(ctx.staffMemberId===STAFF&&ctx.centers?.some(x=>(x.id??x.centerId)===CENTER),"STAFF_CENTER_DENIED");
 const history=ok(await api(ORIGINS.tos,"/api/workforce/timekeeping/history?centerId="+CENTER+"&startDate="+WORK_DATE+"&endDate="+WORK_DATE,{cookie:staff.cookie}),"TIMEKEEPING_HISTORY");
 const session=history?.find(x=>x.id===SESSION);
 assert(session?.status==="CLOSED"&&session.assignmentId===ASSIGNMENT&&Date.parse(session.checkInAt)<Date.parse(START)&&Date.parse(session.checkOutAt)>Date.parse(END),"CLOSED_SESSION_NOT_ELIGIBLE");
 const own=ok(await api(ORIGINS.tos,ownUrl+"?centerId="+CENTER+"&workDate="+WORK_DATE,{cookie:staff.cookie}),"OWN_EXTRA_TIME");
 assert(page(own)?.length===0&&own.total===0,"EXTRA_TIME_REQUEST_ALREADY_EXISTS");
 const reviewsBefore=ok(await api(ORIGINS.bo,reviewsUrl+"?centerId="+CENTER+"&startDate="+WORK_DATE+"&endDate="+WORK_DATE,{cookie:founder.cookie}),"EXTRA_TIME_REVIEWS_PRE");
 assert(page(reviewsBefore)?.length===0&&reviewsBefore.total===0,"EXTRA_TIME_REVIEW_ALREADY_EXISTS");
 console.log("PAP1031_PREFLIGHT_PASS");
 const req=ok(await api(ORIGINS.tos,ownUrl,{method:"POST",cookie:staff.cookie,key:"pap1031-extra-time-request-20261030-A-v1",body:{centerId:CENTER,assignmentId:ASSIGNMENT,workDate:WORK_DATE,startAt:START,endAt:END,reason}}),"STAFF_EXTRA_TIME_CREATE",201);
 assert(req?.id&&req.staffMemberId===STAFF&&req.centerId===CENTER&&req.status==="PENDING"&&req.assignmentId===ASSIGNMENT,"REQUEST_RECEIPT_MISMATCH");
 console.log("PAP1031_STAFF_REQUEST_CREATED",req.id);
 const reviews=ok(await api(ORIGINS.bo,reviewsUrl+"?centerId="+CENTER+"&startDate="+WORK_DATE+"&endDate="+WORK_DATE,{cookie:founder.cookie}),"FOUNDER_REVIEW_LIST");
 assert(reviews.total===1&&page(reviews)?.length===1&&page(reviews)[0].id===req.id&&page(reviews)[0].status==="PENDING","REQUEST_NOT_IN_BO_REVIEW");
 const dec=ok(await api(ORIGINS.bo,reviewsUrl+"/"+req.id+"/decision?centerId="+CENTER,{method:"POST",cookie:founder.cookie,key:"pap1031-extra-time-approve-20261030-A-v1",body:{centerId:CENTER,decision:"APPROVED",reason:decisionReason,approvedStartAt:APPROVED_START,approvedEndAt:APPROVED_END}}),"FOUNDER_PARTIAL_APPROVAL",201);
 assert(dec?.id===req.id&&dec.status==="APPROVED"&&dec.decision?.amountMinor===3000&&dec.decision?.minutes===5,"PARTIAL_APPROVAL_RECEIPT_MISMATCH");
 console.log("PAP1031_FOUNDER_APPROVAL_PASS",JSON.stringify({requestId:req.id,minutes:dec.decision.minutes,amountMinor:dec.decision.amountMinor}));
 const after=ok(await api(ORIGINS.bo,previewUrl,{cookie:founder.cookie}),"PREVIEW_AFTER");
 assert(after.amountMinor===47400&&after.extraTimeMinor===3000&&after.days?.[0]?.status==="READY","EXTRA_TIME_DRAFT_PARITY_FAIL");
 const ownAfter=ok(await api(ORIGINS.tos,ownUrl+"?centerId="+CENTER+"&workDate="+WORK_DATE,{cookie:staff.cookie}),"OWN_HISTORY_AFTER");
 assert(page(ownAfter)?.length===1&&page(ownAfter)[0].id===req.id&&page(ownAfter)[0].status==="APPROVED","STAFF_OWN_HISTORY_MISMATCH");
 await guardFinalized(founder.cookie);
 console.log("PAP1031_STAGING_EXTRA_TIME_PASS",JSON.stringify({staffId:STAFF,requestId:req.id,approvedMinutes:5,extraTimeMinor:3000,draftAmountMinor:after.amountMinor,finalizedUnchangedMinor:62400}));
}
await run().catch(e=>{console.error("PAP1031_STAGING_EXTRA_TIME_FAIL_SAFE",e?.message??"unknown");process.exitCode=1});
