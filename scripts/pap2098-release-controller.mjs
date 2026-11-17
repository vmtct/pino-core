// PAP-2098: one bounded, staging-only invocation under the existing guarded CD.
// This never submits an ACL write; an actual authenticated Founder does that.
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {readFileSync,readdirSync,writeFileSync,rmSync} from "node:fs";
import {resolve,join} from "node:path";
import {pathToFileURL} from "node:url";
import {PERMISSION_REGISTRY} from "../src/modules/access-control/domain/permission-registry.ts";
import {planCutover} from "../src/modules/access-control/application/custom-attribute-cutover/pap2098-custom-attribute-cutover-plan.ts";
import {observationQuery,classifyPrimaryObservation} from "./pap2098-release-primary-observation.mjs";
import {expectedCutoverDigests} from "./pap2098-release-readback.mjs";
import {verifyStagingMigrationLedger} from "./staging-cd-guard.mjs";
const sha=s=>createHash("sha256").update(s).digest("hex");
const hex=(v,n)=>typeof v==="string"&&new RegExp("^[a-f0-9]{"+n+"}$").test(v);
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const receipt=v=>typeof v==="string"&&/^PAP-2098#[0-9]+$/.test(v);
const exact=(o,keys)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===keys.slice().sort().join(",");
const must=(v,code)=>{if(!v)throw Error("PAP2098_"+code);};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export function parseWindowAuthority(issue,hash,sourceSha){
 must(issue?.state==="open"&&issue.user?.login==="vmtct"&&issue.title==="[GPT] PAP-2098 Staging custom attribute cutover"&&hex(hash,64)&&sha(issue.body??"")===hash,"FOUNDER_RELEASE_AUTHORITY");
 const p=JSON.parse(issue.body);
 must(exact(p,["kind","sourceSha","previousSourceSha","previousVersionId","releaseReceipt"])&&p.kind==="PAP2098_STAGING_WINDOW_V1"&&hex(sourceSha,40)&&p.sourceSha===sourceSha&&hex(p.previousSourceSha,40)&&p.previousSourceSha!==sourceSha&&uuid(p.previousVersionId)&&receipt(p.releaseReceipt),"RELEASE_PLAN");
 return p;
}
export function findLiveApproval(comments,context){
 const found=[];
 for(const c of comments){
  if(c?.user?.login!=="vmtct"||!Number.isSafeInteger(c.id)||!Number.isFinite(Date.parse(c.created_at))||c.created_at!==c.updated_at||Date.parse(c.created_at)<Date.parse(context.startedAt)||Date.parse(c.created_at)>=Date.parse(context.deadline))continue;
  try{
   const a=JSON.parse(c.body);
   if(exact(a,["kind","runId","sourceSha","digest","founderUserId","approvalReceipt","previewVerified"])&&a.kind==="PAP2098_LIVE_V1"&&a.runId===context.runId&&a.sourceSha===context.sourceSha&&a.digest===context.digest&&a.founderUserId===context.founderUserId&&receipt(a.approvalReceipt)&&a.approvalReceipt!==context.releaseReceipt&&a.previewVerified===true)found.push({commentId:c.id,...a});
  }catch{ /* unrelated comments are not approval */ }
 }
 must(found.length<=1,"AMBIGUOUS_LIVE_AUTHORITY");
 return found[0]??null;
}
// Pre/post state and disarmed serving are checked from independent observations.
// Adapter is only the existing protected CD runner, not an externally supplied API.
export async function reconcileWindow(io,context){
 const active=await io.active();
 must([context.previousVersionId,context.cleanVersion,context.admittedVersion].filter(Boolean).includes(active),"SERVING_DRIFT");
 if(active===context.previousVersionId){
  must(!context.admissionAttempted,"UNEXPECTED_PREDECESSOR_AFTER_ADMISSION");
  const r=await io.observe(context);
  must(r.state==="PRESTATE"&&r.snapshotDigest===context.preSnapshotDigest,"PREDECESSOR_STATE_UNVERIFIED");
  return "ABORTED_PRESTATE";
 }
 if(active===context.admittedVersion)await io.deploy(context.cleanVersion,active,"disarm");
 must(await io.active()===context.cleanVersion,"DISARM_NOT_SERVING");
 await io.verifyClean(context.cleanVersion);
 let r=await io.observe(context);
 if(context.admissionAttempted&&r.state==="PRESTATE"&&!r.deadlineBarrier){
  await io.waitUntilDeadline(context.deadline);
  must(await io.active()===context.cleanVersion,"DISARM_DRIFT");
  await io.verifyClean(context.cleanVersion);
  r=await io.observe(context);
 }
 if(r.state==="COMMITTED"&&r.snapshotDigest===context.postSnapshotDigest)return "COMMITTED_CLEAN";
 must(r.state==="PRESTATE"&&r.snapshotDigest===context.preSnapshotDigest&&(!context.admissionAttempted||r.deadlineBarrier===true),"TRANSACTION_UNCERTAIN");
 await io.deploy(context.previousVersionId,context.cleanVersion,"abort");
 must(await io.active()===context.previousVersionId,"PREDECESSOR_NOT_SERVING");
 const restored=await io.observe(context);
 must(restored.state==="PRESTATE"&&restored.snapshotDigest===context.preSnapshotDigest,"RESTORED_STATE_UNVERIFIED");
 return "ABORTED_PRESTATE";
}
const ACCOUNT="952c3c8a236f8e4cbcf6ee10b86ad70c",DB="a1eb92f1-66b8-4f03-a01b-73dfec1480f4",WORKER="pino-core-staging";
const base="https://api.cloudflare.com/client/v4/accounts/"+ACCOUNT;
const worker="/workers/scripts/"+WORKER;
function checked(r,code){
 must(r.status===0,code);
 return r.stdout;
}
const gh=(path,...args)=>checked(spawnSync("gh",["api",path,...args],{encoding:"utf8",timeout:20000,maxBuffer:8*1024*1024}),"GITHUB_READ_FAILED");
const currentHead=()=>checked(spawnSync("git",["rev-parse","HEAD"],{encoding:"utf8",timeout:20000}),"MAIN_READ_FAILED").trim();
const wranglerVersion=(args,env)=>checked(spawnSync("npx",["--no-install","wrangler","versions",...args],{encoding:"utf8",timeout:90000,maxBuffer:8*1024*1024,env}),"VERSION_COMMAND_FAILED");
async function cloud(path,{sql,workerRead=false}={}){
 const token=workerRead?process.env.CLOUDFLARE_API_TOKEN:process.env.CLOUDFLARE_D1_STAGING_READ_TOKEN;
 must(token,"MISSING_PROTECTED_TOKEN");
 const res=await fetch(base+path,{method:sql?"POST":"GET",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:sql?JSON.stringify({sql}):undefined,signal:AbortSignal.timeout(15000)});
 must(res.ok,"CLOUDFLARE_READ_FAILED");const x=await res.json();must(x.success===true,"CLOUDFLARE_ENVELOPE");return x.result;
}
const query=sql=>cloud("/d1/database/"+DB+"/query",{sql});
function primaryRow(rows){
 must(Array.isArray(rows)&&rows.length===1&&rows[0].success===true&&rows[0].meta?.served_by_primary===true&&rows[0].meta.changed_db===false&&rows[0].meta.changes===0&&rows[0].meta.rows_written===0&&Array.isArray(rows[0].results),"PRIMARY_READ_FAILED");
 return rows[0].results;
}
async function migrationPreflight(){
 const rows=primaryRow(await query("SELECT name FROM d1_migrations ORDER BY id"));
 const sources=Object.fromEntries(readdirSync("migrations").filter(n=>n.endsWith(".sql")).map(n=>[n,readFileSync(join("migrations",n),"utf8")]));
 verifyStagingMigrationLedger({mode:"after",appliedNames:rows.map(r=>r.name),migrationSources:sources});
 must(primaryRow(await query("PRAGMA foreign_key_check")).length===0,"FOREIGN_KEY_DRIFT");
}
async function main(){
 const e=process.env,seed=e.PAP2098_ISSUE??"",hash=e.PAP2098_ISSUE_SHA256??"",sourceSha=e.CORE_SHA,runId=e.GITHUB_RUN_ID;
 must(e.GITHUB_ACTIONS==="true"&&e.GITHUB_REPOSITORY==="vmtct/pino-core"&&e.GITHUB_EVENT_NAME==="workflow_dispatch"&&e.GITHUB_ACTOR==="vmtct"&&e.GITHUB_REF==="refs/heads/main"&&e.GITHUB_SHA===sourceSha&&e.GITHUB_WORKFLOW_REF==="vmtct/pino-core/.github/workflows/candidate-staging-deploy.yml@refs/heads/main"&&/^[0-9]+$/.test(seed)&&/^[0-9]+$/.test(runId??""),"PROTECTED_LANE_ONLY");
 const getIssue=()=>JSON.parse(gh("repos/vmtct/pino-core/issues/"+seed));
 const plan=parseWindowAuthority(getIssue(),hash,sourceSha);
 const verifyMain=()=>{
  must(currentHead()===sourceSha&&JSON.parse(gh("repos/vmtct/pino-core/git/ref/heads/main")).object.sha===sourceSha,"MAIN_DRIFT");
 };
 const jit=()=>{
  verifyMain();
  must(JSON.stringify(parseWindowAuthority(getIssue(),hash,sourceSha))===JSON.stringify(plan),"AUTHORITY_DRIFT");
 };
 const version=id=>cloud(worker+"/versions/"+id,{workerRead:true});
 const active=async()=>{const d=await cloud(worker+"/deployments?per_page=1",{workerRead:true});const vs=d.deployments?.[0]?.versions;must(vs?.length===1&&vs[0].percentage===100&&uuid(vs[0].version_id),"SERVING_AMBIGUOUS");return vs[0].version_id;};
 const binding=(v,name)=>v.resources?.bindings?.filter(x=>x.name===name)??[];
 const verifyVersion=async(id,tag,admission)=>{
  const x=await version(id);must(x.id===id&&x.annotations?.["workers/tag"]===tag&&binding(x,"APP_ENV").length===1&&binding(x,"APP_ENV")[0].text==="staging"&&binding(x,"DB")[0]?.id===DB&&binding(x,"CF_VERSION_METADATA")[0]?.type==="version_metadata","VERSION_BINDINGS");
  const a=binding(x,"PAP2098_STAGING_CUTOVER_ADMISSION");must(admission?a.length===1&&a[0].type==="plain_text"&&a[0].text===admission:a.length===0,"ADMISSION_VERSION_DRIFT");
 };
 const cleanTag="pap2098-clean-"+sourceSha.slice(0,12)+"-"+runId;
 const upload=async(tag,admission)=>{
  jit();const file=join(e.RUNNER_TEMP,"pap2098-upload-"+tag+".ndjson");rmSync(file,{force:true});
  const args=["upload","--env","staging","--tag",tag,"--message","PAP-2098 staging source="+sourceSha+" run="+runId];
  if(admission)args.push("--var","PAP2098_STAGING_CUTOVER_ADMISSION:"+admission);
  wranglerVersion(args,{...e,WRANGLER_OUTPUT_FILE_PATH:file});
  const records=readFileSync(file,"utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse).filter(v=>v.type==="version-upload");
  must(records.length===1&&uuid(records[0].version_id),"UPLOAD_RECEIPT");const id=records[0].version_id;
  await verifyVersion(id,tag,admission);
  must((await version(id)).annotations?.["workers/message"]==="PAP-2098 staging source="+sourceSha+" run="+runId,"UPLOAD_SOURCE_PROVENANCE");
  return id;
 };
 const deploy=async(id,expected,phase)=>{
  // Disarming an already-serving admission does not require renewed approval
  // to finish removing it; all other deploys remain exact-Main fenced.
  // Abort still requires exact Main and independent PRESTATE.
  if(phase==="abort")verifyMain();
  else if(phase!=="disarm")jit();
  must(await active()===expected,"DEPLOYMENT_DRIFT");
  const marker=phase==="abort"?"PAP-2098 aborted; predecessor sha="+plan.previousSourceSha+" run="+runId:
   phase==="disarm"?"staging sha="+sourceSha+" run="+runId:"PAP-2098 "+phase+" sha="+sourceSha+" run="+runId;
  wranglerVersion(["deploy",id+"@100%","--env","staging","--message",marker,"-y"],e);
  must(await active()===id,"DEPLOY_READBACK");
 };
 jit();await migrationPreflight();
 must(await active()===plan.previousVersionId,"PREVIOUS_VERSION_DRIFT");
 const previous=await version(plan.previousVersionId);
 await verifyVersion(plan.previousVersionId,"staging-"+plan.previousSourceSha.slice(0,12),null);
 must(previous.annotations?.["workers/tag"]==="staging-"+plan.previousSourceSha.slice(0,12)&&previous.annotations?.["workers/message"]?.includes("sha="+plan.previousSourceSha+" ")&&binding(previous,"PAP2098_STAGING_CUTOVER_ADMISSION").length===0,"PREVIOUS_SOURCE_NOT_PROVEN");
 const beforeRows=primaryRow(await query(observationQuery(plan.releaseReceipt,"0".repeat(64))));
 must(beforeRows.length===1&&JSON.parse(beforeRows[0].audits).length===0&&JSON.parse(beforeRows[0].revisions).length===0,"PRESTATE_RECEIPTS");
 const before=JSON.parse(beforeRows[0].snapshot),approvedPlan=planCutover(PERMISSION_REGISTRY,before,beforeRows[0].database_utc),approvedDigest=sha(JSON.stringify(approvedPlan));
 const context={before,approvedPlan,approvedDigest,approvalReceipt:plan.releaseReceipt,...expectedCutoverDigests(before,approvedPlan),previousVersionId:plan.previousVersionId,cleanVersion:null,admittedVersion:null,admissionAttempted:false,deadline:null};
 const observe=async c=>classifyPrimaryObservation(await query(observationQuery(c.approvalReceipt,c.approvedDigest)),c);
 const io={active,deploy,verifyClean:id=>verifyVersion(id,cleanTag,null),observe,waitUntilDeadline:async deadline=>{
  const end=Date.parse(deadline)+10000;
  while(Date.now()<end){const r=primaryRow(await query("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now') AS database_utc"));if(Date.parse(r[0].database_utc)>=Date.parse(deadline))return;await sleep(3000);}
  throw Error("PAP2098_DEADLINE_BARRIER_UNAVAILABLE");
 }};
 const clock=async()=>primaryRow(await query("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now') AS database_utc"))[0].database_utc;
 context.cleanVersion=await upload(cleanTag,null);
 const startedAt=await clock();context.deadline=new Date(Date.parse(startedAt)+12*60000).toISOString();
 let started=false,result="HOLD_RECONCILE";
 const save=()=>writeFileSync(join(e.RUNNER_TEMP,"pap2098-window-receipt.json"),JSON.stringify({kind:"PAP2098_WINDOW_RECEIPT",sourceSha,runId,result,previousVersionId:plan.previousVersionId,cleanVersion:context.cleanVersion,admittedVersion:context.admittedVersion,admissionAttempted:context.admissionAttempted,deadline:context.deadline,approvalReceipt:context.approvalReceipt,productionMutation:false},null,2));
 save();
 const window={runId,sourceSha,digest:approvedDigest,founderUserId:approvedPlan.expectedFounderBinding.founderUserId,releaseReceipt:plan.releaseReceipt,startedAt,deadline:context.deadline};
 try{
  const pre=await observe(context);must(pre.state==="PRESTATE"&&pre.snapshotDigest===context.preSnapshotDigest,"PRE_WINDOW_STATE_DRIFT");
  started=true;await deploy(context.cleanVersion,plan.previousVersionId,"locked-preview");
  console.log("PAP-2098 locked preview ready: https://bo.staging.pinohouse.art/api/bo/access/custom-attribute-cutover/preview");
  console.log("Founder: verify authenticated preview digest; add separate approved live receipt in issue "+seed+" for this run. Expected digest "+approvedDigest+"; run "+runId+"; deadline "+context.deadline);
  let approval=null;
  while(Date.parse(await clock())<Date.parse(context.deadline)-180000){
   jit();const pages=JSON.parse(gh("repos/vmtct/pino-core/issues/"+seed+"/comments?per_page=100","--paginate","--slurp"));
   approval=findLiveApproval(pages.flat(),window);if(approval)break;await sleep(12000);
  }
  if(approval){
   context.approvalReceipt=approval.approvalReceipt;
   const pre=await observe(context);must(pre.state==="PRESTATE"&&pre.snapshotDigest===context.preSnapshotDigest,"LIVE_PRESTATE_DRIFT");
   const tag="pap2098-cutover-"+sourceSha.slice(0,12)+"-"+approval.approvalReceipt.split("#")[1];
   const at=await clock();must(Date.parse(at)<Date.parse(context.deadline)-120000,"WINDOW_TOO_SHORT");
   const admission=JSON.stringify({policy:"PAP-2098-ONE-SHOT-STAGING-CUSTOM-ATTRIBUTE",digest:approvedDigest,founderUserId:window.founderUserId,approvalReceipt:approval.approvalReceipt,approvedAt:at,expiresAt:context.deadline,sourceSha,versionTag:tag});
   context.admittedVersion=await upload(tag,admission);
   const newest=findLiveApproval(JSON.parse(gh("repos/vmtct/pino-core/issues/"+seed+"/comments?per_page=100","--paginate","--slurp")).flat(),window);
   must(newest?.commentId===approval.commentId&&Date.parse(await clock())<Date.parse(context.deadline)-60000,"LIVE_AUTHORITY_DRIFT");
   const again=await observe(context);must(again.state==="PRESTATE"&&again.snapshotDigest===context.preSnapshotDigest,"PRE_ACTIVATION_DRIFT");
   context.admissionAttempted=true;save();await deploy(context.admittedVersion,context.cleanVersion,"admitted");
   console.log("PAP-2098 live admission active. Only the authenticated Founder may submit the exact command once. No retry on ambiguous response.");
   while(Date.parse(await clock())<Date.parse(context.deadline)){
    const r=await observe(context);if(r.state!=="PRESTATE")break;await sleep(6000);
   }
  }
 }finally{
  try{
   if(started){
    const recovered=await reconcileWindow(io,context);
    if(recovered==="COMMITTED_CLEAN"){await migrationPreflight();const r=await observe(context);must(r.state==="COMMITTED"&&r.snapshotDigest===context.postSnapshotDigest,"FINAL_READBACK");}
    result=recovered;
   }
  }finally{save();}
 }
 must(result==="COMMITTED_CLEAN","WINDOW_NOT_COMMITTED");
 must(await active()===context.cleanVersion,"FINAL_SERVING_DRIFT");
 await verifyVersion(context.cleanVersion,cleanTag,null);
 writeFileSync("staging-release-receipt.json",JSON.stringify({kind:"CORE_STAGING_CD_PASS",sourceSha,runId,previousVersionId:plan.previousVersionId,activeVersionId:context.cleanVersion,trafficPercent:100,productionMutation:false},null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(e?.message?.startsWith("PAP2098_")?e.message:"PAP2098_HOLD_RECONCILE");process.exitCode=1;});
