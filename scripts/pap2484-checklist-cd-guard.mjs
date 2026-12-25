/** PAP-2484: read-only Checklist mode fence inside the existing protected Core CD.
 * Does not authorize an activation, grant, deployment, or rollback. The caller
 * retains the exact-main/CI checks and serialized staging mutation locks.
 */
import assert from "node:assert/strict";
import {assertTeamStaffRecoveryMail} from "./pap2931-staff-recovery-mail-metadata.mjs";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {readStagingMode,assertChecklistTeamCutoverMetadata} from "./pap2484-checklist-cutover-preflight.mjs";
const account="952c3c8a236f8e4cbcf6ee10b86ad70c";
const coreWorker="pino-core-staging",teamWorker="pino-team-os-staging";
const founderWorker="pino-founder-ho-staging";
const stagingDb="a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const modeKey="CLASS_OPENING_CHECKLIST_MODE",uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha=/^[0-9a-f]{40}$/,run=/^[1-9][0-9]*$/;
const modes=["BRIDGE","CHECKLIST_V1","HOLD"];
function serving(evidence,versionId){
  const a=evidence?.deployments?.result?.deployments?.[0],vs=a?.versions;
  assert.ok(uuid.test(versionId??"")&&evidence?.deployments?.success===true&&Array.isArray(vs)&&vs.length===1&&vs[0].version_id===versionId&&vs[0].percentage===100,"Exact single serving version required");
  const v=evidence?.version?.result,b=v?.resources?.bindings;
  assert.ok(evidence?.version?.success===true&&v?.id===versionId&&Array.isArray(b)&&b.every(x=>typeof x?.name==="string"&&x.name.length>0)&&new Set(b.map(x=>x.name)).size===b.length,"Serving binding metadata missing or ambiguous");
  return {bindings:new Map(b.map(x=>[x.name,x])),annotation:a.annotations?.["workers/message"]};
}
function text(b,k,value){assert.ok(b.get(k)?.type==="plain_text"&&b.get(k).text===value,"Invalid "+k)}
function coreMode(evidence,versionId){
  const {bindings:b,annotation}=serving(evidence,versionId);
  text(b,"APP_ENV","staging");
  assert.ok(b.get("DB")?.type==="d1"&&b.get("DB").id===stagingDb,"Wrong Core Staging DB");
  assert.equal(b.get("STAFF_PASSWORD_PEPPER")?.type,"secret_text","Missing Staff password boundary");
  const explicit=b.has(modeKey),mode=explicit?b.get(modeKey).text:"BRIDGE";
  assert.ok(modes.includes(mode)&&(!explicit||b.get(modeKey).type==="plain_text"),"Invalid served Checklist mode");
  return {mode,explicit,annotation};
}
function expectedFrom(evidence,prefix,versionId){
  const {annotation}=serving(evidence,versionId);
  const m=new RegExp("^"+prefix+" sha=([0-9a-f]{40}) run=([1-9][0-9]*)$").exec(annotation??"");
  assert.ok(m,"Guarded serving provenance required");
  return {sourceSha:m[1],runId:m[2],versionId};
}
function activeVersion(evidence){return evidence?.deployments?.result?.deployments?.[0]?.versions?.[0]?.version_id}
function teamActive(evidence,versionId){
  const {bindings:b}=serving(evidence,versionId);
  expectedFrom(evidence,"team-cd-guarded staging",versionId);
  text(b,"APP_ENV","staging");text(b,"BO_UI_ONLY","enabled");text(b,"CHECKLIST_M3_RUNTIME","enabled");text(b,"CHECKLIST_M1_REVIEW","disabled");
  assert.ok(b.get("CHECKLIST_M3_CORE_VERSION_ID")?.type==="plain_text"&&uuid.test(b.get("CHECKLIST_M3_CORE_VERSION_ID").text),"Missing native Team supplier pin");
  for(const [name,entrypoint] of [["PINO_BO_CORE","BoAccessControlPlane"],["PINO_TOS_LEARNING_CORE","TosLearningControlPlane"]]){
    const x=b.get(name);assert.ok(x?.type==="service"&&x.service===coreWorker&&x.entrypoint===entrypoint,"Invalid Team private supplier "+name);
  }
  assertTeamStaffRecoveryMail(b);
  for(const x of b.values()){
    assert.ok(!/BYPASS|INGRESS/.test(x.name),"Unsafe Team binding");
    if(x.type==="service")assert.equal(x.service,coreWorker,"Foreign Team service");
  }
}
export function assertChecklistCdPre({config,previousVersionId,coreEvidence,teamEvidence,founderEvidence}){
  const target=readStagingMode(config),explicit=Object.hasOwn(config.env.staging.vars,modeKey);
  const prior=coreMode(coreEvidence,previousVersionId);
  // keep_vars:true: omission cannot roll back a persisted remote mode.
  if(!explicit)assert.equal(prior.mode,"BRIDGE","Explicit tracked Checklist mode required for recovery");
  if(prior.mode!==target){
    assert.ok(explicit&&((prior.mode==="BRIDGE"&&target==="CHECKLIST_V1")||
      (prior.mode==="CHECKLIST_V1"&&["BRIDGE","HOLD"].includes(target))||(prior.mode==="HOLD"&&target==="BRIDGE")),"Unsupported Checklist mode transition");
  }
  if(target==="CHECKLIST_V1"){
    const tv=activeVersion(teamEvidence);teamActive(teamEvidence,tv);
    const teamBindings=serving(teamEvidence,tv).bindings;
    if(teamBindings.has("PINO_HO_CHECKLIST_CORE")){
      const ho=teamBindings.get("PINO_HO_CHECKLIST_CORE");
      assert.ok(ho.type==="service"&&ho.service===coreWorker&&ho.entrypoint==="HoChecklistControlPlane","Invalid legacy HO supplier");
    }else{
      const {bindings}=serving(founderEvidence,activeVersion(founderEvidence));
      text(bindings,"APP_ENV","staging");
      const ho=bindings.get("PINO_HO_CHECKLIST_CORE");
      assert.ok(ho?.type==="service"&&ho.service===coreWorker&&ho.entrypoint==="HoChecklistControlPlane","Invalid Founder HO supplier");
    }
    if(prior.mode==="BRIDGE"){
      // The initial transition must consume the actual still-serving BRIDGE
      // supplier pin. Later Core source releases retain native service bindings;
      // every guarded Team deployment independently rechecks its supplier pin.
      assertChecklistTeamCutoverMetadata(coreEvidence,expectedFrom(coreEvidence,"staging",previousVersionId),
        teamEvidence,expectedFrom(teamEvidence,"team-cd-guarded staging",tv));
    }
  }
  return Object.freeze({stage:"pre",from:prior.mode,to:target,previousVersionId,authorization:"NOT_EVALUATED"});
}
export function assertChecklistCdPost({config,coreEvidence,versionId,sourceSha,runId}){
  assert.ok(sha.test(sourceSha??"")&&run.test(runId??""),"Exact CD source/run required");
  const target=readStagingMode(config),explicit=Object.hasOwn(config.env.staging.vars,modeKey);
  const a=coreMode(coreEvidence,versionId);
  assert.equal(a.annotation,"staging sha="+sourceSha+" run="+runId,"Serving CD provenance mismatch");
  assert.equal(a.mode,target,"Serving Checklist mode mismatch");
  if(explicit)assert.ok(a.explicit,"Explicit Checklist binding not persisted");
  return Object.freeze({stage:"post",mode:target,versionId,authorization:"NOT_EVALUATED"});
}
async function fetchEvidence(worker,versionId,token){
  assert.ok([coreWorker,teamWorker,founderWorker].includes(worker),"Unknown Staging Worker");
  const base="https://api.cloudflare.com/client/v4/accounts/"+account+"/workers/scripts/"+worker;
  const get=async path=>{
    const r=await fetch(base+path,{method:"GET",headers:{authorization:"Bearer "+token},redirect:"error",signal:AbortSignal.timeout(20000)});
    if(!r.ok)throw Error("Provider metadata unavailable (HTTP "+r.status+")");
    return r.json();
  };
  const deployments=await get("/deployments?per_page=5"),actual=deployments?.result?.deployments?.[0]?.versions?.[0]?.version_id;
  const id=versionId??actual;
  assert.ok(uuid.test(id??""),"No canonical active Staging version");
  const version=await get("/versions/"+id);
  return {deployments,version};
}
async function main(){
  const [phase,versionId,...extra]=process.argv.slice(2);
  assert.ok(["pre","post"].includes(phase)&&uuid.test(versionId??"")&&!extra.length,"Usage: guard pre|post VERSION");
  assert.equal(process.env.CF_ACCOUNT_ID,account,"Wrong provider account");
  assert.equal(process.env.CORE_STAGING_WORKER,coreWorker,"Wrong Worker");
  const token=process.env.CLOUDFLARE_API_TOKEN;assert.ok(token,"Missing protected provider token");
  const config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
  const coreEvidence=await fetchEvidence(coreWorker,versionId,token);
  const result=phase==="pre"?assertChecklistCdPre({config,previousVersionId:versionId,coreEvidence,
    ...(readStagingMode(config)==="CHECKLIST_V1"?{teamEvidence:await fetchEvidence(teamWorker,undefined,token),
      founderEvidence:await fetchEvidence(founderWorker,undefined,token)}:{})}):
    assertChecklistCdPost({config,coreEvidence,versionId,sourceSha:process.env.CORE_SHA,runId:process.env.GITHUB_RUN_ID});
  console.log("CHECKLIST_CD_MODE_FENCE",JSON.stringify(result));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(()=>{console.error("CHECKLIST_CD_MODE_FENCE_HOLD: read-only metadata or mode contract failed");process.exitCode=1});
}
