// PAP-2697 WP-01: offline inventory and coordinated transition plan review.
// Source text signals are NOT a proof of effective provider permissions or effects.
import { check, sha, digest, positive, exactKeys, hashBytes, hashCanonical, same, unique, noAuthority } from './core-cd-v2-canonical.mjs';
const filename = n => typeof n==='string' && /^[A-Za-z0-9_.-]+\.ya?ml$/.test(n) && !n.startsWith('.');
const retired=new Set(['a-d-core-production-release.yml','train2-wfm-onb-core-production-release.yml','wfm-onb-core-production-candidate-release.yml','pre-ga-production-reset.yml','pre-ga-recovery-watchdog.yml','arrival-v0-live-test.yml']);
const historical=new Set(['core-production-release.yml','production-release-recovery-watchdog.yml','pre-ga-production-local-auth-verification.yml','production-live-durable-latch.yml']);
const credential=new Set(['production-runtime-secret-bootstrap.yml','core-cdv2-m4-bootstrap.yml','core-cdv2-m4c-rehearsal.yml','core-cdv2-m4c-user-auth-check.yml','core-cdv2-m4c-policy-review.yml','core-cdv2-m4c-scoped-qualification.yml']);
const signals=Object.freeze({
 OLD_D1:/pino-core-prod\b|2f26900d-ffa0-40aa-9d4e-01b72eb4bd71/i,
 FRESH_D1:/b7c0f18c-afc2-4f2c-beed-949838d9bbfd|pino-core-cutover-20261127-pap1017/i,
 PRODUCTION:/--env(?:ironment)?[ =]+production|environment:\s*(?:production|production-train)|CF_PROD|PRODUCTION.*TOKEN|pino-core-production|pino-core-greenfield/i,
 EFFECT:/wrangler\s+(?:versions\s+(?:upload|deploy)|deploy|rollback|secret\s+(?:put|delete|bulk)|d1\s+(?:migrations\s+apply|execute)|r2\s+(?:object|bucket)\s+(?:put|delete|create))|\/deployments|\/d1\/database|\/workers\/scripts|recover-worker-promotion|production-authority\//i,
 INDIRECT:/^\s*(?:uses:\s*(?:\.\/|[^#\s]+\/\.github\/workflows)|run:\s*(?:bash|node|npx|npm|python|pwsh|powershell))/im,
 DISABLED_JOB_HINT:/^\s*if:\s*false\s*$/im
});
function classify(name,tags){
 if(retired.has(name))return 'RETIRED_REVIEW';
 if(credential.has(name))return 'CREDENTIAL_SEPARATE';
 if(name.startsWith('core-greenfield-'))return 'STRUCTURAL_SEPARATE';
 if(historical.has(name)||/^core-production-migrations?-.+\.ya?ml$/.test(name))return 'LEGACY_QUARANTINE';
 if(name.startsWith('prod-')||tags.includes('PRODUCTION')||tags.includes('OLD_D1')||tags.includes('FRESH_D1'))return 'PRODUCTION_REVIEW';
 if(name==='ci.yml'||name.includes('staging'))return 'STAGING_CI_REVIEW';
 return 'UNCLASSIFIED_REVIEW';
}
export function buildWorkflowInventory(sourceSha,files){
 check(sha(sourceSha)&&Array.isArray(files)&&files.length>0,'SOURCE_INVENTORY_REQUIRED');
 const rows=files.map(f=>{
  exactKeys(f,['name','bytes'],'SOURCE_WORKFLOW_SHAPE');
  check(filename(f.name)&&Buffer.isBuffer(f.bytes)&&f.bytes.length>0,'SOURCE_WORKFLOW_INVALID');
  const text=f.bytes.toString('utf8');
  check(Buffer.from(text,'utf8').equals(f.bytes),'WORKFLOW_ENCODING');
  const tags=Object.entries(signals).filter(([,r])=>r.test(text)).map(([key])=>key).sort();
  return {name:f.name,sha256:hashBytes(f.bytes),tags,reviewClass:classify(f.name,tags)};
 }).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
 check(unique(rows.map(r=>r.name.toLowerCase())),'WORKFLOW_DUPLICATE');
 return {kind:'PINO_CORE_CD_V2_SOURCE_CENSUS_V1',sourceSha,rows};
}
const externalDomains=['cloudflare-builds','external-operators','manual-api','other-repositories','scheduled-effects'];
const coverageModes=['FENCED','DISABLED','READ_ONLY','STAGING_ISOLATED','SEPARATE_PROTECTED'];
const lockDomain='pino-core-production-global-writer-v2';
const allFalse={...noAuthority,transitionAuthorized:false,globalLockAcquired:false};
function validateCoverage(rows,expected,code){
 check(Array.isArray(rows)&&same(rows.map(r=>r.id),expected),'COVERAGE_INCOMPLETE:'+code);
 for(const r of rows){
  exactKeys(r,['id','disposition','proofSha256','lockDomain'],code);
  check(coverageModes.includes(r.disposition)&&digest(r.proofSha256),'COVERAGE_DISPOSITION:'+code);
  check(r.lockDomain===(['FENCED','SEPARATE_PROTECTED'].includes(r.disposition)?lockDomain:null),'WRITER_LOCK_DOMAIN_DRIFT:'+code);
 }
}
function transitionReview({inventory,independentInventory,providerWorkflowList,plan,observedPredecessor,expectedConfigSha256}={}){
 check(inventory?.kind==='PINO_CORE_CD_V2_SOURCE_CENSUS_V1'&&sha(inventory.sourceSha)&&Array.isArray(inventory.rows)&&inventory.rows.length>0,'INVENTORY_MISSING');
 // The trusted adapter must regenerate these rows from the complete source tree.
 check(same(inventory,independentInventory),'SOURCE_INVENTORY_DRIFT');
 const names=inventory.rows.map(r=>r.name);
 check(names.every(filename)&&unique(names.map(n=>n.toLowerCase()))&&same(names,[...names].sort()),'SOURCE_INVENTORY_ORDER');
 check(inventory.rows.every(r=>digest(r.sha256)&&Array.isArray(r.tags)&&r.reviewClass===classify(r.name,r.tags)),'SOURCE_INVENTORY_ROW');
 exactKeys(plan,['kind','sourceSha','sourceInventorySha256','workflowCoverage','externalCoverage','providerInventorySha256','candidateConfigSha256','lockDomain','newLane','predecessor','changeWindowEvidenceSha256','guardPlanSha256'],'TRANSITION_PLAN_SHAPE');
 check(plan.kind==='PINO_CORE_CD_V2_TRANSITION_PLAN_V1'&&plan.sourceSha===inventory.sourceSha&&plan.sourceInventorySha256===hashCanonical(inventory),'PLAN_SOURCE_DRIFT');
 check(digest(expectedConfigSha256)&&plan.candidateConfigSha256===expectedConfigSha256&&digest(plan.changeWindowEvidenceSha256)&&digest(plan.guardPlanSha256),'PLAN_DIGEST_MISSING');
 check(plan.lockDomain===lockDomain,'GLOBAL_LOCK_DOMAIN_REQUIRED');
 exactKeys(plan.predecessor,['deploymentId','versionId'],'PREDECESSOR_SHAPE');
 check(plan.predecessor.deploymentId!==plan.predecessor.versionId&&[plan.predecessor.deploymentId,plan.predecessor.versionId].every(x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x))&&same(plan.predecessor,observedPredecessor),'PREDECESSOR_DRIFT');
 exactKeys(plan.newLane,['path','lockDomain','mode','protectedEnvironment','workflowSha256'],'NEW_LANE_SHAPE');
 check(plan.newLane.path==='.github/workflows/core-production-cd.yml'&&plan.newLane.lockDomain===lockDomain&&plan.newLane.mode==='EXACT_FOUNDER_PROTECTED'&&plan.newLane.protectedEnvironment==='core-production-cd-v2'&&digest(plan.newLane.workflowSha256),'NEW_LANE_UNQUALIFIED');
 check(!names.includes('core-production-cd.yml'),'NEW_LANE_ALREADY_PRESENT_RECONCILE');
 // Complete provider list includes disabled and historic workflow entries. No
 // workflow may silently disappear because its file was deleted from main.
 exactKeys(providerWorkflowList,['complete','rows'],'PROVIDER_WORKFLOW_LIST_SHAPE');
 check(providerWorkflowList.complete===true&&Array.isArray(providerWorkflowList.rows)&&providerWorkflowList.rows.length>=names.length,'PROVIDER_LIST_INCOMPLETE');
 const observed=providerWorkflowList.rows;
 for(const r of observed){
  exactKeys(r,['id','name','state'],'PROVIDER_WORKFLOW_ROW');
  check(positive(r.id)&&filename(r.name)&&['active','disabled_manually','disabled_inactivity','deleted'].includes(r.state),'PROVIDER_WORKFLOW_IDENTITY');
 }
 const observedNames=observed.map(r=>r.name);
 check(unique(observed.map(r=>r.id))&&unique(observedNames.map(n=>n.toLowerCase()))&&same(observedNames,[...observedNames].sort())&&names.every(n=>observedNames.includes(n)),'PROVIDER_WORKFLOW_COVERAGE');
 check(plan.providerInventorySha256===hashCanonical(providerWorkflowList),'PROVIDER_WORKFLOW_DRIFT');
 validateCoverage(plan.workflowCoverage,observedNames,'WORKFLOWS');
 validateCoverage(plan.externalCoverage,externalDomains,'EXTERNAL_WRITERS');
 for(let i=0;i<observed.length;i++){
  const row=observed[i],cover=plan.workflowCoverage[i],source=inventory.rows.find(r=>r.name===row.name);
  if(!source)check(cover.disposition==='DISABLED'&&row.state!=='active','HISTORIC_ACTIVE_WRITER');
  if(cover.disposition==='DISABLED')check(row.state!=='active','UNPROVEN_DISABLED_WORKFLOW');
  // Source labels never prove read-only/isolated behavior; protected historical
  // paths cannot be relabelled as a routine or Staging writer.
  if(source&&['LEGACY_QUARANTINE','RETIRED_REVIEW'].includes(source.reviewClass))check(['FENCED','DISABLED'].includes(cover.disposition),'LEGACY_NOT_FENCED');
  if(source&&['CREDENTIAL_SEPARATE','STRUCTURAL_SEPARATE'].includes(source.reviewClass))check(['FENCED','DISABLED','SEPARATE_PROTECTED','READ_ONLY'].includes(cover.disposition),'SEPARATE_LANE_RECLASSIFIED');
  if(source&&source.reviewClass==='UNCLASSIFIED_REVIEW')check(['FENCED','DISABLED','READ_ONLY','STAGING_ISOLATED','SEPARATE_PROTECTED'].includes(cover.disposition),'UNKNOWN_LANE_NOT_REVIEWED');
 }
 return {status:'COORDINATED_TRANSITION_SHAPE_REVIEW_ONLY',planSha256:hashCanonical(plan),...allFalse};
}
export function reviewCoordinatedTransition(input){
 try{return transitionReview(input)}catch(e){return {status:'HOLD',reason:e.message,...allFalse};}
}
export const WRITER_LOCK_DOMAIN=lockDomain;
export const EXTERNAL_WRITER_DOMAINS=Object.freeze([...externalDomains]);
