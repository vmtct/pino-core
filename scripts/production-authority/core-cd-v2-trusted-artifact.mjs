// PAP-2697 WP-02. Trusted read transport boundary, no mutation or deployment.
// The hosting adapter owns authenticated GET/download custody and clock;
// callbacks supplied by a fixture/caller are not themselves trusted authority.
import {check,digest,positive,exactKeys,hashBytes,hashCanonical,canonicalJson,same,unique,noAuthority} from './core-cd-v2-canonical.mjs';
import {validateCandidate} from './core-cd-v2-manifest.mjs';
import {parseRuntimePack,reviewRuntimeArtifact,decodeExactVersionModuleReadback} from './core-cd-v2-artifact.mjs';
import {extractSingleArtifactZip} from './core-cd-v2-zip.mjs';
const REPO='vmtct/pino-core', REPO_ID=1332939115;
const PACK='core-cd-v2-runtime-pack', RECEIPT='core-cd-v2-runtime-receipt';
const PACK_FILE='runtime-pack.json', RECEIPT_FILE='runtime-receipt.json';
const CI_NAMES=['Fast feedback (lint, typecheck, reviewer boundary)','Core governance, migrations and typecheck','Core Vitest shard 1/4','Core Vitest shard 2/4','Core Vitest shard 3/4','Core Vitest shard 4/4','validate'].sort();
const time=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?Date.parse(v):NaN;
const sortId=xs=>[...xs].sort((a,b)=>a.id-b.id);
const bound=(o,n,k)=>Array.isArray(o?.[k])&&Number.isSafeInteger(o.total_count)&&o.total_count>=0&&o.total_count<=n&&o[k].length===o.total_count;
const repoOk=o=>o?.id===REPO_ID&&o.full_name===REPO;
function canonicalReceipt(bytes){
 check(Buffer.isBuffer(bytes)&&bytes.length<=65536,'RECEIPT_BYTES_LIMIT');
 const r=JSON.parse(bytes.toString('utf8'));
 check(Buffer.from(canonicalJson(r),'utf8').equals(bytes),'RECEIPT_NOT_CANONICAL');
 return r;
}
async function runEvidence(get,m,rec,isCI){
 check(rec.attempt===1,'FIRST_ATTEMPT_ONLY');
 const workflow=await get('actions/workflows/'+rec.workflow.split('/').at(-1));
 check(workflow?.id===rec.workflowId&&workflow.path===rec.workflow&&workflow.state==='active','WORKFLOW_IDENTITY_DRIFT');
 const run=await get('actions/runs/'+rec.runId);
 check(run?.id===rec.runId&&run.workflow_id===rec.workflowId&&run.path===rec.workflow&&run.head_sha===m.source.sha&&run.head_branch==='main'&&repoOk(run.repository)&&repoOk(run.head_repository),'RUN_SOURCE_IDENTITY');
 check(run.run_attempt===1&&run.status==='completed'&&run.conclusion==='success','RUN_NOT_EXACT_SUCCESS');
 check(run.event===(isCI?'push':'workflow_run'),'RUN_EVENT_NOT_CANONICAL');
 check(Number.isFinite(time(run.run_started_at))&&time(run.run_started_at)<=time(run.updated_at),'RUN_TIME_INVALID');
 const jobs=await get('actions/runs/'+rec.runId+'/attempts/1/jobs?per_page=100');
 check(bound(jobs,100,'jobs')&&jobs.jobs.length>0,'RUN_JOB_LIST_INCOMPLETE');
 const rows=sortId(jobs.jobs).map(j=>{
  check(positive(j.id)&&j.run_id===rec.runId&&j.run_attempt===1&&j.head_sha===m.source.sha&&j.status==='completed'&&j.conclusion==='success'&&typeof j.name==='string','JOB_NOT_EXACT_SUCCESS');
  return {id:j.id,name:j.name};
 });
 check(unique(rows.map(x=>x.id))&&same(rows.map(x=>x.id),rec.jobIds),'RUN_JOB_IDS_DRIFT');
 check(same(rows.map(x=>x.name).sort(),isCI?CI_NAMES:['release']),'CANONICAL_JOB_SET_DRIFT');
 const observation={kind:isCI?'CORE_CI_NATIVE_RUN_V1':'CORE_STAGING_NATIVE_RUN_V1',repositoryId:REPO_ID,sourceSha:m.source.sha,workflowId:rec.workflowId,runId:rec.runId,attempt:1,event:run.event,jobs:rows,runStartedAt:run.run_started_at,updatedAt:run.updated_at};
 if(isCI)check(hashCanonical(observation)===rec.receiptSha256,'CI_NATIVE_EVIDENCE_DIGEST_DRIFT');
 return observation;
}
function artifacts(list,m,run,now){
 check(bound(list,100,'artifacts'),'ARTIFACT_LIST_INCOMPLETE');
 check(list.artifacts.every(x=>positive(x.id)&&typeof x.name==='string')&&unique(list.artifacts.map(x=>x.id)),'ARTIFACT_LIST_IDENTITY');
 const selected=[PACK,RECEIPT].map(name=>{
  const rows=list.artifacts.filter(x=>x.name===name);
  check(rows.length===1,'ARTIFACT_NAME_NOT_UNIQUE:'+name);
  const a=rows[0],w=a.workflow_run;
  check(w?.id===run.runId&&w.repository_id===REPO_ID&&w.head_repository_id===REPO_ID&&w.head_branch==='main'&&w.head_sha===m.source.sha,'ARTIFACT_RUN_SOURCE_DRIFT');
  check(a.expired===false&&time(a.created_at)>=time(run.runStartedAt)&&time(a.created_at)<=time(run.updatedAt)&&time(a.expires_at)>now,'ARTIFACT_EXPIRED_OR_OUTSIDE_RUN');
  check(positive(a.size_in_bytes)&&typeof a.digest==='string'&&/^sha256:[0-9a-f]{64}$/.test(a.digest),'ARTIFACT_NATIVE_DIGEST_REQUIRED');
  return {id:a.id,name:a.name,zipSha256:a.digest.slice(7),sizeInBytes:a.size_in_bytes,createdAt:a.created_at,expiresAt:a.expires_at};
 });
 check(unique(selected.map(x=>x.id)),'ARTIFACT_ID_ALIAS');
 return selected;
}
async function mainAndPR(get,m){
 const ref=await get('git/ref/heads/main');
 check(ref?.ref==='refs/heads/main'&&ref.object?.sha===m.source.sha,'CURRENT_MAIN_DRIFT');
 const pr=await get('pulls/'+m.source.mergePr);
 check(pr?.number===m.source.mergePr&&pr.merged===true&&pr.merge_commit_sha===m.source.sha&&pr.base?.ref==='main'&&repoOk(pr.base.repo),'MERGED_PR_IDENTITY');
}
async function trustedReview({manifest:m,now,readGithub,downloadZip,readCloudflare,productionConfigBytes,stagingConfigBytes}={}){
 validateCandidate(m);
 check(typeof readGithub==='function'&&typeof downloadZip==='function'&&typeof readCloudflare==='function','READ_TRANSPORT_REQUIRED');
 const instant=time(now);
 check(instant>=time(m.issuedAt)&&instant<time(m.expiresAt),'MANIFEST_NOT_CURRENT');
 // Relative path is generated here from validated source identities, never from a response URL.
 const get=p=>readGithub('/repos/'+REPO+'/'+p);
 await mainAndPR(get,m);
 const ci=await runEvidence(get,m,m.ci,true),cd=await runEvidence(get,m,m.staging.run,false);
 check(time(ci.updatedAt)<=time(cd.runStartedAt),'CI_NOT_BEFORE_STAGING');
 const path='actions/runs/'+cd.runId+'/artifacts?per_page=100';
 const list=artifacts(await get(path),m,cd,instant);
 const [packMeta,receiptMeta]=list;
 const receiptBytes=extractSingleArtifactZip(await downloadZip(receiptMeta.id),{...receiptMeta,name:RECEIPT_FILE,maxEntryBytes:65536});
 const receipt=canonicalReceipt(receiptBytes);
 check(receipt.artifactId===packMeta.id&&hashCanonical(receipt)===m.staging.run.receiptSha256,'RECEIPT_PACK_BINDING');
 const packBytes=extractSingleArtifactZip(await downloadZip(packMeta.id),{...packMeta,name:PACK_FILE});
 const account=m.target.accountId,worker='pino-core-staging';
 const deployRequest={method:'GET',path:'/accounts/'+account+'/workers/scripts/'+worker+'/deployments',query:{per_page:2}};
 const versionRequest={method:'GET',path:'/accounts/'+account+'/workers/workers/'+worker+'/versions/'+m.staging.versionId,query:{include:'modules'}};
 const before=await readCloudflare(deployRequest);
 const version=await readCloudflare(versionRequest);
 const after=await readCloudflare(deployRequest);
 const decoded=decodeExactVersionModuleReadback({request:versionRequest,versionResponse:version,deploymentsBefore:before,deploymentsAfter:after,manifest:m,mode:'STAGING'});
 check(decoded.status==='CF_EXACT_VERSION_MODULES_MATCH_REVIEW_ONLY','STAGING_PROVIDER_READBACK:'+String(decoded.reason??'HOLD'));
 const review=reviewRuntimeArtifact({manifest:m,archiveBytes:packBytes,artifactReceipt:receipt,stagingReadback:decoded.readback,productionConfigBytes,stagingConfigBytes});
 check(review.status==='RUNTIME_BYTES_MATCH_OFFLINE_ONLY','RUNTIME_ARTIFACT_REVIEW:'+String(review.reason??'HOLD'));
 // Re-read exact native identities, not only the caller-provided record.
 check(same(list,artifacts(await get(path),m,cd,instant)),'LATE_ARTIFACT_METADATA_DRIFT');
 check(same(cd,await runEvidence(get,m,m.staging.run,false))&&same(ci,await runEvidence(get,m,m.ci,true)),'LATE_RUN_EVIDENCE_DRIFT');
 await mainAndPR(get,m);
 return {status:'TRUSTED_TRANSPORT_CONTRACT_MATCH_REVIEW_ONLY',candidateSha256:review.candidateSha256,bundleSha256:review.bundleSha256,archiveSha256:review.archiveSha256,packArtifactId:packMeta.id,receiptArtifactId:receiptMeta.id,packZipSha256:packMeta.zipSha256,receiptZipSha256:receiptMeta.zipSha256,...noAuthority,transportAuthenticated:false};
}
export async function reviewTrustedArtifactTransport(input){
 try{return await trustedReview(input)}catch(e){return {status:'HOLD',reason:e.message,...noAuthority,transportAuthenticated:false};}
}
// No uploader credentials or network call. Prepare exact module parts only.
// Metadata and actual multipart serialization need separate reviewed binding,
// secret inheritance, provider/lock and execution authority. Incomplete by design.
export function prepareNoRebuildModuleParts({manifest:m,packBytes,target}={}){
 try{
  const v=validateCandidate(m),p=parseRuntimePack(packBytes);
  check(['STAGING','NON_SERVING_PRODUCTION'].includes(target),'MODULE_TARGET');
  check(p.sourceSha===m.source.sha&&p.lockfileSha256===m.artifact.lockfileSha256&&same(p.toolchain,m.artifact.toolchain)&&p.bundleSha256===m.artifact.bundleSha256&&same(p.index.modules.map(x=>({name:x.name,sha256:x.sha256})),m.artifact.modules),'UPLOAD_MODULE_SET_DRIFT');
  check(!p.modules.some(x=>['metadata','_headers','_redirects'].includes(x.name.toLowerCase())),'RESERVED_UPLOAD_MODULE');
  const worker=target==='STAGING'?'pino-core-staging':m.target.worker;
  return {status:'MODULE_PARTS_ONLY_NOT_SENDABLE',candidateSha256:v.candidateSha256,bundleSha256:p.bundleSha256,mainModule:p.mainModule,method:'POST',path:'/accounts/'+m.target.accountId+'/workers/scripts/'+worker+'/versions',query:{bindings_inherit:'strict'},parts:p.modules.map(x=>({name:x.name,contentType:x.contentType,bytes:Buffer.from(x.bytes)})),metadataQualified:false,sendable:false,...noAuthority};
 }catch(e){return {status:'HOLD',reason:e.message,metadataQualified:false,sendable:false,...noAuthority};}
}
