import {assertMigrationOrder} from './core-cd-v2-migration-order.mjs';
// PAP-2697 WP-02: immutable regular-CD candidate, offline structural review.
// This library cannot acquire authority, access a provider, dispatch or deploy.
import { BASELINE } from './core-cd-v2-baseline.mjs';
import { check, sha, digest, uuid, positive, exactKeys, canonicalJson, hashCanonical, same, unique, noAuthority } from './core-cd-v2-canonical.mjs';
const REPO='vmtct/pino-core', KIND='PINO_CORE_CD_V2_CANDIDATE_V1';
const CI='.github/workflows/ci.yml', CD='.github/workflows/candidate-staging-deploy.yml';
const iso=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const maxWindowMs=24*60*60*1000;
const label=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(v);
const hash=v=>check(digest(v),'SHA256_REQUIRED');
const id=v=>check(positive(v),'POSITIVE_ID_REQUIRED');
const version=v=>check(uuid(v),'VERSION_OR_DEPLOYMENT_ID_REQUIRED');
const strict=(obj,keys,code)=>exactKeys(obj,keys.split(' '),code);
const list=(xs,validate,code)=>{check(Array.isArray(xs),code);xs.forEach(validate);};
const sorted=xs=>unique(xs)&&xs.every((x,i)=>i===0||xs[i-1]<x);
const path=v=>typeof v==='string'&&v.length<=240&&/^[A-Za-z0-9_.@-]+(?:\/[A-Za-z0-9_.@-]+)*$/.test(v)&&!v.split('/').some(p=>p==='.'||p==='..');
const safetyRank={A:0,B:1,C:2};
const riskSignals={STATIC_OR_READ_ONLY:0,BOUNDED_RUNTIME_MUTATION:1,MULTI_SURFACE_COMPOSITION:1,DATABASE_OR_DATA_MIGRATION:2,AUTHN_OR_AUTHZ:2,CROSS_RUNTIME:2,EXTERNAL_INTEGRATION:2,COMPLEX_BROWSER_JOURNEY:2};
function run(x,workflow,sourceSha){
  strict(x,'workflow workflowId runId attempt sourceSha jobIds receiptSha256','RUN_SHAPE');
  check(x.workflow===workflow&&x.sourceSha===sourceSha,'RUN_WORKFLOW_OR_SHA_DRIFT');
  [x.workflowId,x.runId,x.attempt].forEach(id);
  check(Array.isArray(x.jobIds)&&x.jobIds.length>0&&unique(x.jobIds)&&x.jobIds.every(positive)&&x.jobIds.every((v,i)=>i===0||x.jobIds[i-1]<v),'RUN_JOB_IDS');
  hash(x.receiptSha256);
}
function namedDigest(x,pattern,code){
  strict(x,'name sha256',code);
  check(typeof x.name==='string'&&pattern(x.name),code);hash(x.sha256);
}
function migrationFiles(xs,historical=false){
  list(xs,x=>namedDigest(x,n=>/^\d{4}_[A-Za-z0-9_-]+\.sql$/.test(n),'MIGRATION_FILE_INVALID'),'MIGRATION_LIST_REQUIRED');
  assertMigrationOrder(xs,{historical});
}
export function validateCandidate(m) {
  strict(m,'kind schemaVersion source ci staging artifact target migrations features dependencies risk allowedActions issuedAt expiresAt','MANIFEST_SHAPE');
  check(m.kind===KIND&&m.schemaVersion===1,'MANIFEST_VERSION');
  check(iso(m.issuedAt)&&iso(m.expiresAt)&&Date.parse(m.issuedAt)<Date.parse(m.expiresAt)&&Date.parse(m.expiresAt)-Date.parse(m.issuedAt)<=maxWindowMs,'MANIFEST_TIME_WINDOW');
  strict(m.source,'repository ref sha mergePr mergeCommit controlSha','SOURCE_SHAPE');
  const s=m.source;
  check(s.repository===REPO&&s.ref==='refs/heads/main'&&sha(s.sha)&&s.mergeCommit===s.sha&&sha(s.controlSha),'SOURCE_IDENTITY');
  id(s.mergePr);
  run(m.ci,CI,s.sha);
  strict(m.staging,'run versionId deploymentId qualifiedBundleSha256 configSha256 acceptanceSha256 securitySha256','STAGING_SHAPE');
  run(m.staging.run,CD,s.sha);
  check(m.ci.runId!==m.staging.run.runId&&m.ci.workflowId!==m.staging.run.workflowId,'CI_CD_IDENTITY_ALIAS');
  version(m.staging.versionId);version(m.staging.deploymentId);
  check(m.staging.versionId!==m.staging.deploymentId,'STAGING_IDENTITY_ALIAS');
  [m.staging.qualifiedBundleSha256,m.staging.configSha256,m.staging.acceptanceSha256,m.staging.securitySha256].forEach(hash);
  strict(m.artifact,'bundleSha256 modules lockfileSha256 toolchain productionConfigSha256','ARTIFACT_SHAPE');
  const a=m.artifact;
  [a.bundleSha256,a.lockfileSha256,a.productionConfigSha256].forEach(hash);
  check(a.bundleSha256===m.staging.qualifiedBundleSha256,'STAGING_RUNTIME_BYTES_MISMATCH');
  check(a.productionConfigSha256!==m.staging.configSha256,'ENVIRONMENT_CONFIG_ALIAS');
  list(a.modules,x=>namedDigest(x,path,'MODULE_INVALID'),'MODULES_REQUIRED');
  check(a.modules.length>0&&sorted(a.modules.map(x=>x.name)),'MODULE_ORDER_OR_DUPLICATE');
  strict(a.toolchain,'node wrangler','TOOLCHAIN_SHAPE');
  check(/^\d+\.\d+\.\d+$/.test(a.toolchain.node)&&typeof a.toolchain.node==='string'&&/^\d+\.\d+\.\d+$/.test(a.toolchain.wrangler)&&typeof a.toolchain.wrangler==='string','TOOLCHAIN_VERSION_REQUIRED');
  strict(m.target,'accountId worker environment predecessorVersionId predecessorDeploymentId bindingContractSha256','TARGET_SHAPE');
  const t=m.target;
  check(t.accountId===BASELINE.accountId&&t.worker===BASELINE.worker&&t.environment===BASELINE.environment&&t.bindingContractSha256===hashCanonical(BASELINE),'TARGET_CONTRACT_DRIFT');
  version(t.predecessorVersionId);version(t.predecessorDeploymentId);
  check(unique([t.predecessorVersionId,t.predecessorDeploymentId,m.staging.versionId,m.staging.deploymentId]),'ENVIRONMENT_VERSION_ALIAS');
  strict(m.migrations,'before delta beforeHead classification qualificationSha256','MIGRATION_SHAPE');
  const mg=m.migrations;
  migrationFiles(mg.before,true);migrationFiles(mg.delta);
  check(mg.before.length>0&&mg.beforeHead===mg.before.at(-1).name,'MIGRATION_PREDECESSOR_HEAD');
  migrationFiles([...mg.before,...mg.delta],true);
  check(mg.delta.every(x=>x.name.slice(0,4)>mg.beforeHead.slice(0,4)),'NEW_MIGRATION_PREFIX_NOT_FORWARD');
  strict(m.features,'included activeHolds accepted securityEvidenceSha256','FEATURE_SHAPE');
  const f=m.features;
  for(const xs of [f.included,f.activeHolds])check(Array.isArray(xs)&&xs.every(label)&&sorted(xs),'FEATURE_IDS_INVALID');
  check(f.included.length>0&&f.included.every(x=>!f.activeHolds.includes(x)),'FEATURE_HOLD_OR_EMPTY_SCOPE');
  list(f.accepted,x=>{strict(x,'id sourceSha evidenceSha256','FEATURE_ACCEPTANCE_SHAPE');check(label(x.id)&&x.sourceSha===s.sha,'FEATURE_ACCEPTANCE_SOURCE');hash(x.evidenceSha256);},'FEATURE_ACCEPTANCE_REQUIRED');
  check(same(f.accepted.map(x=>x.id),f.included),'FEATURE_ACCEPTANCE_COVERAGE');
  hash(f.securityEvidenceSha256);
  list(m.dependencies,x=>{
    strict(x,'id repository versionId deploymentId contractSha256','DEPENDENCY_SHAPE');
    check(label(x.id)&&typeof x.repository==='string'&&/^vmtct\/[a-z0-9._-]+$/.test(x.repository)&&x.repository!==REPO,'DEPENDENCY_IDENTITY');
    version(x.versionId);version(x.deploymentId);hash(x.contractSha256);
  },'DEPENDENCIES_REQUIRED');
  check(sorted(m.dependencies.map(x=>x.id))&&unique(m.dependencies.map(x=>x.repository))&&unique([t.predecessorVersionId,t.predecessorDeploymentId,m.staging.versionId,m.staging.deploymentId,...m.dependencies.flatMap(x=>[x.versionId,x.deploymentId])]),'DEPENDENCY_DUPLICATE_OR_ALIAS');
  strict(m.risk,'tier safetyClass signals structuralChange qualificationSha256','RISK_SHAPE');
  const rk=m.risk;
  check(['R1','R2'].includes(rk.tier)&&rk.structuralChange===false&&Object.hasOwn(safetyRank,rk.safetyClass),'STRUCTURAL_OR_UNCLASSIFIED_HOLD');
  check(Array.isArray(rk.signals)&&rk.signals.length>0&&sorted(rk.signals)&&rk.signals.every(x=>Object.hasOwn(riskSignals,x)),'RISK_SIGNALS_INVALID');
  check(safetyRank[rk.safetyClass]>=Math.max(...rk.signals.map(x=>riskSignals[x])),'RISK_DOWNGRADE');
  hash(rk.qualificationSha256);
  const r1=rk.tier==='R1';
  if(r1)check(mg.classification==='NONE'&&mg.delta.length===0&&mg.qualificationSha256===null&&!rk.signals.includes('DATABASE_OR_DATA_MIGRATION'),'R1_SCHEMA_CHANGE');
  else {check(mg.classification==='ADDITIVE_COMPATIBLE'&&mg.delta.length>0&&rk.safetyClass==='C'&&rk.signals.includes('DATABASE_OR_DATA_MIGRATION'),'R2_MIGRATION_CLASS');hash(mg.qualificationSha256);}
  const expected=r1?['UPLOAD_NON_SERVING','PROMOTE_EXACT','VERIFY_POSTFLIGHT']:['APPLY_EXACT_MIGRATIONS','UPLOAD_NON_SERVING','PROMOTE_EXACT','VERIFY_POSTFLIGHT'];
  check(same(m.allowedActions,expected),'ACTION_SCOPE_DRIFT');
  return {status:'IMMUTABLE_CANDIDATE_REVIEW_ONLY',candidateSha256:hashCanonical(m),...noAuthority};
}
export function canonicalManifestBytes(m) {
  validateCandidate(m);
  return Buffer.from(canonicalJson(m),'utf8');
}
// Re-encoding equality rejects duplicate JSON keys, alternate encodings,
// trailing whitespace and unsorted keys at the immutable byte boundary.
export function parseCanonicalManifestBytes(bytes) {
  check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=4*1024*1024,'MANIFEST_BYTES_INVALID');
  const m=JSON.parse(bytes.toString('utf8'));
  check(bytes.equals(canonicalManifestBytes(m)),'NON_CANONICAL_MANIFEST_BYTES');
  return m;
}
// Approval is intentionally outside the candidate digest (no circular hash).
// The caller must independently retrieve the actual authority event; shape
// checks cannot attest actor identity, signature, run success or replay state.
export function reviewAuthorityShape(m,auth,now) {
  const v=validateCandidate(m);
  strict(auth,'kind repository actor issueNumber sourceSha candidateSha256 issuedAt expiresAt allowedActions','AUTHORITY_SHAPE');
  check(auth.kind==='PINO_CORE_CD_V2_AUTHORITY_V1'&&auth.repository===REPO&&auth.actor==='vmtct'&&positive(auth.issueNumber),'AUTHORITY_IDENTITY');
  check(auth.sourceSha===m.source.sha&&auth.candidateSha256===v.candidateSha256&&same(auth.allowedActions,m.allowedActions),'AUTHORITY_EXACT_SCOPE');
  check(iso(now)&&iso(auth.issuedAt)&&iso(auth.expiresAt)&&Date.parse(m.issuedAt)<=Date.parse(auth.issuedAt)&&Date.parse(auth.issuedAt)<=Date.parse(now)&&Date.parse(now)<Date.parse(auth.expiresAt)&&Date.parse(auth.expiresAt)<=Date.parse(m.expiresAt),'AUTHORITY_STALE_OR_FUTURE');
  return {status:'AUTHORITY_SHAPE_MATCH_ONLY',...noAuthority};
}
export function compareCandidateObservations({manifest,independentlyReconstructedManifest,currentMainSha,currentControlSha,authority,now}={}) {
  try{
    const v=validateCandidate(manifest);
    check(currentMainSha===manifest.source.sha&&currentControlSha===manifest.source.controlSha,'SOURCE_OR_CONTROL_DRIFT');
    check(validateCandidate(independentlyReconstructedManifest).candidateSha256===v.candidateSha256,'RECONSTRUCTED_EVIDENCE_MISMATCH');
    reviewAuthorityShape(manifest,authority,now);
    return {status:'OFFLINE_COMPARISON_MATCH_ONLY',candidateSha256:v.candidateSha256,...noAuthority};
  }catch(e){return {status:'HOLD',reason:e.message,...noAuthority};}
}
