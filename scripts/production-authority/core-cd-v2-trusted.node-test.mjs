import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {deflateRawSync} from 'node:zlib';
import {crc32,extractSingleArtifactZip} from './core-cd-v2-zip.mjs';
import {reviewTrustedArtifactTransport,prepareNoRebuildModuleParts} from './core-cd-v2-trusted-artifact.mjs';
import {initialWriterState,reviewWriterStateTransition} from './core-cd-v2-writer-state.mjs';
import {BASELINE} from './core-cd-v2-baseline.mjs';
import {buildRuntimePack} from './core-cd-v2-artifact.mjs';
import {hashBytes,hashCanonical,canonicalJson,noAuthority} from './core-cd-v2-canonical.mjs';
const S=(s='a')=>s.repeat(40), H=(s='a')=>s.repeat(64);
const U=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const read=p=>readFileSync(new URL('../../'+p,import.meta.url));
const clone=structuredClone;
const closed=r=>Object.entries(noAuthority).forEach(([k,v])=>assert.equal(r[k],v,k));
const hold=r=>{assert.equal(r.status,'HOLD');closed(r)};
const NOW='2026-12-11T08:30:00.000Z',END='2026-12-11T09:00:00.000Z';
function zip(name,bytes,{method=8,descriptor=false}={}){
 const n=Buffer.from(name), data=method===8?deflateRawSync(bytes):bytes, crc=crc32(bytes),flag=descriptor?8:0;
 const local=Buffer.alloc(30+n.length);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(flag,6);local.writeUInt16LE(method,8);if(!descriptor){local.writeUInt32LE(crc,14);local.writeUInt32LE(data.length,18);local.writeUInt32LE(bytes.length,22);}local.writeUInt16LE(n.length,26);n.copy(local,30);
 const dd=Buffer.alloc(descriptor?16:0);if(descriptor){dd.writeUInt32LE(0x08074b50);dd.writeUInt32LE(crc,4);dd.writeUInt32LE(data.length,8);dd.writeUInt32LE(bytes.length,12);}
 const c=Buffer.alloc(46+n.length);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(0x0314,4);c.writeUInt16LE(20,6);c.writeUInt16LE(flag,8);c.writeUInt16LE(method,10);c.writeUInt32LE(crc,16);c.writeUInt32LE(data.length,20);c.writeUInt32LE(bytes.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(0x81a40000,38);n.copy(c,46);
 const e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(1,8);e.writeUInt16LE(1,10);e.writeUInt32LE(c.length,12);e.writeUInt32LE(local.length+data.length+dd.length,16);
 return Buffer.concat([local,data,dd,c,e]);
}
const opts=(z,name='runtime-pack.json')=>({name,zipSha256:hashBytes(z),sizeInBytes:z.length});
test('strict ZIP accepts stored, deflate, and descriptor regular single entry',()=>{
 const b=Buffer.from('immutable runtime bytes');for(const mode of [{method:0},{method:8},{method:8,descriptor:true}]){const z=zip('runtime-pack.json',b,mode);assert.deepEqual(extractSingleArtifactZip(z,opts(z)),b);}
 assert.equal(crc32(Buffer.from('123456789')),0xcbf43926);
});
for(const [name,mut] of [
 ['multiple entries',z=>z.writeUInt16LE(2,z.length-12)],
 ['wrong local name',z=>z[30]^=1],
 ['encrypted entry',z=>z.writeUInt16LE(1,6)],
 ['central symlink',z=>{const c=z.readUInt32LE(z.length-6);z.writeUInt32LE(0xa1ff0000,c+38);}],
 ['CRC drift',z=>z.writeUInt32LE(123,14)],
 ['compressed data corruption',z=>z[49]^=255],
 ['trailing bytes',z=>Buffer.concat([z,Buffer.from('x')])],
 ['central offset overflow',z=>z.writeUInt32LE(0xffffffff,z.length-6)],
])test('ZIP rejects '+name,()=>{const z=zip('runtime-pack.json',Buffer.from('immutable runtime bytes'));const a=mut(z),b=Buffer.isBuffer(a)?a:z;assert.throws(()=>extractSingleArtifactZip(b,opts(b)))});
test('ZIP rejects unexpected file, wrong digest, size, and expanded limit',()=>{
 const z=zip('runtime-pack.json',Buffer.from('immutable runtime bytes'));
 assert.throws(()=>extractSingleArtifactZip(z,opts(z,'wrong.json')));
 assert.throws(()=>extractSingleArtifactZip(z,{...opts(z),zipSha256:H()}));
 assert.throws(()=>extractSingleArtifactZip(z,{...opts(z),sizeInBytes:z.length+1}));
 assert.throws(()=>extractSingleArtifactZip(z,{...opts(z),maxEntryBytes:5}));
});
const repo={id:1332939115,full_name:'vmtct/pino-core'};
const names=['Fast feedback (lint, typecheck, reviewer boundary)','Core governance, migrations and typecheck','Core Vitest shard 1/4','Core Vitest shard 2/4','Core Vitest shard 3/4','Core Vitest shard 4/4','validate'];
const modules=()=>[{name:'index.js',contentType:'application/javascript+module',bytes:Buffer.from('export default {};')},{name:'a.wasm',contentType:'application/wasm',bytes:Buffer.from([0,97,115,109,1,0,0,0])}];
function fixture(){
 const stagingConfigBytes=read('wrangler.jsonc'),productionConfigBytes=read('ops/core-cd-v2/wrangler-candidate.json');
 const bundle=buildRuntimePack({sourceSha:S(),lockfileSha256:H('d'),toolchain:{node:'24.19.0',wrangler:'4.124.0'},mainModule:'index.js',modules:modules()});
 const receipt={kind:'PINO_CORE_STAGING_RUNTIME_ARTIFACT_V1',sourceSha:S(),workflowId:3,runId:13,attempt:1,artifactId:400,archiveSha256:bundle.archiveSha256,bundleSha256:bundle.bundleSha256,versionId:U(3),deploymentId:U(4),stagingConfigSha256:hashBytes(stagingConfigBytes)};
 const ciRun={id:11,workflow_id:1,path:'.github/workflows/ci.yml',head_sha:S(),head_branch:'main',repository:repo,head_repository:repo,run_attempt:1,status:'completed',conclusion:'success',event:'push',run_started_at:'2026-12-11T07:40:00Z',updated_at:'2026-12-11T07:45:00Z'};
 const cdRun={...ciRun,id:13,workflow_id:3,path:'.github/workflows/candidate-staging-deploy.yml',event:'workflow_run',run_started_at:'2026-12-11T07:45:01Z',updated_at:'2026-12-11T07:55:00Z'};
 const jobs=(r,ns,start)=>ns.map((name,i)=>({id:start+i,name,run_id:r.id,run_attempt:1,head_sha:S(),status:'completed',conclusion:'success'}));
 const cJobs=jobs(ciRun,names,100),dJobs=jobs(cdRun,['release'],200);
 const ciObservation={kind:'CORE_CI_NATIVE_RUN_V1',repositoryId:repo.id,sourceSha:S(),workflowId:1,runId:11,attempt:1,event:'push',jobs:cJobs.map(j=>({id:j.id,name:j.name})),runStartedAt:ciRun.run_started_at,updatedAt:ciRun.updated_at};
 const run=(r,js,h)=>({workflow:r.path,workflowId:r.workflow_id,runId:r.id,attempt:1,sourceSha:S(),jobIds:js.map(j=>j.id),receiptSha256:h});
 const manifest={kind:'PINO_CORE_CD_V2_CANDIDATE_V1',schemaVersion:1,source:{repository:repo.full_name,ref:'refs/heads/main',sha:S(),mergePr:10,mergeCommit:S(),controlSha:S('b')},ci:run(ciRun,cJobs,hashCanonical(ciObservation)),staging:{run:run(cdRun,dJobs,hashCanonical(receipt)),versionId:U(3),deploymentId:U(4),qualifiedBundleSha256:bundle.bundleSha256,configSha256:receipt.stagingConfigSha256,acceptanceSha256:H('d'),securitySha256:H('e')},artifact:{bundleSha256:bundle.bundleSha256,modules:bundle.index.modules.map(x=>({name:x.name,sha256:x.sha256})),lockfileSha256:H('d'),toolchain:{node:'24.19.0',wrangler:'4.124.0'},productionConfigSha256:hashBytes(productionConfigBytes)},target:{accountId:BASELINE.accountId,worker:BASELINE.worker,environment:BASELINE.environment,predecessorVersionId:U(1),predecessorDeploymentId:U(2),bindingContractSha256:hashCanonical(BASELINE)},migrations:{before:[{name:'0001_first.sql',sha256:H()}],delta:[],beforeHead:'0001_first.sql',classification:'NONE',qualificationSha256:null},features:{included:['FEATURE-1'],activeHolds:['FEATURE-2'],accepted:[{id:'FEATURE-1',sourceSha:S(),evidenceSha256:H('b')}],securityEvidenceSha256:H('e')},dependencies:[{id:'team',repository:'vmtct/pino-team-os',versionId:U(5),deploymentId:U(6),contractSha256:H('d')}],risk:{tier:'R1',safetyClass:'B',signals:['BOUNDED_RUNTIME_MUTATION'],structuralChange:false,qualificationSha256:H('f')},allowedActions:['UPLOAD_NON_SERVING','PROMOTE_EXACT','VERIFY_POSTFLIGHT'],issuedAt:'2026-12-11T08:00:00.000Z',expiresAt:END};
 const zips={400:zip('runtime-pack.json',bundle.bytes),401:zip('runtime-receipt.json',Buffer.from(canonicalJson(receipt)))};
 const artifacts=[['core-cd-v2-runtime-pack',400],['core-cd-v2-runtime-receipt',401]].map(([name,id])=>({name,id,size_in_bytes:zips[id].length,digest:'sha256:'+hashBytes(zips[id]),expired:false,created_at:'2026-12-11T07:54:00Z',expires_at:'2026-12-12T07:54:00Z',workflow_run:{id:13,repository_id:repo.id,head_repository_id:repo.id,head_branch:'main',head_sha:S()}}));
 const data={'git/ref/heads/main':{ref:'refs/heads/main',object:{sha:S()}},'pulls/10':{number:10,merged:true,merge_commit_sha:S(),base:{ref:'main',repo}},'actions/workflows/ci.yml':{id:1,path:ciRun.path,state:'active'},'actions/workflows/candidate-staging-deploy.yml':{id:3,path:cdRun.path,state:'active'},'actions/runs/11':ciRun,'actions/runs/13':cdRun,'actions/runs/11/attempts/1/jobs?per_page=100':{total_count:cJobs.length,jobs:cJobs},'actions/runs/13/attempts/1/jobs?per_page=100':{total_count:dJobs.length,jobs:dJobs},'actions/runs/13/artifacts?per_page=100':{total_count:2,artifacts}};
 const ok=result=>({success:true,errors:[],result});
 const deployment=ok({deployments:[{id:U(4),versions:[{version_id:U(3),percentage:100}]}]});
 const version=ok({id:U(3),main_module:'index.js',modules:modules().map(m=>({name:m.name,content_type:m.contentType,content_base64:m.bytes.toString('base64')}))});
 const calls=[];
 const x={manifest,now:NOW,productionConfigBytes,stagingConfigBytes,packBytes:bundle.bytes,data,zips,version,deployment,calls};
 x.readGithub=async path=>{calls.push(path);const key=path.replace('/repos/vmtct/pino-core/','');if(!Object.hasOwn(data,key))throw Error('unexpected GET '+path);return clone(data[key])};
 x.downloadZip=async id=>{calls.push('zip:'+id);if(!Object.hasOwn(zips,id))throw Error('unexpected artifact');return Buffer.from(zips[id])};
 x.readCloudflare=async req=>{calls.push(req.path);assert.equal(req.method,'GET');return clone(req.path.endsWith('/deployments')?deployment:version)};
 return x;
}
test('trusted transport contract reads native CI/CD and two exact ZIP artifacts, no release authority',async()=>{
 const x=fixture(),r=await reviewTrustedArtifactTransport(x);
 assert.equal(r.status,'TRUSTED_TRANSPORT_CONTRACT_MATCH_REVIEW_ONLY',r.reason);closed(r);assert.equal(r.transportAuthenticated,false);
 assert.equal(r.packArtifactId,400);assert.equal(r.receiptArtifactId,401);assert.equal(x.calls.filter(s=>s==='zip:400').length,1);
 assert.equal(x.calls.filter(s=>s.endsWith('/git/ref/heads/main')).length,2);
});
for(const [name,mut] of [
 ['wrong current main',x=>x.data['git/ref/heads/main'].object.sha=S('f')],
 ['wrong merged PR',x=>x.data['pulls/10'].merged=false],
 ['wrong workflow',x=>x.data['actions/workflows/ci.yml'].id=99],
 ['rerun attempt',x=>x.data['actions/runs/13'].run_attempt=2],
 ['wrong head repo',x=>x.data['actions/runs/13'].head_repository={id:99,full_name:'vmtct/pino-core'}],
 ['CI failure',x=>x.data['actions/runs/11'].conclusion='failure'],
 ['CD manual event',x=>x.data['actions/runs/13'].event='workflow_dispatch'],
 ['missing canonical CI job',x=>{x.data['actions/runs/11/attempts/1/jobs?per_page=100'].jobs.pop();}],
 ['failed CD job',x=>x.data['actions/runs/13/attempts/1/jobs?per_page=100'].jobs[0].conclusion='failure'],
 ['CI native digest forged',x=>x.manifest.ci.receiptSha256=H('e')],
 ['CD too early',x=>x.data['actions/runs/13'].run_started_at='2026-12-11T07:44:00Z'],
 ['incomplete artifact list',x=>x.data['actions/runs/13/artifacts?per_page=100'].total_count=3],
 ['duplicate artifact ID',x=>x.data['actions/runs/13/artifacts?per_page=100'].artifacts[1].id=400],
 ['artifact expired',x=>x.data['actions/runs/13/artifacts?per_page=100'].artifacts[0].expired=true],
 ['artifact no native digest',x=>delete x.data['actions/runs/13/artifacts?per_page=100'].artifacts[0].digest],
 ['artifact old attempt time',x=>x.data['actions/runs/13/artifacts?per_page=100'].artifacts[0].created_at='2026-12-11T07:44:00Z'],
 ['artifact wrong repo',x=>x.data['actions/runs/13/artifacts?per_page=100'].artifacts[0].workflow_run.repository_id=1],
 ['pack transport tampered',x=>x.zips[400][40]^=1],
 ['receipt transport tampered',x=>x.zips[401][40]^=1],
 ['receipt digest drift',x=>x.manifest.staging.run.receiptSha256=H('e')],
 ['provider bytes drift',x=>x.version.result.modules[0].content_base64=Buffer.from('changed').toString('base64')],
 ['staging traffic drift',x=>x.deployment.result.deployments[0].versions[0].percentage=50],
 ['expired candidate',x=>x.now=END],
])test('trusted transport HOLD: '+name,async()=>{const x=fixture();mut(x);hold(await reviewTrustedArtifactTransport(x))});
test('late native artifact metadata drift stops',async()=>{
 const x=fixture(),read=x.readGithub;let n=0;x.readGithub=async path=>{const r=await read(path);if(path.endsWith('/artifacts?per_page=100')&&++n===2)r.artifacts[0].digest='sha256:'+H('f');return r;};hold(await reviewTrustedArtifactTransport(x));
});
test('no-rebuild module parts exactly preserved, never sendable',()=>{
 const x=fixture();for(const target of ['NON_SERVING_PRODUCTION']){const r=prepareNoRebuildModuleParts({manifest:x.manifest,packBytes:x.packBytes,target});assert.equal(r.status,'MODULE_PARTS_ONLY_NOT_SENDABLE');closed(r);assert.equal(r.sendable,false);assert.equal(r.metadataQualified,false);assert.deepEqual(r.parts.map(x=>[x.name,hashBytes(x.bytes)]),x.manifest.artifact.modules.map(x=>[x.name,x.sha256]));assert.ok(r.path.endsWith(target==='STAGING'?'/pino-core-staging/versions':'/pino-core/versions'));}
 hold(prepareNoRebuildModuleParts({manifest:x.manifest,packBytes:x.packBytes,target:'STAGING'}));
hold(prepareNoRebuildModuleParts({manifest:x.manifest,packBytes:Buffer.concat([x.packBytes,Buffer.from(' ')]),target:'NON_SERVING_PRODUCTION'}));
 hold(prepareNoRebuildModuleParts({manifest:x.manifest,packBytes:x.packBytes,target:'SERVING_PRODUCTION'}));
});
const owner={operationId:U(12),sourceSha:S(),candidateSha256:H(),authoritySha256:H('b'),closureProofSha256:H('c'),predecessorVersionId:U(1),predecessorDeploymentId:U(2),actions:['UPLOAD_NON_SERVING','PROMOTE_EXACT','VERIFY_POSTFLIGHT'],expiresAt:END};
const acquire=(s,o=owner)=>({kind:'ACQUIRE',expectedRevision:s.revision,now:NOW,owner:o,independentIdleProofSha256:H()});
const ev=(s,kind,rest)=>({kind,expectedRevision:s.revision,now:NOW,operationId:owner.operationId,authoritySha256:owner.authoritySha256,...rest});
const arm=(s,action='UPLOAD_NON_SERVING')=>ev(s,'ARM',{action,requestSha256:H('d'),armJournalSha256:H('e'),freshPredecessorProofSha256:H('f')});
const rec=(s,result='APPLIED')=>ev(s,'RECONCILE',{requestSha256:H('d'),result,effectProofSha256:H('c')});
const release=(s,terminal='ABORTED')=>ev(s,'RELEASE',{terminal,terminalProofSha256:H(),cleanupProofSha256:H('c')});
const step=(s,e)=>{const r=reviewWriterStateTransition(s,e);assert.equal(r.status,'WRITER_STATE_TRANSITION_MODEL_ONLY',r.reason);closed(r);assert.equal(r.globalLockAcquired,false);assert.equal(r.persisted,false);return r.next};
test('writer model serializes exact ordered actions, retires operation and rejects replay',()=>{
 let s=initialWriterState();s=step(s,acquire(s));
 hold(reviewWriterStateTransition(s,acquire(s,{...owner,operationId:U(13)})));
 for(const action of owner.actions){s=step(s,arm(s,action));s=step(s,rec(s));}
 s=step(s,release(s,'COMPLETE'));assert.equal(s.phase,'IDLE');assert.deepEqual(s.retired,[owner.operationId]);hold(reviewWriterStateTransition(s,acquire(s)));
});
test('unknown effect never unlocks on expiry and cannot retry; reconcile then explicit abort',()=>{
 let s=initialWriterState();s=step(s,acquire(s));s=step(s,arm(s));s=step(s,{...rec(s,'UNKNOWN'),now:END});assert.equal(s.phase,'RECONCILING');
 hold(reviewWriterStateTransition(s,{...release(s),now:END}));
 hold(reviewWriterStateTransition(s,{...arm(s),now:END}));
 hold(reviewWriterStateTransition(s,{...acquire(s,{...owner,operationId:U(13)}),now:END}));
 s=step(s,{...rec(s,'NOT_APPLIED'),now:END});hold(reviewWriterStateTransition(s,arm(s)));s=step(s,{...release(s),now:END});assert.equal(s.phase,'IDLE');
});
test('writer model rejects CAS mismatch, wrong owner, expired arm and out-of-order actions',()=>{
 let s=initialWriterState();hold(reviewWriterStateTransition(s,{...acquire(s),expectedRevision:1}));s=step(s,acquire(s));
 for(const e of [{...arm(s),operationId:U(13)},{...arm(s),authoritySha256:H('f')},{...arm(s),now:END},arm(s,'PROMOTE_EXACT'),{...arm(s),armJournalSha256:''},release(s,'COMPLETE')])hold(reviewWriterStateTransition(s,e));
});

import {createNativeReadTransport} from './core-cd-v2-native-read.mjs';
import {prepareStagingRuntimeReceipt} from './core-cd-v2-producer.mjs';
test('producer canonical receipt -> native GET transport -> trusted consumer exact artifact chain',async()=>{
 const x=fixture(),m=x.manifest,serving={versionId:m.staging.versionId,deploymentId:m.staging.deploymentId,trafficPercent:100};
 const producer=prepareStagingRuntimeReceipt({packBytes:x.packBytes,artifactId:400,workflowId:m.staging.run.workflowId,runId:m.staging.run.runId,attempt:1,stagingConfigBytes:x.stagingConfigBytes,readback:{worker:'pino-core-staging',...serving,mainModule:'index.js',modules:modules(),before:serving,after:serving,complete:true}});
 assert.equal(producer.status,'STAGING_RUNTIME_RECEIPT_PREPARED_ONLY',producer.reason);
 assert.equal(producer.receiptSha256,m.staging.run.receiptSha256);
 assert.deepEqual(extractSingleArtifactZip(x.zips[401],opts(x.zips[401],'runtime-receipt.json')),producer.bytes);
 const calls=[];
 const fetchImpl=async(url,init)=>{
  const u=new URL(url);calls.push({origin:u.origin,path:u.pathname,method:init.method,authorized:!!init.headers.Authorization});
  if(u.origin==='https://api.github.com'){
   const zipMatch=/^\/repos\/vmtct\/pino-core\/actions\/artifacts\/(\d+)\/zip$/.exec(u.pathname);
   if(zipMatch)return new Response(null,{status:302,headers:{location:'https://synthetic.blob.core.windows.net/'+zipMatch[1]+'?synthetic=1'}});
   const key=(u.pathname+u.search).replace('/repos/vmtct/pino-core/','');assert.ok(Object.hasOwn(x.data,key),key);
   return new Response(JSON.stringify(x.data[key]),{status:200,headers:{'content-type':'application/json'}});
  }
  if(u.origin==='https://synthetic.blob.core.windows.net'){assert.equal(init.headers.Authorization,undefined);return new Response(x.zips[Number(u.pathname.slice(1))],{status:200});}
  assert.equal(u.origin,'https://api.cloudflare.com');return new Response(JSON.stringify(u.pathname.endsWith('/deployments')?x.deployment:x.version),{status:200,headers:{'content-type':'application/json'}});
 };
 const n=createNativeReadTransport({githubReadToken:'synthetic-github-reader',cloudflareReadToken:'synthetic-cloudflare-reader',fetchImpl});
 const r=await reviewTrustedArtifactTransport({...x,...n});
 assert.equal(r.status,'TRUSTED_TRANSPORT_CONTRACT_MATCH_REVIEW_ONLY',r.reason);closed(r);assert.equal(r.transportAuthenticated,false);
 assert.equal(r.packArtifactId,400);assert.equal(r.receiptArtifactId,401);
 assert.ok(calls.every(c=>c.method==='GET'));assert.equal(calls.filter(c=>c.origin==='https://synthetic.blob.core.windows.net'&&!c.authorized).length,2);
});

import {reviewPreStagingBuildIntent,prepareStagingUploadIntent,prepareExactVersionUpload,reviewStagingFinalLink} from './core-cd-v2-upload-intent.mjs';
function effectiveFixture(configBytes,environment,target,now=NOW){
 const c=JSON.parse(configBytes),e=c.env[environment],stage=environment==='staging';
 const rows=[{name:'DB',type:'d1',database_id:e.d1_databases[0].database_id},...e.r2_buckets.map(x=>({name:x.binding,type:'r2_bucket',bucket_name:x.bucket_name})),{name:'CF_VERSION_METADATA',type:'version_metadata'},...Object.entries(e.vars).map(([name,text])=>({name,type:'plain_text',text})),...e.secrets.required.map(name=>({name,type:'secret_text'}))];
 if(stage){
  rows.push({...e.ratelimits[0],type:'ratelimit'},...['AFTERSCHOOL_PIN_BFF_SERVICE_KEY','PINER_AUTH_CORE_SERVICE_KEY','PINER_ZBS_AUTH_TEST_PHONE','PRIVATE_PORTFOLIO_READER_SERVICE_KEY','STAFF_CENTER_REGISTRATION_SIGNING_KEY'].map(name=>({name,type:'secret_text'})));
 }else rows.push({name:'ZALO_APP_ID',type:'plain_text'});
 return {accountId:BASELINE.accountId,worker:target.worker,serving:{versionId:target.predecessorVersionId,deploymentId:target.predecessorDeploymentId,trafficPercent:100},observedAt:now,complete:true,versionBindings:clone(rows),settingsBindings:clone(rows).reverse(),compatibilityDate:c.compatibility_date,compatibilityFlags:c.compatibility_flags,usageModel:'standard',workersDev:false,previewUrls:false,cronSchedules:e.triggers?.crons??[],scriptSettingsSha256:H('7')};
}
function stagingIntentFixture(){
 const x=fixture(),m=x.manifest,lockfileBytes=Buffer.from('synthetic pinned lockfile'),pack=buildRuntimePack({sourceSha:m.source.sha,lockfileSha256:hashBytes(lockfileBytes),toolchain:m.artifact.toolchain,mainModule:'index.js',modules:modules()});
 m.artifact.lockfileSha256=hashBytes(lockfileBytes);
 const build={kind:'PINO_PRE_STAGING_BUILD_INTENT_V1',source:clone(m.source),ci:clone(m.ci),cd:{workflow:m.staging.run.workflow,workflowId:m.staging.run.workflowId,runId:m.staging.run.runId,attempt:1,sourceSha:m.source.sha,event:'workflow_run',triggeringCiRunId:m.ci.runId},target:{accountId:BASELINE.accountId,worker:'pino-core-staging',environment:'staging',predecessorVersionId:U(30),predecessorDeploymentId:U(31)},inputs:{configSha256:hashBytes(x.stagingConfigBytes),lockfileSha256:hashBytes(lockfileBytes),toolchain:clone(m.artifact.toolchain)},guards:{migrationAdmissionSha256:H('5'),guardAdmissionSha256:H('6')},issuedAt:m.issuedAt,expiresAt:m.expiresAt};
 const observation=effectiveFixture(x.stagingConfigBytes,'staging',build.target);
 const buildObservation={currentMainSha:build.source.sha,currentControlSha:build.source.controlSha,mergedPr:build.source.mergePr,ci:{identity:clone(build.ci),status:'completed',conclusion:'success'},cd:{identity:clone(build.cd),status:'in_progress'},serving:clone(observation.serving),...build.guards,observedAt:NOW};
 const receipt={kind:'PINO_CORE_STAGING_RUNTIME_ARTIFACT_V1',sourceSha:m.source.sha,workflowId:m.staging.run.workflowId,runId:m.staging.run.runId,attempt:1,artifactId:400,archiveSha256:pack.archiveSha256,bundleSha256:pack.bundleSha256,versionId:m.staging.versionId,deploymentId:m.staging.deploymentId,stagingConfigSha256:build.inputs.configSha256};
 m.staging.run.receiptSha256=hashCanonical(receipt);
 const input={environment:'staging',build,buildObservation,packBytes:pack.bytes,lockfileBytes,configBytes:x.stagingConfigBytes,observation,now:NOW};
 return {input,manifest:m,receipt,productionConfigBytes:x.productionConfigBytes,pack};
}
function makeStageIntent(x){
 const r=prepareStagingUploadIntent(x.input);assert.equal(r.status,'STAGING_UPLOAD_INTENT_REVIEW_ONLY',r.reason);closed(r);assert.equal(r.sendable,false);x.input.uploadIntent=r.intent;return r;
}
test('pre-Staging build requires no completed Staging run, version or receipt',()=>{
 const {input}=stagingIntentFixture(),r=reviewPreStagingBuildIntent({intent:input.build,observation:input.buildObservation,now:NOW});
 assert.equal(r.status,'PRE_STAGING_BUILD_INTENT_REVIEW_ONLY',r.reason);closed(r);assert.equal(r.buildIntentSha256,hashCanonical(input.build));
});
test('two-phase Staging request preserves exact bytes and typed bindings without authority',()=>{
 const x=stagingIntentFixture(),u=makeStageIntent(x),r=prepareExactVersionUpload(x.input);
 assert.equal(r.status,'EXACT_VERSION_UPLOAD_REVIEW_ONLY',r.reason);closed(r);assert.equal(r.sendable,false);assert.equal(r.transportAuthenticated,false);assert.equal(r.providerMetadataQualified,false);
 assert.deepEqual(r.request,{method:'POST',path:'/accounts/'+BASELINE.accountId+'/workers/workers/pino-core-staging/versions',query:{deploy:false},bodySha256:hashBytes(r.bodyBytes)});
 assert.equal(r.requestSha256,hashCanonical(r.request));assert.equal(r.admissionSha256,u.intentSha256);
 const b=JSON.parse(r.bodyBytes),vars=JSON.parse(x.input.configBytes).env.staging.vars,mode=vars.CLASS_OPENING_CHECKLIST_MODE;
 assert.equal(b.bindings.length,Object.hasOwn(vars,'CLASS_OPENING_CHECKLIST_MODE')?43:42);assert.equal(b.bindings.filter(x=>x.type==='inherit').length,16);
 assert.deepEqual(b.bindings.find(y=>y.name==='CLASS_OPENING_CHECKLIST_MODE'),mode===undefined?undefined:{name:'CLASS_OPENING_CHECKLIST_MODE',type:'plain_text',text:mode});
 assert.ok(b.bindings.filter(x=>x.type==='inherit').every(y=>y.version_id===x.input.build.target.predecessorVersionId&&Object.keys(y).length===3));
 assert.deepEqual(b.modules.map(y=>[y.name,y.content_type,hashBytes(Buffer.from(y.content_base64,'base64'))]),x.pack.index.modules.map(y=>[y.name,y.contentType,y.sha256]));
 assert.equal(b.main_module,'index.js');assert.equal(b.bindings.find(y=>y.name==='DB').database_id,'a1eb92f1-66b8-4f03-a01b-73dfec1480f4');assert.equal(b.bindings.find(y=>y.name==='WEBSITE_SYNTHETIC_RATE_LIMIT').simple.limit,10);
 const link=reviewStagingFinalLink({build:x.input.build,uploadIntent:u.intent,manifest:x.manifest,receipt:x.receipt,packBytes:x.input.packBytes});assert.equal(link.status,'STAGING_FINAL_LINK_REVIEW_ONLY',link.reason);closed(link);
});
function checklistModeFixture(mode,mutate=()=>{}){
 const x=stagingIntentFixture(),c=JSON.parse(x.input.configBytes),vars=c.env.staging.vars;
 if(mode===undefined)delete vars.CLASS_OPENING_CHECKLIST_MODE;else vars.CLASS_OPENING_CHECKLIST_MODE=mode;
 mutate(c);
 x.input.configBytes=Buffer.from(JSON.stringify(c));
 x.input.build.inputs.configSha256=hashBytes(x.input.configBytes);
 x.input.observation=effectiveFixture(x.input.configBytes,'staging',x.input.build.target);
 return x;
}
for(const mode of [undefined,'BRIDGE','CHECKLIST_V1','HOLD'])test('exact Staging Checklist mode metadata: '+String(mode),()=>{
 const x=checklistModeFixture(mode);
 makeStageIntent(x);
 const r=prepareExactVersionUpload(x.input);
 assert.equal(r.status,'EXACT_VERSION_UPLOAD_REVIEW_ONLY',r.reason);closed(r);assert.equal(r.sendable,false);
 const bindings=JSON.parse(r.bodyBytes).bindings;
 assert.equal(bindings.length,mode===undefined?42:43);
 assert.deepEqual(bindings.filter(b=>b.name==='LESSON_CONTENT'),[{name:'LESSON_CONTENT',type:'r2_bucket',bucket_name:'pino-lesson-content-staging'}]);
 assert.deepEqual(bindings.find(b=>b.name==='CLASS_OPENING_CHECKLIST_MODE'),mode===undefined?undefined:{name:'CLASS_OPENING_CHECKLIST_MODE',type:'plain_text',text:mode});
});
test('Staging Checklist review rejects unknown mode, unknown var and non-Staging mode',()=>{
 for(const x of [
  checklistModeFixture('CHECKLIST_V1',c=>c.vars.LESSON_M2_ROOT='other'),
  checklistModeFixture('CHECKLIST_V1',c=>c.env.staging.vars.LESSON_M2_ROOT='other'),
  checklistModeFixture('unexpected'),
  checklistModeFixture('CHECKLIST_V1',c=>c.env.staging.vars.UNREVIEWED_FEATURE='enabled'),
  checklistModeFixture('CHECKLIST_V1',c=>c.vars.CLASS_OPENING_CHECKLIST_MODE='CHECKLIST_V1'),
  checklistModeFixture('CHECKLIST_V1',c=>c.env.production.vars.CLASS_OPENING_CHECKLIST_MODE='CHECKLIST_V1')
 ])hold(prepareStagingUploadIntent(x.input));
});
test('Staging Checklist review still rejects a missing, stale or mismatched predecessor mode',()=>{
 for(const mutate of [
  o=>{o.versionBindings=o.versionBindings.filter(b=>b.name!=='CLASS_OPENING_CHECKLIST_MODE')},
  o=>{o.settingsBindings.find(b=>b.name==='CLASS_OPENING_CHECKLIST_MODE').text='BRIDGE'},
  o=>{o.versionBindings.find(b=>b.name==='CLASS_OPENING_CHECKLIST_MODE').type='secret_text'}
 ]){
  const x=checklistModeFixture('CHECKLIST_V1');mutate(x.input.observation);
  hold(prepareStagingUploadIntent(x.input));
 }
 const x=checklistModeFixture(undefined);x.input.observation.versionBindings.push({name:'CLASS_OPENING_CHECKLIST_MODE',type:'plain_text',text:'CHECKLIST_V1'});
 hold(prepareStagingUploadIntent(x.input));
});

test('production request has 19 bindings and exact predecessor inheritance, no Staging transfer',()=>{
 const x=stagingIntentFixture(),m=x.manifest,r=prepareExactVersionUpload({environment:'production',manifest:m,packBytes:x.input.packBytes,configBytes:x.productionConfigBytes,observation:effectiveFixture(x.productionConfigBytes,'production',m.target),now:NOW});
 assert.equal(r.status,'EXACT_VERSION_UPLOAD_REVIEW_ONLY',r.reason);closed(r);assert.equal(r.sendable,false);assert.equal(r.request.query.deploy,false);assert.ok(r.request.path.endsWith('/workers/pino-core/versions'));
 const b=JSON.parse(r.bodyBytes);assert.equal(b.bindings.length,19);assert.equal(b.bindings.filter(x=>x.type==='inherit').length,8);assert.ok(b.bindings.filter(x=>x.type==='inherit').every(x=>x.version_id===m.target.predecessorVersionId));assert.equal(b.bindings.find(x=>x.name==='ZALO_APP_ID').type,'inherit');assert.equal(b.bindings.find(x=>x.name==='DB').database_id,BASELINE.d1.id);assert.ok(!b.bindings.some(x=>x.name==='AFTERSCHOOL_PIN_BFF_SERVICE_KEY'||x.name==='CLASS_OPENING_CHECKLIST_MODE'));
});
for(const [name,mut] of [
 ['wrong main',x=>x.input.buildObservation.currentMainSha=S('f')],
 ['wrong control',x=>x.input.buildObservation.currentControlSha=S('f')],
 ['wrong merged PR',x=>x.input.buildObservation.mergedPr=999],
 ['failed CI',x=>x.input.buildObservation.ci.conclusion='failure'],
 ['missing CI job',x=>x.input.build.ci.jobIds.pop()],
 ['wrong CD trigger',x=>x.input.build.cd.triggeringCiRunId=999],
 ['completed CD cannot be pre-Staging',x=>x.input.buildObservation.cd.status='completed'],
 ['CD rerun',x=>x.input.build.cd.attempt=2],
 ['guard digest drift',x=>x.input.buildObservation.guardAdmissionSha256=H('f')],
 ['stale build evidence',x=>x.input.buildObservation.observedAt='2026-12-11T08:20:00.000Z'],
 ['expired intent',x=>x.input.now=END],
 ['wrong environment',x=>x.input.build.target.environment='production'],
 ['wrong lockfile bytes',x=>x.input.lockfileBytes=Buffer.from('different')],
 ['wrong config bytes',x=>x.input.configBytes=Buffer.concat([x.input.configBytes,Buffer.from(' ')])],
 ['noncanonical pack bytes',x=>x.input.packBytes=Buffer.concat([x.input.packBytes,Buffer.from(' ')])],
 ['unobserved binding',x=>x.input.observation.versionBindings.pop()],
 ['extra binding',x=>x.input.observation.settingsBindings.push({name:'UNREVIEWED',type:'secret_text'})],
 ['secret value input forbidden',x=>x.input.observation.versionBindings.find(y=>y.type==='secret_text').text='synthetic-never-serialize'],
 ['wrong D1',x=>x.input.observation.versionBindings.find(y=>y.name==='DB').database_id=BASELINE.d1.id],
 ['predecessor drift',x=>x.input.observation.serving.versionId=U(99)],
 ['preview on',x=>x.input.observation.previewUrls=true],
 ['unexpected cron',x=>x.input.observation.cronSchedules.push('* * * * *')],
 ['wrong compatibility flags',x=>x.input.observation.compatibilityFlags=[]],
 ['incomplete readback',x=>x.input.observation.complete=false],
])test('pre-Staging upload HOLD: '+name,()=>{const x=stagingIntentFixture();mut(x);hold(prepareStagingUploadIntent(x.input))});
for(const [name,mut] of [
 ['intent pack hash drift',x=>x.input.uploadIntent.packSha256=H('f')],
 ['script settings drift',x=>x.input.observation.scriptSettingsSha256=H('f')],
 ['final manifest not a Staging prerequisite',x=>x.input.manifest=x.manifest],
 ['alias target after seal',x=>x.input.build.target.predecessorVersionId=U(99)],
])test('sealed Staging upload HOLD: '+name,()=>{const x=stagingIntentFixture();makeStageIntent(x);mut(x);hold(prepareExactVersionUpload(x.input))});
for(const [name,mut] of [
 ['missing final receipt identity',x=>delete x.receipt.artifactId],
 ['fake final CD run',x=>x.manifest.staging.run.runId=999],
 ['receipt byte hash mismatch',x=>x.receipt.archiveSha256=H('f')],
 ['earlier intent module index drift',x=>x.input.uploadIntent.moduleIndexSha256=H('f')],
 ['final version aliases predecessor',x=>x.manifest.staging.versionId=x.input.build.target.predecessorVersionId],
])test('final link HOLD: '+name,()=>{const x=stagingIntentFixture();makeStageIntent(x);mut(x);hold(reviewStagingFinalLink({build:x.input.build,uploadIntent:x.input.uploadIntent,manifest:x.manifest,receipt:x.receipt,packBytes:x.input.packBytes}))});
test('production rejects a Staging-only binding and wrong config',()=>{
 const x=stagingIntentFixture(),m=x.manifest,o=effectiveFixture(x.productionConfigBytes,'production',m.target),input={environment:'production',manifest:m,packBytes:x.input.packBytes,configBytes:x.productionConfigBytes,observation:o,now:NOW};
 o.versionBindings.push({name:'PINER_AUTH_CORE_SERVICE_KEY',type:'secret_text'});hold(prepareExactVersionUpload(input));input.observation=effectiveFixture(x.productionConfigBytes,'production',m.target);input.configBytes=x.input.configBytes;hold(prepareExactVersionUpload(input));
});

import {prepareExactUploadArm,prepareExactUploadClaim} from './core-cd-v2-submission.mjs';
import {reviewProtectedAdmission,reviewEffectReadback} from './core-cd-v2-protected.mjs';
import {createDisposableWriterJournal} from './core-cd-v2-local-journal.mjs';
function exactSubmissionFixture(){
 const x=stagingIntentFixture(),m=x.manifest,candidateSha256=hashCanonical(m);
 const authority={kind:'PINO_CORE_CD_V2_AUTHORITY_V1',repository:m.source.repository,actor:'vmtct',issueNumber:123,sourceSha:m.source.sha,candidateSha256,issuedAt:'2026-12-11T08:10:00.000Z',expiresAt:END,allowedActions:[...m.allowedActions]};
 const proofDigests=Object.fromEntries(['artifact','baseline','dependencies','featureAcceptance','migrationQualification','security','writerClosure','window','protectedEnvironment'].map(k=>[k,H('8')]));
 const machineRecord={kind:'PINO_CORE_CD_V2_MACHINE_ADMISSION_V1',repository:m.source.repository,workflow:'.github/workflows/core-production-cd.yml',environment:'core-production-cd-v2',runId:99,attempt:1,operationId:U(55),sourceSha:m.source.sha,controlSha:m.source.controlSha,candidateSha256,authoritySha256:hashCanonical(authority),proofSetSha256:hashCanonical(proofDigests),effects:[...m.allowedActions],issuedAt:'2026-12-11T08:20:00.000Z',expiresAt:END,humanReviewDisposition:'N/A_BY_SOLO_FOUNDER'};
 const admissionInput={manifest:m,independentlyReconstructedManifest:clone(m),currentMainSha:m.source.sha,currentControlSha:m.source.controlSha,authority,machineRecord,proofDigests,now:NOW};
 const metadataObservation=effectiveFixture(x.productionConfigBytes,'production',m.target);
 const observation={accountId:m.target.accountId,worker:m.target.worker,databaseId:BASELINE.d1.id,observedAt:NOW,serving:clone(metadataObservation.serving),windowProofSha256:proofDigests.window,writerClosureSha256:proofDigests.writerClosure,bindingContractSha256:m.target.bindingContractSha256,integritySha256:H('9'),securitySha256:proofDigests.security,dependenciesSha256:proofDigests.dependencies,providerRefusal:false};
 const authorityStatus={candidateSha256,authoritySha256:machineRecord.authoritySha256,currentMainSha:m.source.sha,currentControlSha:m.source.controlSha,observedAt:NOW,status:'ACTIVE',providerStop:false,nativeAuthorityReadbackSha256:H('7')};
 return {admissionInput,metadataObservation,observation,authorityStatus,packBytes:x.input.packBytes,configBytes:x.productionConfigBytes,now:NOW};
}
function withSubmission(fn){
 const h=createDisposableWriterJournal();let j,k;try{j=h.open();k=h.open();const f=exactSubmissionFixture(),a=reviewProtectedAdmission(f.admissionInput);
 assert.equal(a.status,'PROTECTED_ADMISSION_SHAPE_REVIEW_ONLY',a.reason);
 const acquired=j.apply({kind:'ACQUIRE',expectedRevision:0,now:NOW,owner:a.owner,independentIdleProofSha256:H()});assert.equal(acquired.status,'LOCAL_ATOMIC_CAS_COMMITTED',acquired.reason);
 const p=prepareExactUploadArm({...f,state:acquired.state});assert.equal(p.status,'EXACT_UPLOAD_ARM_PREPARED_ONLY',p.reason);closed(p);
 const armed=j.apply(p.event);assert.equal(armed.status,'LOCAL_ATOMIC_CAS_COMMITTED',armed.reason);closed(armed);assert.equal(armed.state.armed.nativeRequestSha256,p.nativeRequestSha256);assert.equal(armed.state.armed.claim,null);
 return fn({h,j,k,f,p,state:armed.state});
 }finally{j?.close();k?.close();h.cleanup();}
}
const claimInput=({f,p,state},id=U(56))=>({...f,request:p.request,state,expectedRevision:state.revision,claimId:id});
function exactApplied({f,p,state}){
 const m=f.admissionInput.manifest,proof={action:'UPLOAD_NON_SERVING',requestSha256:p.requestSha256,result:'APPLIED',observedAt:NOW,evidenceSha256:H(),accountId:m.target.accountId,worker:m.target.worker,versionId:U(77),trafficPercent:0,bundleSha256:m.artifact.bundleSha256,configSha256:m.artifact.productionConfigSha256,perimeterSha256:H(),serving:clone(f.observation.serving)};
 return reviewEffectReadback({manifest:m,state,request:p.request,observation:proof,now:NOW});
}
test('exact upload arm cannot claim an APPLIED effect without one-use submission claim',()=>withSubmission(x=>{
 const r=exactApplied(x);assert.equal(r.status,'EFFECT_SHAPE_RECONCILED_ONLY',r.reason);
 hold(x.j.apply(r.event));assert.equal(x.k.read().state.armed.claim,null);
}));
test('two contenders get one durable CAS claim; restart and duplicate cannot resubmit',()=>withSubmission(x=>{
 const left=prepareExactUploadClaim(claimInput(x,U(56))),right=prepareExactUploadClaim(claimInput(x,U(57)));
 for(const r of [left,right]){assert.equal(r.status,'EXACT_UPLOAD_CLAIM_PREPARED_ONLY',r.reason);closed(r);assert.equal(r.sendable,false);}
 const won=x.j.apply(left.event);assert.equal(won.status,'LOCAL_ATOMIC_CAS_COMMITTED',won.reason);closed(won);
 hold(x.k.apply(right.event));hold(x.k.apply(left.event));
 const other=x.h.open();try{const read=other.read();assert.equal(read.state.armed.claim.claimId,U(56));assert.equal(read.state.armed.nativeRequestSha256,x.p.nativeRequestSha256);assert.deepEqual(read.state,won.state);hold(prepareExactUploadClaim(claimInput({...x,state:read.state},U(58))));}finally{other.close();}
 const readback=exactApplied({...x,state:won.state});assert.equal(readback.status,'EFFECT_SHAPE_RECONCILED_ONLY',readback.reason);const result=x.k.apply(readback.event);assert.equal(result.status,'LOCAL_ATOMIC_CAS_COMMITTED',result.reason);assert.equal(result.state.steps[0].result,'APPLIED');
}));
for(const [name,mut] of [
 ['stale writer revision',a=>a.expectedRevision--],
 ['revoked authority',a=>a.authorityStatus={...a.authorityStatus,status:'REVOKED'}],
 ['provider STOP',a=>a.authorityStatus={...a.authorityStatus,providerStop:true}],
 ['expired authority',a=>a.now=END],
 ['wrong authority digest',a=>a.authorityStatus={...a.authorityStatus,authoritySha256:H('f')}],
 ['changed serialized bytes',a=>a.packBytes=Buffer.concat([a.packBytes,Buffer.from('x')])],
 ['script settings drift',a=>a.metadataObservation={...a.metadataObservation,scriptSettingsSha256:H('f')}],
 ['late writer closure drift',a=>a.observation={...a.observation,writerClosureSha256:H('f')}],
 ['late provider refusal',a=>a.observation={...a.observation,providerRefusal:true}],
 ['late guard stale',a=>a.observation={...a.observation,observedAt:'2026-12-11T08:20:00.000Z'}],
 ['semantic request drift',a=>a.request={...a.request,scope:{...a.request.scope,trafficPercent:100}}],
 ['claim identity invalid',a=>a.claimId='latest'],
])test('exact submission claim HOLD: '+name,()=>withSubmission(x=>{const a=claimInput(x);mut(a);hold(prepareExactUploadClaim(a));assert.equal(x.k.read().state.armed.claim,null)}));
test('lost claim or send acknowledgement retains UNKNOWN and forbids retry even after expiry',()=>withSubmission(x=>{
 const r=prepareExactUploadClaim(claimInput(x));assert.equal(r.status,'EXACT_UPLOAD_CLAIM_PREPARED_ONLY',r.reason);const committed=x.j.apply(r.event);assert.equal(committed.status,'LOCAL_ATOMIC_CAS_COMMITTED',committed.reason);
 const u=reviewEffectReadback({manifest:x.f.admissionInput.manifest,state:committed.state,request:x.p.request,observation:null,now:END});hold(u);assert.equal(u.event.result,'UNKNOWN');const recon=x.k.apply(u.event);assert.equal(recon.status,'LOCAL_ATOMIC_CAS_COMMITTED',recon.reason);
 const restart=x.h.open();try{const s=restart.read().state;assert.equal(s.phase,'RECONCILING');assert.equal(s.armed.claim.claimId,U(56));hold(prepareExactUploadClaim(claimInput({...x,state:s},U(57))));hold(restart.apply({...r.event,expectedRevision:s.revision,claimId:U(57)}));}finally{restart.close();}
}));
test('crash before claim remains non-sendable; UNKNOWN cannot be armed or claimed again',()=>withSubmission(x=>{
 const u=reviewEffectReadback({manifest:x.f.admissionInput.manifest,state:x.state,request:x.p.request,observation:null,now:NOW});hold(u);const recon=x.k.apply(u.event);assert.equal(recon.status,'LOCAL_ATOMIC_CAS_COMMITTED',recon.reason);
 assert.equal(recon.state.phase,'RECONCILING');assert.equal(recon.state.armed.claim,null);hold(prepareExactUploadClaim(claimInput({...x,state:recon.state})));hold(prepareExactUploadArm({...x.f,state:recon.state}));
}));

import {createSyntheticExactUploadHost} from './core-cd-v2-strict-host.mjs';
function strictFixture(fn){
 const f=exactSubmissionFixture(),h=createSyntheticExactUploadHost({packBytes:f.packBytes,configBytes:f.configBytes});let j,k;
 try{
  j=h.open();k=h.open();
  const a=j.acquire({admission:f.admissionInput,authorityStatus:f.authorityStatus,idleProofSha256:H(),now:NOW,expectedRevision:0});
  assert.equal(a.status,'STRICT_SYNTHETIC_COMMITTED',a.reason);closed(a);
  const armInput={authorityStatus:f.authorityStatus,observation:f.observation,metadataObservation:f.metadataObservation,now:NOW,expectedRevision:a.state.revision};
  const armed=j.arm(armInput);assert.equal(armed.status,'STRICT_SYNTHETIC_COMMITTED',armed.reason);closed(armed);
  return fn({f,h,j,k,a,armed,claimInput:{...armInput,expectedRevision:armed.state.revision,claimId:U(87)}});
 }finally{j?.close();k?.close();h.cleanup();}
}
function claimStrict(x){
 const r=x.j.claim(x.claimInput);assert.equal(r.status,'STRICT_SYNTHETIC_COMMITTED',r.reason);closed(r);assert.equal(r.sendable,false);return r;
}
function nativeUploadReadback(x,revision,now=NOW){
 const m=x.f.admissionInput.manifest,versionId=U(89),serving=x.f.metadataObservation.serving;
 const deployments={success:true,errors:[],result:{deployments:[{id:serving.deploymentId,versions:[{version_id:serving.versionId,percentage:100}]}]}};
 return {candidateVersionId:versionId,metadataVersionId:versionId,request:{method:'GET',path:'/accounts/'+m.target.accountId+'/workers/workers/'+m.target.worker+'/versions/'+versionId,query:{include:'modules'}},versionResponse:{success:true,errors:[],result:{id:versionId,main_module:'index.js',modules:modules().map(y=>({name:y.name,content_type:y.contentType,content_base64:y.bytes.toString('base64')}))}},deploymentsBefore:clone(deployments),deploymentsAfter:clone(deployments),metadata:{...clone(x.f.metadataObservation),observedAt:now},observedAt:now,now,expectedRevision:revision};
}
test('strict upload host reconstructs persisted ARM/CLAIM and raw module readback; no generic event or send surface',()=>strictFixture(x=>{
 assert.deepEqual(Object.keys(x.j).sort(),['acquire','arm','claim','close','read','reconcileApplied','unknown']);
 const r=claimStrict(x);hold(x.k.claim({...x.claimInput,claimId:U(88)}));hold(x.k.claim({...x.claimInput,expectedRevision:r.state.revision,claimId:U(88)}));
 const other=x.h.open();try{
  const a=other.read();assert.equal(a.status,'LOCAL_DURABLE_STATE_VERIFIED',a.reason);assert.deepEqual(a.state,r.state);assert.equal(a.history.at(-2).event.kind,'ARM_EXACT_UPLOAD');assert.equal(a.history.at(-1).event.kind,'CLAIM_EXACT_UPLOAD');assert.equal(a.state.armed.claim.claimId,U(87));
  const q=other.reconcileApplied(nativeUploadReadback(x,r.state.revision));assert.equal(q.status,'STRICT_SYNTHETIC_COMMITTED',q.reason);closed(q);assert.equal(q.state.steps[0].result,'APPLIED');assert.equal(q.state.armed,null);
  const after=x.k.read();assert.equal(after.history.at(-1).details.kind,'APPLIED');assert.equal(after.history.at(-1).details.moduleIndex.modules.length,2);assert.ok(!Object.hasOwn(after.history.at(-1).details,'versionResponse'));assert.deepEqual(after.state,q.state);
  hold(other.claim({...x.claimInput,expectedRevision:q.state.revision}));hold(other.arm({...x.claimInput,expectedRevision:q.state.revision}));
 }finally{other.close();}
}));
test('strict host cannot reconcile an unclaimed upload as APPLIED',()=>strictFixture(x=>{
 const r=x.k.reconcileApplied(nativeUploadReadback(x,x.armed.state.revision));assert.equal(r.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',r.reason);assert.equal(r.state.phase,'RECONCILING');assert.equal(r.state.armed.claim,null);closed(r);hold(x.j.claim({...x.claimInput,expectedRevision:r.state.revision}));
}));
for(const [name,mut] of [
 ['wrong exact version request',r=>r.request.path=r.request.path.replace(/\/versions\/.+$/,'/versions/latest')],
 ['wrong returned version',r=>r.versionResponse.result.id=U(90)],
 ['changed module bytes',r=>r.versionResponse.result.modules[0].content_base64=Buffer.from('bad').toString('base64')],
 ['incomplete module inventory',r=>r.versionResponse.result.modules.pop()],
 ['unexpected asset',r=>r.versionResponse.result.assets={synthetic:true}],
 ['serving deployment drift',r=>r.deploymentsAfter.result.deployments[0].id=U(91)],
 ['nonzero traffic',r=>r.deploymentsAfter.result.deployments[0].versions[0].percentage=50],
 ['binding drift',r=>r.metadata.versionBindings.pop()],
 ['metadata version mismatch',r=>r.metadataVersionId=U(90)],
 ['script settings drift',r=>r.metadata.scriptSettingsSha256=H('f')],
 ['preview enabled',r=>r.metadata.previewUrls=true],
 ['stale observation',r=>r.observedAt='2026-12-11T08:20:00.000Z'],
])test('strict host native readback UNKNOWN: '+name,()=>strictFixture(x=>{
 const c=claimStrict(x),input=nativeUploadReadback(x,c.state.revision);mut(input);const r=x.k.reconcileApplied(input);
 assert.equal(r.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',r.reason);assert.equal(r.state.phase,'RECONCILING');closed(r);
 const other=x.h.open();try{assert.deepEqual(other.read().state,r.state);hold(other.claim({...x.claimInput,expectedRevision:r.state.revision,claimId:U(88)}));}finally{other.close();}
}));
test('strict host lost response can reconcile after expiry without reauthorizing send',()=>strictFixture(x=>{
 const c=claimStrict(x),u=x.k.unknown({reason:'LOST_SEND_ACK',now:END,expectedRevision:c.state.revision});assert.equal(u.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',u.reason);assert.equal(u.state.phase,'RECONCILING');
 hold(x.j.claim({...x.claimInput,now:END,expectedRevision:u.state.revision,claimId:U(88)}));
 const r=x.j.reconcileApplied(nativeUploadReadback(x,u.state.revision,END));assert.equal(r.status,'STRICT_SYNTHETIC_COMMITTED',r.reason);closed(r);assert.equal(r.state.steps[0].result,'APPLIED');
}));
test('strict host rejects stale claim revision and late authority or native metadata drift',()=>strictFixture(x=>{
 for(const mutate of [a=>a.expectedRevision--,a=>a.authorityStatus.status='REVOKED',a=>a.observation.providerRefusal=true,a=>a.metadataObservation.scriptSettingsSha256=H('f')]){
  const a=clone(x.claimInput);mutate(a);hold(x.k.claim(a));
  assert.equal(x.j.read().state.armed.claim,null);
 }
}));
test('strict host does not accept changed immutable inputs',()=>{
 const f=exactSubmissionFixture(),h=createSyntheticExactUploadHost({packBytes:f.packBytes,configBytes:Buffer.concat([f.configBytes,Buffer.from(' ')])});const j=h.open();
 try{hold(j.acquire({admission:f.admissionInput,authorityStatus:f.authorityStatus,idleProofSha256:H(),now:NOW,expectedRevision:0}));assert.equal(j.read().state.phase,'IDLE');}finally{j.close();h.cleanup();}
});


import {reviewNativeUploadMetadata,collectNativeUploadMetadata} from './core-cd-v2-native-metadata.mjs';
const metadataEnvelope=result=>({success:true,errors:[],messages:[],result});
function nativeMetadataFixture(environment='production'){
 const x=stagingIntentFixture(),stage=environment==='staging',configBytes=stage?x.input.configBytes:x.productionConfigBytes,target=stage?x.input.build.target:x.manifest.target;
 const o=effectiveFixture(configBytes,environment,target),bindings=o.versionBindings.map(b=>({...b,...(b.type==='d1'?{id:b.database_id}:{}),...(!stage&&b.name==='ZALO_APP_ID'?{text:'synthetic-runtime-managed-value'}:{})}));
 const ann={'workers/message':'synthetic predecessor','workers/tag':'synthetic-tag','workers/triggered_by':'version_upload'},when='2026-12-11T07:00:00.123456Z';
 const v={id:target.predecessorVersionId,annotations:ann,author_id:'synthetic-author',bindings,env:Object.fromEntries(bindings.map(({name,...b})=>[name,b])),compatibility_date:o.compatibilityDate,compatibility_flags:o.compatibilityFlags,created_on:when,main_module:'index.js',number:1,source:'api',startup_time_ms:1,urls:[],usage_model:'standard'};
 const s={annotations:ann,bindings:clone(bindings).reverse(),compatibility_date:o.compatibilityDate,compatibility_flags:o.compatibilityFlags,usage_model:'standard',placement:{},logpush:false,tags:['synthetic-tag'],tail_consumers:[],observability:{enabled:true,head_sampling_rate:0.1,redact_query_string:false,logs:{enabled:true,head_sampling_rate:0.1,persist:true,invocation_logs:true},traces:{enabled:false,persist:true,head_sampling_rate:0.1}}};
 const dep={...metadataEnvelope({deployments:[{id:target.predecessorDeploymentId,annotations:{'workers/message':'synthetic deployment'},created_on:when,source:'api',strategy:'percentage',versions:[{version_id:target.predecessorVersionId,percentage:100}]}]}),result_info:{page:1,per_page:2,count:1,total_count:1,total_pages:1}};
 const base='/accounts/'+target.accountId+'/workers/',script=base+'scripts/'+target.worker,vers=base+'workers/'+target.worker+'/versions/';
 const rec=(path,result,query={})=>({request:{method:'GET',path,query},bytes:Buffer.from(JSON.stringify(result)),observedAt:NOW});
 const records={before:rec(script+'/deployments',dep,{per_page:2}),predecessor:rec(vers+target.predecessorVersionId,metadataEnvelope(v)),settings:rec(script+'/settings',metadataEnvelope(s)),subdomain:rec(script+'/subdomain',metadataEnvelope({enabled:false,previews_enabled:false})),schedules:rec(script+'/schedules',metadataEnvelope({schedules:o.cronSchedules.map(cron=>({cron,created_on:when,modified_on:when}))})),after:rec(script+'/deployments',dep,{per_page:2})};
 return {x,input:{environment,target,configBytes,records,now:NOW}};
}
function alterNative(input,role,fn){
 const r=input.records[role],o=JSON.parse(r.bytes);fn(o.result,o);r.bytes=Buffer.from(JSON.stringify(o));return input;
}
function candidateNative(input,policy){
 const id=U(89),r=input.records.predecessor,version=JSON.parse(r.bytes);
 version.result.id=id;version.result.number=2;version.result.annotations={'workers/message':'synthetic candidate','workers/tag':'new-synthetic-tag','workers/triggered_by':'version_upload'};
 input.records.candidate={...r,request:{...r.request,path:r.request.path.replace(input.target.predecessorVersionId,id)},bytes:Buffer.from(JSON.stringify(version))};
 input.candidateVersionId=id;input.expectedScriptSettingsSha256=policy;
 return input;
}
function reviewedNative(input){const r=reviewNativeUploadMetadata(input);assert.equal(r.status,'NATIVE_METADATA_SHAPE_REVIEW_ONLY',r.reason);closed(r);assert.equal(r.rawEvidenceCustodyVerified,false);return r;}
test('native raw metadata derives complete production binding and decimal policy observation without runtime-managed value exposure',()=>{
 const {x,input}=nativeMetadataFixture(),r=reviewedNative(input),m=x.manifest;
 assert.equal(r.metadataVersionId,m.target.predecessorVersionId);assert.equal(r.observation.versionBindings.length,19);assert.equal(r.observation.settingsBindings.length,19);
 assert.ok(!JSON.stringify(r).includes('synthetic-runtime-managed-value'));
 assert.deepEqual(r.observation.versionBindings.find(b=>b.name==='ZALO_APP_ID'),{name:'ZALO_APP_ID',type:'plain_text'});
 assert.ok(!Object.hasOwn(r.observation.versionBindings.find(b=>b.type==='d1'),'id'));
 const u=prepareExactVersionUpload({environment:'production',manifest:m,packBytes:x.input.packBytes,configBytes:input.configBytes,observation:r.observation,now:NOW});
 assert.equal(u.status,'EXACT_VERSION_UPLOAD_REVIEW_ONLY',u.reason);closed(u);assert.equal(u.scriptSettingsSha256,r.observation.scriptSettingsSha256);
});
test('native raw Staging binding and schedule contract feeds pre-Staging upload intent',()=>{
 const {x,input}=nativeMetadataFixture('staging'),r=reviewedNative(input);
 assert.equal(r.observation.versionBindings.length,Object.hasOwn(JSON.parse(input.configBytes).env.staging.vars,'CLASS_OPENING_CHECKLIST_MODE')?43:42);assert.equal(r.observation.cronSchedules.length,1);
 x.input.observation=r.observation;makeStageIntent(x);const u=prepareExactVersionUpload(x.input);assert.equal(u.status,'EXACT_VERSION_UPLOAD_REVIEW_ONLY',u.reason);closed(u);
});
test('native decimal policy distinguishes precise decimals but treats equivalent lexemes identically',()=>{
 const {input}=nativeMetadataFixture(),base=reviewedNative(input).observation.scriptSettingsSha256;
 const rec=input.records.settings,s=rec.bytes.toString();
 for(const value of ['0.100','1e-1','1.000e-1']){
  rec.bytes=Buffer.from(s.replaceAll('"head_sampling_rate":0.1','"head_sampling_rate":'+value));
  assert.equal(reviewedNative(input).observation.scriptSettingsSha256,base);
 }
 rec.bytes=Buffer.from(s.replace('"head_sampling_rate":0.1','"head_sampling_rate":0.10000000000000000000000001'));
 assert.notEqual(reviewedNative(input).observation.scriptSettingsSha256,base);
 for(const value of ['1.00000000000000000000001','-0','1e999','0.000000000000000000000000000000000000000000001e-999']){
  rec.bytes=Buffer.from(s.replace('"head_sampling_rate":0.1','"head_sampling_rate":'+value));hold(reviewNativeUploadMetadata(input));
 }
 assert.throws(()=>canonicalJson({fraction:0.1}),/CANONICAL_INTEGER_REQUIRED/);
});
test('native non-serving candidate independently binds actual candidate ID and stable script policy, not version annotations',()=>{
 const {input}=nativeMetadataFixture(),policy=reviewedNative(input).observation.scriptSettingsSha256;
 candidateNative(input,policy);
 const r=reviewedNative(input);assert.equal(r.metadataVersionId,U(89));assert.equal(r.observation.scriptSettingsSha256,policy);
 alterNative(input,'settings',s=>s.annotations=JSON.parse(input.records.candidate.bytes).result.annotations);
 assert.equal(reviewedNative(input).observation.scriptSettingsSha256,policy);
 alterNative(input,'settings',s=>s.observability.logs.invocation_logs=false);hold(reviewNativeUploadMetadata(input));
});
for(const [name,mut] of [
 ['D1 alias mismatch',i=>alterNative(i,'predecessor',r=>r.bindings.find(b=>b.type==='d1').id=U(90))],
 ['missing D1 canonical ID',i=>alterNative(i,'predecessor',r=>delete r.bindings.find(b=>b.type==='d1').database_id)],
 ['duplicate env conflict',i=>alterNative(i,'predecessor',r=>r.env.APP_ENV.text='staging')],
 ['duplicate binding',i=>alterNative(i,'predecessor',r=>r.bindings.push(r.bindings[0]))],
 ['runtime-managed text mismatch',i=>alterNative(i,'settings',r=>r.bindings.find(b=>b.name==='ZALO_APP_ID').text='other-synthetic')],
 ['secret value returned',i=>alterNative(i,'predecessor',r=>r.bindings.find(b=>b.type==='secret_text').text='forbidden-synthetic')],
 ['unknown version field',i=>alterNative(i,'predecessor',r=>r.assets={})],
 ['unknown script field',i=>alterNative(i,'settings',r=>r.limits={cpu_ms:1})],
 ['unknown nested script setting',i=>alterNative(i,'settings',r=>r.observability.logs.extra=true)],
 ['unknown R2 jurisdiction',i=>alterNative(i,'predecessor',r=>r.bindings.find(b=>b.type==='r2_bucket').jurisdiction='eu')],
 ['unknown script annotation',i=>alterNative(i,'settings',r=>r.annotations={'workers/message':'unknown synthetic version'})],
 ['wrong version ID',i=>alterNative(i,'predecessor',r=>r.id=U(90))],
 ['actual preview URLs',i=>alterNative(i,'predecessor',r=>r.urls=['https://synthetic.invalid'])],
 ['preview enabled',i=>alterNative(i,'subdomain',r=>r.previews_enabled=true)],
 ['wrong exact request',i=>i.records.predecessor.request.path=i.records.predecessor.request.path.replace(i.target.predecessorVersionId,'latest')],
 ['wrong target path',i=>i.records.settings.request.path=i.records.settings.request.path.replace('pino-core','pino-core-staging')],
 ['wrong method',i=>i.records.settings.request.method='POST'],
 ['incomplete deployment page',i=>alterNative(i,'before',(r,o)=>o.result_info.count=2)],
 ['deployment bracket drift',i=>alterNative(i,'after',r=>r.deployments[0].id=U(90))],
 ['traffic split',i=>alterNative(i,'before',r=>r.deployments[0].versions[0].percentage=99)],
 ['stale native record',i=>i.records.before.observedAt='2026-12-11T08:00:00.000Z'],
 ['duplicate JSON member',i=>{const r=i.records.settings;r.bytes=Buffer.from(r.bytes.toString().replace('"logpush":false','"logpush":true,"logpush":false'));}],
 ['invalid UTF-8',i=>i.records.settings.bytes=Buffer.from([0xff])],
 ['provider refusal',i=>alterNative(i,'settings',(r,o)=>{o.success=false;o.errors=[{code:10000}];})]
])test('native metadata HOLD: '+name,()=>{const {input}=nativeMetadataFixture();mut(input);const r=reviewNativeUploadMetadata(input);hold(r);assert.ok(!JSON.stringify(r).includes('forbidden-synthetic'));});
test('native Staging rate limit mitigation drift is not silently normalized',()=>{
 const {input}=nativeMetadataFixture('staging');alterNative(input,'predecessor',r=>r.bindings.find(b=>b.type==='ratelimit').simple.mitigation_timeout=60);hold(reviewNativeUploadMetadata(input));
});
test('native candidate cannot pass with changed runtime-managed value even if both candidate binding representations agree',()=>{
 const {input}=nativeMetadataFixture(),policy=reviewedNative(input).observation.scriptSettingsSha256;
 candidateNative(input,policy);alterNative(input,'candidate',r=>{r.bindings.find(b=>b.name==='ZALO_APP_ID').text='changed';r.env.ZALO_APP_ID.text='changed';});hold(reviewNativeUploadMetadata(input));
});
test('native raw metadata GET collector preserves lexical JSON and binds exact fixed provider requests',async()=>{
 const {input}=nativeMetadataFixture(),calls=[],all=Object.values(input.records),transport=createNativeReadTransport({githubReadToken:'synthetic-gh-read-token',cloudflareReadToken:'synthetic-cf-read-token',fetchImpl:async(url,init)=>{
  const u=new URL(url);calls.push({url,method:init.method,redirect:init.redirect,auth:init.headers.Authorization});
  const p=u.pathname.replace('/client/v4',''),rec=all.find(x=>x.request.path===p);assert.ok(rec);assert.equal(u.origin,'https://api.cloudflare.com');return new Response(rec.bytes,{status:200,headers:{'content-type':'application/json'}});
 }});
 const r=await collectNativeUploadMetadata({...input,...transport,clock:()=>NOW});assert.equal(r.status,'NATIVE_METADATA_SHAPE_REVIEW_ONLY',r.reason);closed(r);
 assert.equal(calls.length,6);assert.ok(calls.every(c=>c.method==='GET'&&c.redirect==='manual'&&c.auth==='Bearer synthetic-cf-read-token'));
 for(const req of [{method:'POST',path:all[1].request.path,query:{}},{method:'GET',path:all[1].request.path.replace(input.target.predecessorVersionId,'latest'),query:{}},{method:'GET',path:all[2].request.path,query:{include:'secret'}},{method:'GET',path:'/accounts/'+BASELINE.accountId+'/workers/scripts/pino-team-os/settings',query:{}}])await assert.rejects(()=>transport.readCloudflareMetadata(req));
 assert.equal(calls.length,6);
});
test('native collector stops at first failed GET, no redirect, fallback or retry',async()=>{
 const {input}=nativeMetadataFixture();let count=0;
 const n=createNativeReadTransport({githubReadToken:'synthetic-gh-read-token',cloudflareReadToken:'synthetic-cf-read-token',fetchImpl:async()=>{count++;return new Response('denied',{status:403});}});
 hold(await collectNativeUploadMetadata({...input,...n,clock:()=>NOW}));assert.equal(count,1);
});


import {createSyntheticNativeExactUploadHost} from './core-cd-v2-strict-host.mjs';
import {reviewNativeUploadEffect} from './core-cd-v2-native-metadata.mjs';
function nativeHostFixture(fn,{arm=true}={}){
 const f=exactSubmissionFixture(),h=createSyntheticNativeExactUploadHost({packBytes:f.packBytes,configBytes:f.configBytes});
 const x=nativeMetadataFixture(),records=x.input.records;let j,k;
 try{
  j=h.open();k=h.open();
  const a=j.acquire({admission:f.admissionInput,authorityStatus:f.authorityStatus,idleProofSha256:H(),now:NOW,expectedRevision:0});
  assert.equal(a.status,'STRICT_SYNTHETIC_COMMITTED',a.reason);closed(a);
  const armInput={authorityStatus:f.authorityStatus,observation:f.observation,records,now:NOW,expectedRevision:a.state.revision};
  const armed=arm?j.arm(armInput):null;
  if(arm){assert.equal(armed.status,'STRICT_SYNTHETIC_COMMITTED',armed.reason);closed(armed);}
  return fn({f,h,j,k,a,armed,armInput,claimInput:{...armInput,records:nativeMetadataFixture().input.records,expectedRevision:armed?.state.revision,claimId:U(87)}});
 }finally{j?.close();k?.close();h.cleanup();}
}
function nativeHostClaim(x){
 const r=x.j.claim(x.claimInput);assert.equal(r.status,'STRICT_SYNTHETIC_COMMITTED',r.reason);closed(r);assert.equal(r.sendable,false);return r;
}
function nativeEffectFixture(x,revision,now=NOW){
 const input=nativeMetadataFixture().input,policy=reviewedNative(input).observation.scriptSettingsSha256;
 candidateNative(input,policy);
 const r=input.records.candidate,v=JSON.parse(r.bytes);
 v.result.modules=modules().map(y=>({name:y.name,content_type:y.contentType,content_base64:y.bytes.toString('base64')}));
 input.records.modules={request:{...r.request,query:{include:'modules'}},bytes:Buffer.from(JSON.stringify(v)),observedAt:now};
 for(const row of Object.values(input.records))row.observedAt=now;
 return {candidateVersionId:input.candidateVersionId,records:input.records,now,expectedRevision:revision};
}
function nativeEffectReview(x,r){
 return reviewNativeUploadEffect({environment:'production',target:x.f.admissionInput.manifest.target,configBytes:x.f.configBytes,manifest:x.f.admissionInput.manifest,candidateVersionId:r.candidateVersionId,expectedScriptSettingsSha256:x.armed.state.armed.scriptSettingsSha256,records:r.records,now:r.now});
}
test('native host derives ARM and CLAIM from private raw snapshots; replay ignores subsequent caller mutation',()=>nativeHostFixture(x=>{
 assert.deepEqual(Object.keys(x.j).sort(),['acquire','arm','claim','close','read','reconcileApplied','unknown']);
 const first=x.j.read(),d=first.history.at(-1).details;
 assert.equal(d.kind,'ARM');assert.match(d.rawEvidenceId,/^[a-f0-9-]{36}$/);
 assert.ok(!Object.hasOwn(d,'metadataObservation')&&!Object.hasOwn(d,'records'));
 x.armInput.records.predecessor.bytes.fill(0);
 assert.deepEqual(x.k.read().state,x.armed.state);
 const r=nativeHostClaim(x);
 x.claimInput.records.settings.bytes.fill(0);
 const other=x.h.open();try{
  assert.deepEqual(other.read().state,r.state);
  const a=other.read(),claim=a.history.at(-1).details;
  assert.notEqual(claim.rawEvidenceId,d.rawEvidenceId);
  assert.ok(!JSON.stringify(a.history).includes('synthetic-runtime-managed-value'));
  assert.equal(a.state.armed.claim.claimId,U(87));
  hold(x.k.claim({...x.claimInput,expectedRevision:r.state.revision,claimId:U(88)}));
 }finally{other.close();}
}));
test('native host refuses caller-normalized ARM even if ordinary fixture observation is correct',()=>nativeHostFixture(x=>{
 const {records,...input}=x.armInput;hold(x.j.arm({...input,metadataObservation:x.f.metadataObservation}));assert.equal(x.k.read().state.phase,'OWNED');
},{arm:false}));
test('native host refuses caller-normalized CLAIM even if ordinary fixture observation is correct',()=>nativeHostFixture(x=>{
 const {records,...input}=x.claimInput;hold(x.j.claim({...input,metadataObservation:x.f.metadataObservation}));assert.equal(x.k.read().state.armed.claim,null);
}));
test('native host independently compares predecessor across ARM/CLAIM even if every new raw view agrees',()=>nativeHostFixture(x=>{
 const i={records:x.claimInput.records};
 alterNative(i,'predecessor',r=>{r.bindings.find(b=>b.name==='ZALO_APP_ID').text='new-value';r.env.ZALO_APP_ID.text='new-value';});
 alterNative(i,'settings',r=>r.bindings.find(b=>b.name==='ZALO_APP_ID').text='new-value');
 const standalone=nativeMetadataFixture().input;standalone.records=i.records;reviewedNative(standalone);
 hold(x.j.claim(x.claimInput));assert.equal(x.k.read().state.armed.claim,null);
}));
test('native host rejects CLAIM read epoch predating actual ARM even when fresh by ordinary age',()=>nativeHostFixture(x=>{
 for(const r of Object.values(x.claimInput.records))r.observedAt='2026-12-11T08:29:59.000Z';
 hold(x.j.claim(x.claimInput));assert.equal(x.k.read().state.armed.claim,null);
}));
test('native host validates exact candidate module response with all metadata in one bracket and replays APPLIED',()=>nativeHostFixture(x=>{
 const claim=nativeHostClaim(x),r=nativeEffectFixture(x,claim.state.revision);
 const proof=nativeEffectReview(x,r);assert.equal(proof.status,'NATIVE_UPLOAD_EFFECT_SHAPE_REVIEW_ONLY',proof.reason);closed(proof);
 const a=x.k.reconcileApplied(r);assert.equal(a.status,'STRICT_SYNTHETIC_COMMITTED',a.reason);closed(a);
 assert.equal(a.state.steps[0].result,'APPLIED');assert.equal(a.state.armed,null);
 r.records.modules.bytes.fill(0);r.records.candidate.bytes.fill(0);
 const after=x.j.read(),d=after.history.at(-1).details;assert.deepEqual(after.state,a.state);
 assert.equal(d.observer,'SYNTHETIC_RAW_READBACK');assert.equal(d.nativeEvidenceSha256,proof.evidenceSha256);
 assert.ok(!Object.hasOwn(d,'metadata')&&!Object.hasOwn(d,'records')&&!JSON.stringify(after.history).includes('synthetic-runtime-managed-value'));
 hold(x.j.reconcileApplied({...r,expectedRevision:a.state.revision}));
}));
test('native host can reconcile exact APPLIED after authority expiry without another claim or send',()=>nativeHostFixture(x=>{
 const c=nativeHostClaim(x),r=nativeEffectFixture(x,c.state.revision,'2026-12-11T09:01:00.000Z');
 const a=x.k.reconcileApplied(r);assert.equal(a.status,'STRICT_SYNTHETIC_COMMITTED',a.reason);closed(a);assert.equal(a.state.steps[0].result,'APPLIED');
}));
test('native host unclaimed raw effect becomes UNKNOWN not APPLIED',()=>nativeHostFixture(x=>{
 const r=x.k.reconcileApplied(nativeEffectFixture(x,x.armed.state.revision));
 assert.equal(r.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',r.reason);closed(r);assert.equal(r.state.phase,'RECONCILING');assert.equal(r.state.armed.claim,null);
}));
for(const [name,mutate] of [
 ['wrong module metadata ID',r=>alterNative(r,'modules',v=>v.id=U(90))],
 ['candidate module metadata conflict',r=>alterNative(r,'modules',v=>v.annotations['workers/message']='different')],
 ['wrong module request',r=>r.records.modules.request.query={include:'modules,sourcemaps'}],
 ['module bytes drift',r=>alterNative(r,'modules',v=>v.modules[0].content_base64=Buffer.from('bad').toString('base64'))],
 ['module inventory incomplete',r=>alterNative(r,'modules',v=>v.modules.pop())],
 ['unknown module payload',r=>alterNative(r,'modules',v=>v.assets={})],
 ['duplicate raw module field',r=>{const a=r.records.modules;a.bytes=Buffer.from(a.bytes.toString().replace('"main_module":"index.js"','"main_module":"bad","main_module":"index.js"'));}],
 ['missing module record',r=>delete r.records.modules],
 ['split traffic',r=>alterNative(r,'after',v=>v.deployments[0].versions[0].percentage=99)],
 ['script policy decimal drift',r=>{const a=r.records.settings;a.bytes=Buffer.from(a.bytes.toString().replace('"head_sampling_rate":0.1','"head_sampling_rate":0.10000000000000000001'));}],
 ['stale effect epoch',r=>{for(const row of Object.values(r.records))row.observedAt='2026-12-11T08:29:59.000Z';}],
 ['module response provider error',r=>alterNative(r,'modules',(v,o)=>{o.success=false;o.errors=[{code:10000}];})],
 ['coordinated runtime-managed predecessor and candidate mutation',r=>{
  for(const role of ['predecessor','candidate','modules'])alterNative(r,role,v=>{v.bindings.find(b=>b.name==='ZALO_APP_ID').text='changed-all';v.env.ZALO_APP_ID.text='changed-all';});
  alterNative(r,'settings',v=>v.bindings.find(b=>b.name==='ZALO_APP_ID').text='changed-all');
 }]
])test('native host UNKNOWN: '+name,()=>nativeHostFixture(x=>{
 const c=nativeHostClaim(x),r=nativeEffectFixture(x,c.state.revision);mutate(r);
 const a=x.k.reconcileApplied(r);assert.equal(a.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',a.reason);closed(a);assert.equal(a.state.phase,'RECONCILING');assert.equal(a.state.steps.length,0);assert.equal(a.state.armed.claim.claimId,U(87));
 hold(x.j.claim({...x.claimInput,expectedRevision:a.state.revision,claimId:U(88)}));
}));
test('native host UNKNOWN can later reconcile correct raw APPLIED but never reissue claim',()=>nativeHostFixture(x=>{
 const c=nativeHostClaim(x),bad=nativeEffectFixture(x,c.state.revision);delete bad.records.modules;
 const u=x.k.reconcileApplied(bad);assert.equal(u.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',u.reason);
 hold(x.j.claim({...x.claimInput,expectedRevision:u.state.revision,claimId:U(88)}));
 const good=nativeEffectFixture(x,u.state.revision,'2026-12-11T08:30:01.000Z'),a=x.k.reconcileApplied(good);
 assert.equal(a.status,'STRICT_SYNTHETIC_COMMITTED',a.reason);closed(a);assert.equal(a.state.steps[0].result,'APPLIED');
}));


import {createSyntheticRestartableNativeUploadHost} from './core-cd-v2-strict-host.mjs';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {existsSync,renameSync} from 'node:fs';
function restartFixture(fn){
 const f=exactSubmissionFixture(),fixtureKey=randomBytes(32),h=createSyntheticRestartableNativeUploadHost({packBytes:f.packBytes,configBytes:f.configBytes,fixtureKey});
 let j;
 try{
  j=h.open();
  const a=j.acquire({admission:f.admissionInput,authorityStatus:f.authorityStatus,idleProofSha256:H(),now:NOW,expectedRevision:0});
  assert.equal(a.status,'STRICT_SYNTHETIC_COMMITTED',a.reason);closed(a);
  const armInput={authorityStatus:f.authorityStatus,observation:f.observation,records:nativeMetadataFixture().input.records,now:NOW,expectedRevision:a.state.revision};
  const armed=j.arm(armInput);assert.equal(armed.status,'STRICT_SYNTHETIC_COMMITTED',armed.reason);closed(armed);
  const claimInput={...armInput,records:nativeMetadataFixture().input.records,expectedRevision:armed.state.revision,claimId:U(87)};
  const reopen=(overrides={})=>createSyntheticRestartableNativeUploadHost({packBytes:f.packBytes,configBytes:f.configBytes,fixtureKey,descriptor:h.descriptor,...overrides});
  return fn({f,h,j,a,armed,claimInput,fixtureKey,reopen});
 }finally{j?.close();h.cleanup();fixtureKey.fill(0);}
}
// Canonical CI exercises new host instances and database connections without
// introducing any self-launching process capability. An actual process crash
// remains a separate offline qualification, not a claim about this test.
function restartAttachment(x,action,input){
 const h=x.reopen(),j=h.open();
 try{
  const prior=j.read();
  assert.equal(prior.status,'LOCAL_DURABLE_STATE_VERIFIED',prior.reason);
  assert.ok(['claim','reconcileApplied'].includes(action));
  const result=action==='claim'?j.claim(input):j.reconcileApplied(input);
  const after=j.read();
  return {prior:prior.status,priorState:prior.state,result,after:after.status,afterState:after.state};
 }finally{j.close();h.detach();}
}
test('restartable native custody authenticates raw evidence and journal through independent host reattachments',()=>restartFixture(x=>{
 const first=x.j.read();assert.equal(first.status,'LOCAL_DURABLE_STATE_VERIFIED');x.j.close();x.h.detach();
 const claim=restartAttachment(x,'claim',x.claimInput);
 assert.equal(claim.prior,'LOCAL_DURABLE_STATE_VERIFIED');assert.deepEqual(claim.priorState,x.armed.state);
 assert.equal(claim.result.status,'STRICT_SYNTHETIC_COMMITTED',claim.result.reason);closed(claim.result);assert.equal(claim.afterState.armed.claim.claimId,U(87));
 const retry=restartAttachment(x,'claim',{...x.claimInput,expectedRevision:claim.afterState.revision,claimId:U(88)});
 hold(retry.result);assert.deepEqual(retry.afterState,claim.afterState);
 const effect=nativeEffectFixture(x,claim.afterState.revision,'2026-12-11T09:01:00.000Z');
 const applied=restartAttachment(x,'reconcileApplied',effect);assert.equal(applied.result.status,'STRICT_SYNTHETIC_COMMITTED',applied.result.reason);closed(applied.result);
 assert.equal(applied.afterState.steps[0].result,'APPLIED');
 const reopened=x.reopen(),j=reopened.open();try{
  const terminal=j.read();assert.equal(terminal.status,'LOCAL_DURABLE_STATE_VERIFIED',terminal.reason);assert.deepEqual(terminal.state,applied.afterState);
  assert.ok(!JSON.stringify(terminal.history).includes('synthetic-runtime-managed-value'));
  assert.throws(()=>reopened.cleanup(),/CLEANUP_NOT_CREATOR|JOURNAL_CONNECTIONS_OPEN/);
 }finally{j.close();reopened.detach();}
}));
test('restartable native custody rejects wrong key and immutable artifact pins before replay',()=>restartFixture(x=>{
 assert.throws(()=>x.reopen({fixtureKey:randomBytes(32)}),/IDENTITY_OR_KEY_DRIFT/);
 assert.throws(()=>x.reopen({configBytes:Buffer.concat([x.f.configBytes,Buffer.from('\n')])}),/RESTART_ARTIFACT_DRIFT/);
 assert.throws(()=>x.reopen({descriptor:{...x.h.descriptor,fixtureId:U(123)}}),/IDENTITY_OR_KEY_DRIFT/);
 const r=x.reopen(),j=r.open();try{assert.deepEqual(j.read().state,x.armed.state);}finally{j.close();r.detach();}
}));
test('restartable raw custody is encrypted at rest and references are not plaintext evidence',()=>restartFixture(x=>{
 const path=join(x.h.descriptor.directory,'control.sqlite'),r=x.j.read(),id=r.history.at(-1).details.rawEvidenceId;
 const db=new DatabaseSync(path,{readOnly:true});try{
  const row=db.prepare('SELECT id,nonce,tag,ciphertext,raw_size FROM raw_evidence WHERE id=?').get(id);
  assert.equal(row.id,id);assert.equal(row.nonce.length,12);assert.equal(row.tag.length,16);assert.ok(row.raw_size>0);
  assert.ok(!Buffer.from(row.ciphertext).includes(Buffer.from('synthetic-runtime-managed-value')));
  assert.ok(!JSON.stringify(r.history).includes('synthetic-runtime-managed-value'));
 }finally{db.close();}
 for(const f of [path,path+'-wal'])if(existsSync(f)){const bytes=readFileSync(f);assert.ok(!bytes.includes(Buffer.from('synthetic-runtime-managed-value')));assert.ok(!bytes.includes(x.fixtureKey));}
}));
for(const [name,mutation] of [
 ['missing raw record',(db,id)=>db.prepare('DELETE FROM raw_evidence WHERE id=?').run(id)],
 ['raw ciphertext tamper',(db,id)=>db.prepare('UPDATE raw_evidence SET ciphertext=zeroblob(length(ciphertext)) WHERE id=?').run(id)],
 ['raw authenticated size tamper',(db,id)=>db.prepare('UPDATE raw_evidence SET raw_size=raw_size+1 WHERE id=?').run(id)],
 ['raw nonce substitution',(db,id)=>db.prepare('UPDATE raw_evidence SET nonce=zeroblob(12) WHERE id=?').run(id)],
 ['journal chain tamper',(db,id)=>db.prepare('UPDATE events SET chain=? WHERE revision=2').run(H('b'))]
])test('restartable custody fails closed after '+name,()=>restartFixture(x=>{
 const before=x.j.read(),id=before.history.at(-1).details.rawEvidenceId;x.j.close();
 const db=new DatabaseSync(join(x.h.descriptor.directory,'control.sqlite'));try{assert.equal(mutation(db,id).changes,1);}finally{db.close();}
 const r=x.reopen(),j=r.open();try{hold(j.read());hold(j.claim(x.claimInput));}finally{j.close();r.detach();}
}));
test('restartable custody never reinitializes a missing journal or opens an arbitrary directory',()=>restartFixture(x=>{
 const d={...x.h.descriptor,directory:join(x.h.descriptor.directory,'missing')};
 assert.throws(()=>x.reopen({descriptor:d}),/SYNTHETIC_RESTART_DIRECTORY/);
 const r=x.reopen();try{assert.throws(()=>r.cleanup(),/SYNTHETIC_RESTART_CLEANUP_NOT_CREATOR/);}finally{r.detach();}
 x.j.close();
 const attached=x.reopen(),path=join(x.h.descriptor.directory,'control.sqlite'),saved=path+'.synthetic-held';
 renameSync(path,saved);
 try{
  assert.throws(()=>x.reopen(),/SYNTHETIC_RESTART_JOURNAL_MISSING/);
  assert.throws(()=>attached.open(),/SYNTHETIC_RESTART_JOURNAL_MISSING/);
  assert.equal(existsSync(path),false);
 }finally{renameSync(saved,path);attached.detach();}
}));


import {createSyntheticCollectedNativeUploadHost} from './core-cd-v2-strict-host.mjs';
async function collectedFixture(fn,{audited=false}={}){
 const f=exactSubmissionFixture(),fixtureKey=randomBytes(32),calls=[];
 let now=NOW,queue=[],deny=-1,phaseCalls=0,auditCalls=0,receiptCalls=0,auditFixture=null,auditDenied=false,receiptLost=false,checkpointFailed=false;
 const anchorKey=audited?randomBytes(32):null,anchor=audited?createSyntheticMonotonicCheckpoint({fixtureKey:anchorKey}):null;
 const set=(records,{effect=false,claim=false,denyAt=-1,inventory=null}={})=>{
  const target=f.admissionInput.manifest.target;
  if(effect||claim){
   const prior=JSON.parse(records.predecessor.bytes).result;
   const rows=effect?[JSON.parse(records.candidate.bytes).result,prior]:[prior];
   inventory=inventory??listInventory(target,rows,now);
  }
  queue=[...(effect?['before','predecessor','candidate','modules','settings','subdomain','schedules']:['before','predecessor','settings','subdomain','schedules']).map(k=>records[k]),...(inventory?[inventory]:[]),records.after];
  phaseCalls=0;deny=denyAt;
 };
 const transport=createNativeReadTransport({githubReadToken:'synthetic-gh-read-token',cloudflareReadToken:'synthetic-cf-read-token',fetchImpl:async(url,init)=>{
  const u=new URL(url),i=phaseCalls++,rec=queue[i];calls.push({path:u.pathname.replace('/client/v4',''),query:u.search,method:init.method,redirect:init.redirect});
  assert.equal(u.origin,'https://api.cloudflare.com');assert.equal(init.method,'GET');assert.equal(init.redirect,'manual');
  assert.ok(rec,'unexpected native read');assert.equal(u.pathname.replace('/client/v4',''),rec.request.path);assert.deepEqual(Object.fromEntries(u.searchParams),Object.fromEntries(Object.entries(rec.request.query).map(([k,v])=>[k,String(v)])));
  if(i===deny)return new Response('denied',{status:403});
  return new Response(rec.bytes,{status:200,headers:{'content-type':'application/json'}});
 }});
 const syntheticBroker={kind:'PINO_SYNTHETIC_BROKER_IDENTITY_V1',actorId:'04a82c1e79b64d0fa315c6e2f904bd87',tokenId:'1f95c38d7b204a6e83d19f2c647ab501'};
 const auditTransport=createNativeAuditReadTransport({cloudflareAuditReadToken:'synthetic-audit-read-token',fetchImpl:async(url,init)=>{
  auditCalls++;const u=new URL(url),rec=auditFixture?.auditRecord;
  assert.ok(rec);assert.equal(u.pathname.replace('/client/v4',''),rec.request.path);assert.equal(init.method,'GET');assert.equal(init.redirect,'manual');
  assert.deepEqual(Object.fromEntries(u.searchParams),Object.fromEntries(Object.entries(rec.request.query).map(([k,v])=>[k,String(v)])));
  if(auditDenied)return new Response('denied',{status:403});
  return new Response(rec.bytes,{status:200,headers:{'content-type':'application/json'}});
 }});
 const readSyntheticReceipt=async ctx=>{
  receiptCalls++;if(receiptLost)throw Error('synthetic receipt not found');
  const r=auditFixture?.syntheticReceipt;assert.ok(r);assert.deepEqual(ctx,{operationId:r.operationId,claimId:r.claimId,nativeRequestSha256:r.nativeRequestSha256});return structuredClone(r);
 };
 const common=descriptor=>({packBytes:f.packBytes,configBytes:f.configBytes,fixtureKey,descriptor,readTransport:transport,clock:()=>now});
 const checkpoint=audited?{...anchor,advance:input=>checkpointFailed?{status:'HOLD',reason:'synthetic unavailable'}:anchor.advance(input)}:null;
 const make=(descriptor=null,broker=syntheticBroker,cp=checkpoint)=>audited?createSyntheticAuditedNativeUploadHost({...common(descriptor),syntheticBroker:broker,auditReadTransport:auditTransport,readSyntheticReceipt,checkpoint:cp}):createSyntheticCollectedNativeUploadHost(common(descriptor));
 const h=make();let j,k;
 try{
  j=h.open();k=h.open();
  const a=j.acquire({admission:f.admissionInput,authorityStatus:f.authorityStatus,idleProofSha256:H(),expectedRevision:0});
  assert.equal(a.status,'STRICT_SYNTHETIC_COMMITTED',a.reason);closed(a);
  const armInput={authorityStatus:f.authorityStatus,observation:f.observation,expectedRevision:a.state.revision};
  const arm=async()=>{set(nativeMetadataFixture().input.records);const r=await j.arm(armInput);assert.equal(r.status,'STRICT_SYNTHETIC_COMMITTED',r.reason);closed(r);return r;};
  const claim=async(armed)=>{set(nativeMetadataFixture().input.records,{claim:true});const r=await j.claim({...armInput,claimId:U(87),expectedRevision:armed.state.revision});assert.equal(r.status,'STRICT_SYNTHETIC_COMMITTED',r.reason);closed(r);return r;};
  const effect=claimed=>{
   now='2026-12-11T08:30:10.000Z';
   const e=nativeEffectFixture({f},claimed.state.revision,now),owner=claimed.state.owner;
   const tag=nativeUploadOperationTag({target:f.admissionInput.manifest.target,candidateSha256:owner.candidateSha256,operationId:owner.operationId,authoritySha256:owner.authoritySha256});
   for(const role of ['candidate','modules'])alterNative(e,role,v=>{v.annotations['workers/tag']=tag;v.created_on='2026-12-11T08:30:05.123456Z';});
   return e;
  };
  const legacy=(descriptor=h.descriptor)=>createSyntheticRestartableNativeUploadHost({packBytes:f.packBytes,configBytes:f.configBytes,fixtureKey,descriptor});
  const setupAudit=claimed=>{
   const e=effect(claimed),manifest=f.admissionInput.manifest,claimRecords=nativeMetadataFixture().input.records,prev=JSON.parse(claimRecords.predecessor.bytes).result,next=JSON.parse(e.records.candidate.bytes).result;
   const creationInput={manifest,state:claimed.state,packBytes:f.packBytes,configBytes:f.configBytes,claimRecords,claimInventory:listInventory(manifest.target,[prev],NOW),effectRecords:e.records,effectInventory:listInventory(manifest.target,[next,prev],e.now),candidateVersionId:e.candidateVersionId,now:e.now};
   auditFixture=buildAuditFixture(creationInput,next,{operationId:claimed.state.owner.operationId,authoritySha256:claimed.state.owner.authoritySha256});
   now='2026-12-11T08:30:06.500Z';
   return auditFixture;
  };
  const downgrade=descriptor=>createSyntheticCollectedNativeUploadHost(common(descriptor));
  return await fn({f,h,j,k,a,armInput,arm,claim,effect,set,calls,transport,make,legacy,downgrade,setupAudit,setAuditDenied:v=>auditDenied=v,setReceiptLost:v=>receiptLost=v,anchor,anchorKey,setCheckpointFailed:v=>checkpointFailed=v,auditCalls:()=>auditCalls,receiptCalls:()=>receiptCalls,setTime:v=>now=v,count:()=>phaseCalls});
 }finally{j?.close();k?.close();h.cleanup();anchor?.cleanup();anchorKey?.fill(0);fixtureKey.fill(0);}
}
test('collected host owns raw native GET bracket, caller cannot inject records, request path or clock',async()=>collectedFixture(async x=>{
 hold(await x.j.arm({...x.armInput,records:nativeMetadataFixture().input.records}));
 hold(await x.j.arm({...x.armInput,now:NOW}));assert.equal(x.calls.length,0);
 const arm=await x.arm();assert.equal(x.count(),6);
 const c=await x.claim(arm);assert.equal(x.count(),7);assert.equal(c.state.armed.claim.claimId,U(87));assert.equal(c.sendable,false);
 const effect=x.effect(c);
 x.set(effect.records,{effect:true});
 hold(await x.j.reconcileApplied({...effect}));assert.equal(x.count(),0);
 const r=await x.j.reconcileApplied({candidateVersionId:effect.candidateVersionId,expectedRevision:c.state.revision});
 assert.equal(r.status,'STRICT_SYNTHETIC_COMMITTED',r.reason);closed(r);assert.equal(x.count(),9);
 assert.equal(x.calls.length,22);assert.equal(x.calls.filter(c=>c.query==='?include=modules').length,1);
 const history=x.k.read();assert.equal(history.state.steps[0].result,'APPLIED');
 assert.match(history.history.find(e=>e.details.kind==='CLAIM').details.inventoryEvidenceSha256,/^[a-f0-9]{64}$/);
 assert.match(history.history.at(-1).details.creationEvidenceSha256,/^[a-f0-9]{64}$/);
 assert.equal(x.calls.filter(c=>c.query==='?page=1&per_page=100').length,2);
 assert.ok(!JSON.stringify(history).includes('synthetic-runtime-managed-value'));
 const attached=x.make(x.h.descriptor),j=attached.open();try{assert.deepEqual(j.read().state,history.state);}finally{j.close();attached.detach();}
 assert.throws(()=>x.legacy(),/SYNTHETIC_RESTART_ARTIFACT_DRIFT/);
 assert.throws(()=>x.legacy({...x.h.descriptor,kind:'PINO_SYNTHETIC_RESTART_CUSTODY_V1'}),/SYNTHETIC_RESTART_IDENTITY_OR_KEY_DRIFT/);
}));
test('collected host stops before second GET on wrong serving predecessor',async()=>collectedFixture(async x=>{
 const i=nativeMetadataFixture().input;alterNative(i,'before',r=>r.deployments[0].id=U(99));x.set(i.records);
 hold(await x.j.arm(x.armInput));assert.equal(x.count(),1);assert.equal(x.k.read().state.phase,'OWNED');
}));
test('collected host stops immediately on wrong predecessor schema',async()=>collectedFixture(async x=>{
 const i=nativeMetadataFixture().input;alterNative(i,'predecessor',r=>r.unqualified=true);x.set(i.records);
 hold(await x.j.arm(x.armInput));assert.equal(x.count(),2);
}));
test('collected host validates current authority before any read',async()=>collectedFixture(async x=>{
 hold(await x.j.arm({...x.armInput,authorityStatus:{...x.f.authorityStatus,status:'REVOKED'}}));assert.equal(x.calls.length,0);
}));
test('collected host latches provider STOP before ARM without more native GETs',async()=>collectedFixture(async x=>{
 x.set(nativeMetadataFixture().input.records,{denyAt:1});
 hold(await x.j.arm(x.armInput));assert.equal(x.count(),2);
 hold(await x.k.arm(x.armInput));assert.equal(x.count(),2);
}));
test('collected host persists provider STOP at CLAIM without a claim or resend',async()=>collectedFixture(async x=>{
 const a=await x.arm();x.set(nativeMetadataFixture().input.records,{denyAt:2});
 const input={...x.armInput,expectedRevision:a.state.revision,claimId:U(87)};
 const u=await x.j.claim(input);assert.equal(u.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',u.reason);assert.equal(u.state.armed.claim,null);assert.equal(x.count(),3);
 const attached=x.make(x.h.descriptor),j=attached.open();try{
  hold(await j.claim({...input,expectedRevision:u.state.revision}));assert.equal(x.count(),3);assert.equal(j.read().history.at(-1).details.reason,'PROVIDER_STOP');
 }finally{j.close();attached.detach();}
}));
test('collected host provider STOP during effect proof is durable UNKNOWN, never reopens GET sequence',async()=>collectedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a),effect=x.effect(c);x.set(effect.records,{effect:true,denyAt:3});
 const u=await x.j.reconcileApplied({candidateVersionId:effect.candidateVersionId,expectedRevision:c.state.revision});
 assert.equal(u.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',u.reason);assert.equal(x.count(),4);assert.equal(u.state.phase,'RECONCILING');
 const attached=x.make(x.h.descriptor),j=attached.open();try{
  hold(await j.reconcileApplied({candidateVersionId:effect.candidateVersionId,expectedRevision:u.state.revision}));assert.equal(x.count(),4);
 }finally{j.close();attached.detach();}
}));
test('collected host stops on conflicting module metadata before settings and preserves UNKNOWN',async()=>collectedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a),effect=x.effect(c);
 alterNative(effect,'modules',r=>r.annotations['workers/message']='different');
 x.set(effect.records,{effect:true});
 const u=await x.j.reconcileApplied({candidateVersionId:effect.candidateVersionId,expectedRevision:c.state.revision});
 assert.equal(u.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',u.reason);assert.equal(x.count(),4);
}));
test('collected host module GET aperture rejects other workers, latest, extra query and writes locally',async()=>collectedFixture(async x=>{
 const path='/accounts/'+BASELINE.accountId+'/workers/workers/'+BASELINE.worker+'/versions/'+U(89);
 for(const r of [{method:'POST',path,query:{include:'modules'}},{method:'GET',path:path.replace(U(89),'latest'),query:{include:'modules'}},{method:'GET',path:path.replace(BASELINE.worker,'pino-team-os'),query:{include:'modules'}},{method:'GET',path,query:{include:'modules',extra:1}}])await assert.rejects(()=>x.transport.readCloudflareUploadModules(r));
 assert.equal(x.calls.length,0);
}));


import {reviewNativeUploadCreationAttribution} from './core-cd-v2-native-metadata.mjs';
import {nativeUploadOperationTag} from './core-cd-v2-upload-intent.mjs';
const listInventory=(target,rows,observedAt)=>({request:{method:'GET',path:'/accounts/'+target.accountId+'/workers/workers/'+target.worker+'/versions',query:{page:1,per_page:100}},observedAt,bytes:Buffer.from(JSON.stringify({...metadataEnvelope(rows),result_info:{page:1,per_page:100,count:rows.length,total_count:rows.length}}))});
function changeInventory(r,mut){const e=JSON.parse(r.bytes);mut(e.result,e.result_info,e);r.bytes=Buffer.from(JSON.stringify(e));}
function attributionFixture(fn){
 return nativeHostFixture(x=>{
  const claim=nativeHostClaim(x),state=claim.state,m=x.f.admissionInput.manifest,attribution={operationId:state.owner.operationId,authoritySha256:state.owner.authoritySha256};
  const tag=nativeUploadOperationTag({target:m.target,candidateSha256:state.owner.candidateSha256,...attribution});
  const now='2026-12-11T08:30:10.000Z',effect=nativeEffectFixture(x,state.revision,now);
  for(const role of ['candidate','modules']){
   const row=effect.records[role],env=JSON.parse(row.bytes);
   env.result.annotations['workers/tag']=tag;env.result.created_on='2026-12-11T08:30:05.123456Z';
   row.bytes=Buffer.from(JSON.stringify(env));
  }
  const prev=JSON.parse(x.claimInput.records.predecessor.bytes).result,next=JSON.parse(effect.records.candidate.bytes).result;
  const claimInventory=listInventory(m.target,[prev],NOW),effectInventory=listInventory(m.target,[next,prev],now);
  const input={manifest:m,state,packBytes:x.f.packBytes,configBytes:x.f.configBytes,claimRecords:x.claimInput.records,claimInventory,effectRecords:effect.records,effectInventory,candidateVersionId:effect.candidateVersionId,now};
  return fn({x,input,tag,attribution,prev,next});
 });
}
test('native creation attribution binds unique operation tag to exact claimed request and one new inventory row',()=>attributionFixture(({x,input,tag,attribution})=>{
 const q=reviewNativeUploadCreationAttribution(input);
 assert.equal(q.status,'NATIVE_UPLOAD_CREATION_SHAPE_REVIEW_ONLY',q.reason);closed(q);
 assert.equal(q.operationId,input.state.owner.operationId);assert.equal(q.claimId,input.state.armed.claim.claimId);
 assert.equal(q.candidateVersionId,input.candidateVersionId);assert.equal(q.priorCount,1);assert.equal(q.afterCount,2);
 for(const field of ['creationAttributionVerified','providerAuditVerified','exclusiveWriterVerified','sendable','transportAuthenticated','rawEvidenceCustodyVerified'])assert.equal(q[field],false,field);
 const md=reviewedNative({environment:'production',target:input.manifest.target,configBytes:input.configBytes,records:input.claimRecords,now:NOW});
 const u=prepareExactVersionUpload({environment:'production',manifest:input.manifest,configBytes:input.configBytes,packBytes:input.packBytes,observation:md.observation,now:NOW,attribution});
 assert.equal(u.requestSha256,input.state.armed.nativeRequestSha256);assert.deepEqual(JSON.parse(u.bodyBytes).annotations,{'workers/tag':tag});assert.equal(tag.length,74);
 assert.ok(!JSON.stringify(q).includes('synthetic-runtime-managed-value'));
 const other=prepareExactVersionUpload({environment:'production',manifest:input.manifest,configBytes:input.configBytes,packBytes:input.packBytes,observation:md.observation,now:NOW,attribution:{...attribution,operationId:U(78)}});
 assert.notEqual(other.requestSha256,u.requestSha256);
}));
for(const [name,mut] of [
 ['unclaimed upload',({input})=>input.state.armed.claim=null],
 ['claimed native request drift',({input})=>input.state.armed.nativeRequestSha256=H('f')],
 ['preexisting version with exact payload',({input,next,prev})=>{input.claimInventory=listInventory(input.manifest.target,[next,prev],NOW)}],
 ['preexisting correlation tag',({input,tag})=>changeInventory(input.claimInventory,rows=>rows[0].annotations['workers/tag']=tag)],
 ['partial before inventory',({input})=>changeInventory(input.claimInventory,(_r,p)=>p.total_count=101)],
 ['partial after inventory',({input})=>changeInventory(input.effectInventory,(_r,p)=>p.total_count=101)],
 ['additional version',({input,next})=>changeInventory(input.effectInventory,(rows,p)=>{rows.unshift({...next,id:U(91),number:3});p.count++;p.total_count++})],
 ['changed historical version',({input})=>changeInventory(input.effectInventory,rows=>rows[1].annotations['workers/message']='drift')],
 ['duplicate ID',({input})=>changeInventory(input.effectInventory,rows=>rows[1].id=rows[0].id)],
 ['wrong inventory worker',({input})=>input.claimInventory.request.path=input.claimInventory.request.path.replace('/pino-core/','/pino-team-os/')],
 ['inventory outside bracket',({input})=>input.claimInventory.observedAt='2026-12-11T08:30:01.000Z'],
 ['wrong creation time',({input})=>{
   for(const r of ['candidate','modules'])alterNative({records:input.effectRecords},r,v=>v.created_on='2026-12-11T08:29:59.999999Z');
   changeInventory(input.effectInventory,rows=>rows[0].created_on='2026-12-11T08:29:59.999999Z');
 }],
 ['wrong correlation tag',({input})=>{
   for(const r of ['candidate','modules'])alterNative({records:input.effectRecords},r,v=>v.annotations['workers/tag']='other');
   changeInventory(input.effectInventory,rows=>rows[0].annotations['workers/tag']='other');
 }],
 ['candidate raw mismatch',({input})=>changeInventory(input.effectInventory,rows=>rows[0].author_id='different')],
 ['wrong creation origin',({input})=>{
   for(const r of ['candidate','modules'])alterNative({records:input.effectRecords},r,v=>v.annotations['workers/triggered_by']='other');
   changeInventory(input.effectInventory,rows=>rows[0].annotations['workers/triggered_by']='other');
 }],
 ['version number jump',({input})=>{
   for(const r of ['candidate','modules'])alterNative({records:input.effectRecords},r,v=>v.number=4);
   changeInventory(input.effectInventory,rows=>rows[0].number=4);
 }],
 ['duplicate raw inventory key',({input})=>input.claimInventory.bytes=Buffer.from(input.claimInventory.bytes.toString().replace('"count":1','"count":1,"count":1'))]
])test('native creation attribution HOLD: '+name,()=>attributionFixture(x=>{
 mut(x);hold(reviewNativeUploadCreationAttribution(x.input));
}));
test('native creation inventory transport has exact bounded GET aperture only',async()=>{
 const calls=[],t=createNativeReadTransport({githubReadToken:'synthetic-gh-read-token',cloudflareReadToken:'synthetic-cf-read-token',fetchImpl:async(url,init)=>{
  calls.push({url,method:init.method,redirect:init.redirect});
  return new Response('{"synthetic":true}',{status:200,headers:{'content-type':'application/json'}});
 }});
 const request={method:'GET',path:'/accounts/'+BASELINE.accountId+'/workers/workers/'+BASELINE.worker+'/versions',query:{page:1,per_page:100}};
 for(const r of [{...request,method:'POST'},{...request,query:{page:2,per_page:100}},{...request,query:{page:1,per_page:2}},{...request,path:request.path.replace('/pino-core/','/pino-team-os/')}])await assert.rejects(()=>t.readCloudflareUploadInventory(r));
 assert.equal(calls.length,0);
 assert.equal((await t.readCloudflareUploadInventory(request)).toString(),'{"synthetic":true}');
 assert.deepEqual(calls,[{url:'https://api.cloudflare.com/client/v4'+request.path+'?page=1&per_page=100',method:'GET',redirect:'manual'}]);
});


test('collected inventory rejects a preexisting operation tag before claim',async()=>collectedFixture(async x=>{
 const a=await x.arm(),r=nativeMetadataFixture().input.records,target=x.f.admissionInput.manifest.target,owner=a.state.owner;
 const tag=nativeUploadOperationTag({target,candidateSha256:owner.candidateSha256,operationId:owner.operationId,authoritySha256:owner.authoritySha256});
 const v=JSON.parse(r.predecessor.bytes).result;const existing={...v,id:U(96),number:2,annotations:{...v.annotations,'workers/tag':tag}};
 x.set(r,{claim:true,inventory:listInventory(target,[existing,v],NOW)});
 hold(await x.j.claim({...x.armInput,claimId:U(87),expectedRevision:a.state.revision}));
 assert.equal(x.k.read().state.armed.claim,null);
}));
test('collected inventory refuses incomplete claim list before final deployment bracket',async()=>collectedFixture(async x=>{
 const a=await x.arm(),r=nativeMetadataFixture().input.records,target=x.f.admissionInput.manifest.target;
 const v=JSON.parse(r.predecessor.bytes).result,inventory=listInventory(target,[v],NOW);changeInventory(inventory,(_r,p)=>p.total_count=101);
 x.set(r,{claim:true,inventory});hold(await x.j.claim({...x.armInput,claimId:U(87),expectedRevision:a.state.revision}));
 assert.equal(x.count(),6);assert.equal(x.k.read().state.armed.claim,null);
}));
test('collected inventory denial at claim persists provider STOP before final bracket',async()=>collectedFixture(async x=>{
 const a=await x.arm();x.set(nativeMetadataFixture().input.records,{claim:true,denyAt:5});
 const q=await x.j.claim({...x.armInput,claimId:U(87),expectedRevision:a.state.revision});
 assert.equal(q.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',q.reason);assert.equal(x.count(),6);assert.equal(q.state.armed.claim,null);
 assert.equal(x.k.read().history.at(-1).details.reason,'PROVIDER_STOP');
}));
test('collected inventory exact payload but wrong creation tag is UNKNOWN',async()=>collectedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a),e=x.effect(c);
 for(const role of ['candidate','modules'])alterNative(e,role,v=>v.annotations['workers/tag']='preexisting-other-operation');
 x.set(e.records,{effect:true});
 const q=await x.j.reconcileApplied({candidateVersionId:e.candidateVersionId,expectedRevision:c.state.revision});
 assert.equal(q.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',q.reason);assert.equal(q.state.phase,'RECONCILING');assert.equal(q.state.steps.length,0);
}));
test('collected inventory multiple new versions cannot reconcile and no claim can be replayed',async()=>collectedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a),e=x.effect(c),target=x.f.admissionInput.manifest.target;
 const v=JSON.parse(e.records.predecessor.bytes).result,n=JSON.parse(e.records.candidate.bytes).result;
 const extra={...n,id:U(96),number:n.number+1,annotations:{...n.annotations,'workers/tag':'other'}};
 x.set(e.records,{effect:true,inventory:listInventory(target,[extra,n,v],e.now)});
 const q=await x.j.reconcileApplied({candidateVersionId:e.candidateVersionId,expectedRevision:c.state.revision});
 assert.equal(q.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',q.reason);assert.equal(q.state.steps.length,0);
 const before=x.calls.length;hold(await x.j.claim({...x.armInput,claimId:U(88),expectedRevision:q.state.revision}));assert.equal(x.calls.length,before);
}));
test('collected inventory durable replay rejects missing claim snapshot even after APPLIED',async()=>collectedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a),e=x.effect(c);x.set(e.records,{effect:true});
 const q=await x.j.reconcileApplied({candidateVersionId:e.candidateVersionId,expectedRevision:c.state.revision});
 assert.equal(q.status,'STRICT_SYNTHETIC_COMMITTED',q.reason);
 const r=x.k.read(),id=r.history.find(e=>e.details.kind==='CLAIM').details.rawEvidenceId;
 const db=new DatabaseSync(join(x.h.descriptor.directory,'control.sqlite'));try{assert.equal(db.prepare('DELETE FROM raw_evidence WHERE id=?').run(id).changes,1);}finally{db.close();}
 const attached=x.make(x.h.descriptor),j=attached.open();try{hold(j.read());}finally{j.close();attached.detach();}
}));


function historicalInventoryVariant(fn){
 return attributionFixture(({input})=>{
  alterNative({records:input.claimRecords},'predecessor',v=>v.number=2);
  alterNative({records:input.effectRecords},'predecessor',v=>v.number=2);
  for(const role of ['candidate','modules'])alterNative({records:input.effectRecords},role,v=>v.number=3);
  const prior=JSON.parse(input.claimRecords.predecessor.bytes).result,n=JSON.parse(input.effectRecords.candidate.bytes).result;
  const old={...prior,id:U(96),number:1,author_email:'historical-synthetic@example.invalid'};
  input.claimInventory=listInventory(input.manifest.target,[prior,old],NOW);
  input.effectInventory=listInventory(input.manifest.target,[n,prior,old],input.now);
  return fn(input);
 });
}
test('native creation inventory permits observed historical author email variant without emitting values',()=>historicalInventoryVariant(input=>{
 const q=reviewNativeUploadCreationAttribution(input);assert.equal(q.status,'NATIVE_UPLOAD_CREATION_SHAPE_REVIEW_ONLY',q.reason);closed(q);
 assert.equal(q.priorCount,2);assert.equal(q.afterCount,3);assert.ok(!JSON.stringify(q).includes('historical-synthetic'));
}));
for(const [name,mut] of [
 ['historical author drift',input=>changeInventory(input.effectInventory,rows=>rows[2].author_email='different-synthetic@example.invalid')],
 ['invalid historical author field',input=>{changeInventory(input.claimInventory,rows=>rows[1].author_email={invalid:true});changeInventory(input.effectInventory,rows=>rows[2].author_email={invalid:true});}],
 ['unknown historical field',input=>{changeInventory(input.claimInventory,rows=>rows[1].unsupported=true);changeInventory(input.effectInventory,rows=>rows[2].unsupported=true);}]
])test('native creation inventory HOLD: '+name,()=>historicalInventoryVariant(input=>{mut(input);hold(reviewNativeUploadCreationAttribution(input));}));


import {reviewNativeUploadAuditAttribution} from './core-cd-v2-native-metadata.mjs';
import {nativeUploadAuditRequest,createNativeAuditReadTransport} from './core-cd-v2-native-read.mjs';
function auditAttributionFixture(fn){return attributionFixture(({input,next,attribution})=>fn(buildAuditFixture(input,next,attribution)));}
function buildAuditFixture(input,next,attribution){
  const md=reviewedNative({environment:'production',target:input.manifest.target,configBytes:input.configBytes,records:input.claimRecords,now:NOW});
  const u=prepareExactVersionUpload({environment:'production',manifest:input.manifest,packBytes:input.packBytes,configBytes:input.configBytes,observation:md.observation,now:NOW,attribution});
  const {owner,armed}=input.state;
  const broker={kind:'PINO_SYNTHETIC_BROKER_IDENTITY_V1',actorId:'04a82c1e79b64d0fa315c6e2f904bd87',tokenId:'1f95c38d7b204a6e83d19f2c647ab501'};
  const receipt={kind:'PINO_SYNTHETIC_UPLOAD_RESPONSE_RECEIPT_V1',operationId:owner.operationId,claimId:armed.claim.claimId,authoritySha256:owner.authoritySha256,candidateSha256:owner.candidateSha256,nativeRequestSha256:armed.nativeRequestSha256,bodySha256:u.request.bodySha256,sentAt:'2026-12-11T08:30:01.000Z',receivedAt:'2026-12-11T08:30:06.000Z',cfRayId:'a1'.repeat(8),responseVersionId:input.candidateVersionId,statusCode:200};
  const event={id:U(95),account:{id:BASELINE.accountId,name:'synthetic-account'},action:{description:'Create Worker Version',type:'create',result:'success',time:'2026-12-11T08:30:03.000Z'},actor:{context:'api_token',type:'account',id:broker.actorId,ip_address:'192.0.2.1',token:{id:broker.tokenId,name:'synthetic-private-token-name'}},raw:{cf_ray_id:receipt.cfRayId,method:'POST',status_code:200,uri:u.request.path+'?deploy=false',user_agent:'synthetic-broker'},resource:{id:input.manifest.target.worker,product:'workers',scope:'accounts',type:'scripts.versions',response:{id:input.candidateVersionId,number:next.number,metadata:{author_email:'synthetic-audit@example.invalid',author_id:next.author_id,created_on:next.created_on,modified_on:next.created_on,source:next.source},resources:{bindings:[],script:{etag:'synthetic-etag',last_deployed_from:'synthetic'},script_runtime:{compatibility_date:next.compatibility_date,usage_model:next.usage_model}}}}};
  const other={id:U(96),account:{id:BASELINE.accountId,name:'synthetic-account'},action:{time:'2026-12-11T08:30:02.000Z'},raw:{method:'POST',uri:'/accounts/'+BASELINE.accountId+'/workers/scripts/other-worker/versions',cf_ray_id:'c1'.repeat(8)},resource:{id:'other-worker',product:'workers'}};
  const req=nativeUploadAuditRequest({claimedAt:armed.claim.claimedAt,receivedAt:receipt.receivedAt});
  const auditRecord={request:req,observedAt:input.now,bytes:Buffer.from(JSON.stringify({success:true,errors:[],result:[other,event],result_info:{count:2}}))};
  return {creationInput:input,syntheticReceipt:receipt,syntheticBroker:broker,auditRecord};
}
function mutateAudit(x,fn){const e=JSON.parse(x.auditRecord.bytes);fn(e,e.result.at(-1));x.auditRecord.bytes=Buffer.from(JSON.stringify(e));}
test('native upload audit correlates exact claimed request, Ray, broker identity and unique creation evidence without authority',()=>auditAttributionFixture(x=>{
 const q=reviewNativeUploadAuditAttribution(x);assert.equal(q.status,'NATIVE_UPLOAD_AUDIT_SHAPE_REVIEW_ONLY',q.reason);closed(q);assert.equal(q.uriQueryRecorded,true);assert.equal(q.requestBodyRecorded,false);
 for(const k of ['providerAuditVerified','sendReceiptAuthenticated','exclusiveWriterVerified','creationAttributionVerified','transportAuthenticated','rawEvidenceCustodyVerified','sendable'])assert.equal(q[k],false,k);
 assert.equal(q.candidateVersionId,x.creationInput.candidateVersionId);assert.match(q.evidenceSha256,/^[0-9a-f]{64}$/);
 for(const text of ['synthetic-audit@example.invalid','synthetic-private-token-name','192.0.2.1',x.syntheticBroker.tokenId,x.syntheticReceipt.cfRayId])assert.ok(!JSON.stringify(q).includes(text));
 mutateAudit(x,(_e,a)=>a.raw.uri=a.raw.uri.split('?')[0]);
 const pathOnly=reviewNativeUploadAuditAttribution(x);assert.equal(pathOnly.status,'NATIVE_UPLOAD_AUDIT_SHAPE_REVIEW_ONLY',pathOnly.reason);assert.equal(pathOnly.uriQueryRecorded,false);assert.equal(pathOnly.providerAuditVerified,false);assert.notEqual(pathOnly.evidenceSha256,q.evidenceSha256);
}));
for(const [name,mut] of [
 ['missing receipt',x=>delete x.syntheticReceipt],
 ['unbound body digest',x=>x.syntheticReceipt.bodySha256=H('f')],
 ['wrong claim',x=>x.syntheticReceipt.claimId=U(98)],
 ['wrong authority',x=>x.syntheticReceipt.authoritySha256=H('f')],
 ['wrong response UUID',x=>x.syntheticReceipt.responseVersionId=U(98)],
 ['receipt before claim',x=>x.syntheticReceipt.sentAt='2026-12-11T08:29:59.000Z'],
 ['receipt after observation',x=>x.syntheticReceipt.receivedAt='2026-12-11T08:30:11.000Z'],
 ['wrong audit Ray',x=>mutateAudit(x,(_e,a)=>a.raw.cf_ray_id='de'.repeat(8))],
 ['wrong audit token',x=>mutateAudit(x,(_e,a)=>a.actor.token.id='d'.repeat(32))],
 ['wrong audit actor',x=>mutateAudit(x,(_e,a)=>a.actor.id='e'.repeat(32))],
 ['flat token alias',x=>mutateAudit(x,(_e,a)=>{a.actor.token_id=a.actor.token.id;delete a.actor.token;})],
 ['legacy upload URI',x=>mutateAudit(x,(_e,a)=>a.raw.uri=a.raw.uri.replace('/workers/workers/','/workers/scripts/'))],
 ['wrong deploy query',x=>mutateAudit(x,(_e,a)=>a.raw.uri=a.raw.uri.replace('deploy=false','deploy=true'))],
 ['wrong response version',x=>mutateAudit(x,(_e,a)=>a.resource.response.id=U(98))],
 ['wrong response number',x=>mutateAudit(x,(_e,a)=>a.resource.response.number++)],
 ['wrong version metadata author',x=>mutateAudit(x,(_e,a)=>a.resource.response.metadata.author_id='wrong')],
 ['wrong runtime',x=>mutateAudit(x,(_e,a)=>a.resource.response.resources.script_runtime.usage_model='other')],
 ['action before send',x=>mutateAudit(x,(_e,a)=>a.action.time='2026-12-11T08:30:00.500Z')],
 ['action after creation',x=>mutateAudit(x,(_e,a)=>a.action.time='2026-12-11T08:30:05.999Z')],
 ['wrong action result',x=>mutateAudit(x,(_e,a)=>a.action.result='failure')],
 ['wrong HTTP status',x=>mutateAudit(x,(_e,a)=>a.raw.status_code=201)],
 ['partial cursor',x=>mutateAudit(x,e=>e.result_info.cursor='next-page')],
 ['duplicate audit event',x=>mutateAudit(x,(e,a)=>{e.result.push({...a,id:U(97)});e.result_info.count++;})],
 ['duplicate audit identity',x=>mutateAudit(x,(e,a)=>{e.result.push(a);e.result_info.count++;})],
 ['duplicate Ray on unrelated event',x=>mutateAudit(x,(e,a)=>e.result[0].raw.cf_ray_id=a.raw.cf_ray_id)],
 ['concurrent Core deployment POST',x=>mutateAudit(x,(e,a)=>e.result[0].raw.uri=a.raw.uri.split('?')[0].replace('/versions','/deployments'))],
 ['full page without cursor is not complete',x=>mutateAudit(x,e=>{const other=e.result[0];e.result=[...Array.from({length:99},(_,i)=>({...other,id:U(100+i)})),e.result[1]];e.result_info.count=100;})],
 ['empty audit',x=>mutateAudit(x,e=>{e.result=[];e.result_info.count=0;})],
 ['incomplete count',x=>mutateAudit(x,e=>e.result_info.count=3)],
 ['wrong audit account',x=>mutateAudit(x,(_e,a)=>a.account.id='f'.repeat(32))],
 ['wrong query scope',x=>x.auditRecord.request.query.raw_uri=['other']],
 ['stale audit observation',x=>x.auditRecord.observedAt=NOW],
 ['duplicate raw key',x=>x.auditRecord.bytes=Buffer.from(x.auditRecord.bytes.toString().replace('"count":2','"count":2,"count":2'))]
])test('native upload audit HOLD: '+name,()=>auditAttributionFixture(x=>{mut(x);hold(reviewNativeUploadAuditAttribution(x));}));
test('native upload audit GET transport accepts only exact bounded account/time query',async()=>{
 const calls=[],t=createNativeAuditReadTransport({cloudflareAuditReadToken:'synthetic-audit-read-token',fetchImpl:async(url,init)=>{
  const u=new URL(url);calls.push({origin:u.origin,path:u.pathname,query:Object.fromEntries(u.searchParams),method:init.method,redirect:init.redirect});assert.equal(init.headers.Authorization,'Bearer synthetic-audit-read-token');
  return new Response('{"success":true}',{status:200,headers:{'content-type':'application/json'}});
 }});
 const req=nativeUploadAuditRequest({claimedAt:NOW,receivedAt:'2026-12-11T08:30:06.000Z'});
 for(const r of [{...req,method:'POST'},{...req,path:req.path.replace('/logs/audit','/audit_logs')},{...req,query:{...req.query,cursor:'next'}},{...req,query:{...req.query,limit:101}},{...req,query:{...req.query,raw_method:['GET']}},{...req,query:{...req.query,before:'2026-12-11T08:33:00.000Z'}}])await assert.rejects(()=>t.readCloudflareUploadAudit(r));
 assert.equal(calls.length,0);assert.equal((await t.readCloudflareUploadAudit(req)).toString(),'{"success":true}');
 assert.deepEqual(calls,[{origin:'https://api.cloudflare.com',path:'/client/v4'+req.path,query:{since:NOW,before:req.query.before,raw_method:'POST',limit:'100',direction:'asc'},method:'GET',redirect:'manual'}]);
});
test('native upload audit transport stops on denial without retry or redirect',async()=>{
 const req=nativeUploadAuditRequest({claimedAt:NOW,receivedAt:'2026-12-11T08:30:06.000Z'});
 for(const status of [403,429,302,500]){
  let n=0;const t=createNativeAuditReadTransport({cloudflareAuditReadToken:'synthetic-audit-read-token',fetchImpl:async()=>{n++;return new Response('',{status,headers:{location:'https://example.invalid'}});}});
  await assert.rejects(()=>t.readCloudflareUploadAudit(req),/NATIVE_AUDIT_GET_NOT_200/);assert.equal(n,1);
 }
});


import {createSyntheticAuditedNativeUploadHost} from './core-cd-v2-strict-host.mjs';
const auditedFixture=fn=>collectedFixture(fn,{audited:true});
async function recordAudited(x,c){
 const f=x.setupAudit(c);
 const r=await x.j.recordResponse({expectedRevision:c.state.revision});
 assert.equal(r.status,'STRICT_SYNTHETIC_COMMITTED',r.reason);closed(r);
 assert.match(r.state.armed.claim.responseReceiptSha256,/^[0-9a-f]{64}$/);
 return {r,f};
}
async function applyAudited(x,r,f,j=x.j){
 const e=f.creationInput;
 x.setTime(e.now);x.set(e.effectRecords,{effect:true});
 return j.reconcileApplied({candidateVersionId:e.candidateVersionId,expectedRevision:r.state.revision});
}
test('audited host persists response before audit and rederives both on restart, rejecting replay and downgrade',async()=>auditedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a);
 hold(await x.j.recordResponse({expectedRevision:c.state.revision,syntheticReceipt:{}}));assert.equal(x.receiptCalls(),0);
 const {r,f}=await recordAudited(x,c);assert.equal(x.receiptCalls(),1);assert.equal(x.auditCalls(),0);
 const response=x.k.read();assert.equal(response.history.at(-1).details.kind,'RESPONSE');
 assert.equal(response.history.at(-1).details.responseReceiptSha256,r.state.armed.claim.responseReceiptSha256);
 hold(await x.k.recordResponse({expectedRevision:r.state.revision}));assert.equal(x.receiptCalls(),1);
 const d=x.h.descriptor;
 assert.equal(d.kind,'PINO_SYNTHETIC_AUDIT_CUSTODY_V3');assert.match(d.brokerSha256,/^[a-f0-9]{64}$/);
 assert.throws(()=>x.make(d,{...f.syntheticBroker,tokenId:'d'.repeat(32)}),/SYNTHETIC_RESTART_ARTIFACT_DRIFT/);
 assert.throws(()=>x.downgrade(d),/SYNTHETIC_RESTART_DESCRIPTOR/);
 const {brokerSha256,checkpointId,...old}=d;
 assert.throws(()=>x.downgrade({...old,kind:'PINO_SYNTHETIC_CREATION_CUSTODY_V2'}),/SYNTHETIC_RESTART_IDENTITY_OR_KEY_DRIFT/);
 const attached=x.make(d),j=attached.open();
 try{
  assert.deepEqual(j.read().state,r.state);
  const q=await applyAudited(x,r,f,j);assert.equal(q.status,'STRICT_SYNTHETIC_COMMITTED',q.reason);closed(q);
  const history=x.k.read();assert.equal(history.state.steps[0].result,'APPLIED');assert.match(history.history.at(-1).details.auditEvidenceSha256,/^[a-f0-9]{64}$/);
  assert.equal(x.auditCalls(),1);assert.equal(x.receiptCalls(),1);
  for(const [label,secret] of [['ray',f.syntheticReceipt.cfRayId],['token',f.syntheticBroker.tokenId],['actor',f.syntheticBroker.actorId],['email','synthetic-audit@example.invalid'],['token-name','synthetic-private-token-name']])assert.ok(!JSON.stringify(history).includes(secret),'raw '+label+' in sanitized journal');
 }finally{j.close();attached.detach();}
 const attached2=x.make(d),j2=attached2.open();try{assert.equal(j2.read().state.steps[0].result,'APPLIED');assert.equal(x.auditCalls(),1);}finally{j2.close();attached2.detach();}
}));
test('audited host refuses APPLIED before durable receipt without any provider read',async()=>auditedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a),e=x.effect(c),n=x.calls.length;
 const r=await x.j.reconcileApplied({candidateVersionId:e.candidateVersionId,expectedRevision:c.state.revision});
 assert.equal(r.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',r.reason);assert.equal(r.state.phase,'RECONCILING');assert.equal(x.calls.length,n);assert.equal(x.auditCalls(),0);
}));
test('audited host lost receipt read leaves UNKNOWN; later verified receipt can reconcile without claim retry',async()=>auditedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a),f=x.setupAudit(c);
 x.setReceiptLost(true);const lost=await x.j.recordResponse({expectedRevision:c.state.revision});assert.equal(lost.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',lost.reason);assert.equal(lost.state.armed.claim.claimId,c.state.armed.claim.claimId);
 assert.equal(x.k.read().history.at(-1).details.reason,'LOST_SEND_ACK');x.setReceiptLost(false);
 const r=await x.k.recordResponse({expectedRevision:lost.state.revision});assert.equal(r.status,'STRICT_SYNTHETIC_COMMITTED',r.reason);
 const q=await applyAudited(x,r,f);assert.equal(q.status,'STRICT_SYNTHETIC_COMMITTED',q.reason);
 assert.equal(x.k.read().history.filter(v=>v.details.kind==='CLAIM').length,1);
}));
test('audited host receipt body mismatch cannot commit a response event',async()=>auditedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a),f=x.setupAudit(c);
 f.syntheticReceipt.bodySha256=H('f');hold(await x.j.recordResponse({expectedRevision:c.state.revision}));assert.equal(x.k.read().state.revision,c.state.revision);assert.equal(x.auditCalls(),0);
}));
test('audited host candidate UUID disagreement leaves UNKNOWN without audit or metadata GET',async()=>auditedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a),{r}=await recordAudited(x,c),n=x.calls.length;
 const q=await x.j.reconcileApplied({candidateVersionId:U(98),expectedRevision:r.state.revision});
 assert.equal(q.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',q.reason);assert.equal(x.calls.length,n);assert.equal(x.auditCalls(),0);
}));
test('audited host ambiguous audit evidence is UNKNOWN and never releases or repeats the claim',async()=>auditedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a),{r,f}=await recordAudited(x,c);
 mutateAudit(f,(_e,a)=>a.raw.cf_ray_id='de'.repeat(8));
 const q=await applyAudited(x,r,f);assert.equal(q.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',q.reason);assert.equal(q.state.steps.length,0);assert.equal(x.auditCalls(),1);
 const n=x.calls.length;hold(await x.j.claim({...x.armInput,claimId:U(88),expectedRevision:q.state.revision}));assert.equal(x.calls.length,n);
}));
test('audited host audit provider STOP is durable and prevents later audit or metadata reads',async()=>auditedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a),{r,f}=await recordAudited(x,c);x.setAuditDenied(true);
 const q=await applyAudited(x,r,f);assert.equal(q.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',q.reason);assert.equal(x.k.read().history.at(-1).details.reason,'PROVIDER_STOP');
 const n=x.calls.length,attached=x.make(x.h.descriptor),j=attached.open();
 try{hold(await j.reconcileApplied({candidateVersionId:f.creationInput.candidateVersionId,expectedRevision:q.state.revision}));assert.equal(x.auditCalls(),1);assert.equal(x.calls.length,n);}finally{j.close();attached.detach();}
}));
test('audited host pre-ARM provider denial durably STOPs even after restart',async()=>auditedFixture(async x=>{
 x.set(nativeMetadataFixture().input.records,{denyAt:0});
 const q=await x.j.arm(x.armInput);assert.equal(q.status,'STRICT_SYNTHETIC_UNKNOWN_HOLD',q.reason);assert.equal(q.state.phase,'STOPPED');assert.equal(x.count(),1);
 const n=x.calls.length,attached=x.make(x.h.descriptor),j=attached.open();
 try{assert.equal(j.read().state.phase,'STOPPED');hold(await j.arm({...x.armInput,expectedRevision:q.state.revision}));assert.equal(x.calls.length,n);}finally{j.close();attached.detach();}
}));
test('audited host fails replay if encrypted durable response snapshot disappears after APPLIED',async()=>auditedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a),{r,f}=await recordAudited(x,c);const q=await applyAudited(x,r,f);assert.equal(q.status,'STRICT_SYNTHETIC_COMMITTED',q.reason);
 const id=x.k.read().history.find(e=>e.details.kind==='RESPONSE').details.rawEvidenceId;
 const db=new DatabaseSync(join(x.h.descriptor.directory,'control.sqlite'));try{assert.equal(db.prepare('DELETE FROM raw_evidence WHERE id=?').run(id).changes,1);}finally{db.close();}
 const attached=x.make(x.h.descriptor),j=attached.open();try{hold(j.read());}finally{j.close();attached.detach();}
}));
test('audited host fails replay if encrypted combined effect/audit snapshot disappears after APPLIED',async()=>auditedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a),{r,f}=await recordAudited(x,c);const q=await applyAudited(x,r,f);assert.equal(q.status,'STRICT_SYNTHETIC_COMMITTED',q.reason);
 const id=x.k.read().history.at(-1).details.rawEvidenceId;
 const db=new DatabaseSync(join(x.h.descriptor.directory,'control.sqlite'));try{assert.equal(db.prepare('DELETE FROM raw_evidence WHERE id=?').run(id).changes,1);}finally{db.close();}
 const attached=x.make(x.h.descriptor),j=attached.open();try{hold(j.read());}finally{j.close();attached.detach();}
}));


import {createSyntheticMonotonicCheckpoint} from './core-cd-v2-local-journal.mjs';
test('audited host detects a valid whole journal head rollback against separate monotonic checkpoint',async()=>auditedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a),path=join(x.h.descriptor.directory,'control.sqlite'),db=new DatabaseSync(path);
 let before;try{before=db.prepare('SELECT revision,body,digest,chain FROM head WHERE slot=1').get();}finally{db.close();}
 const {r}=await recordAudited(x,c);
 const restore=new DatabaseSync(path);try{
  restore.exec('BEGIN IMMEDIATE');restore.prepare('DELETE FROM events WHERE revision>?').run(before.revision);
  restore.prepare('UPDATE head SET revision=?,body=?,digest=?,chain=? WHERE slot=1').run(before.revision,before.body,before.digest,before.chain);restore.exec('COMMIT');
 }finally{restore.close();}
 const n=x.calls.length;hold(x.k.read());hold(await x.j.recordResponse({expectedRevision:c.state.revision}));assert.equal(x.calls.length,n);assert.equal(x.anchor.read().head.revision,r.state.revision);
}));
test('audited host local commit without external checkpoint acknowledgement is HOLD on reattachment',async()=>auditedFixture(async x=>{
 const a=await x.arm(),c=await x.claim(a);x.setupAudit(c);x.setCheckpointFailed(true);
 const q=await x.j.recordResponse({expectedRevision:c.state.revision});hold(q);assert.equal(x.anchor.read().head.revision,c.state.revision);
 x.setCheckpointFailed(false);const attached=x.make(x.h.descriptor),j=attached.open();try{hold(j.read());const n=x.calls.length;hold(await j.recordResponse({expectedRevision:c.state.revision+1}));assert.equal(x.calls.length,n);}finally{j.close();attached.detach();}
}));
test('audited host independently latched STOP survives external checkpoint reattachment',async()=>auditedFixture(async x=>{
 const attachedAnchor=createSyntheticMonotonicCheckpoint({fixtureKey:x.anchorKey,descriptor:x.anchor.descriptor});
 try{
  const p=attachedAnchor.read();assert.equal(p.providerStop,false);assert.equal(attachedAnchor.latchStop({journalIdentitySha256:p.head.journalIdentitySha256}).providerStop,true);
  hold(await x.j.arm(x.armInput));assert.equal(x.calls.length,0);
  const attached=x.make(x.h.descriptor,undefined,attachedAnchor),j=attached.open();try{assert.equal(j.read().syntheticProviderStop,true);hold(await j.arm(x.armInput));assert.equal(x.calls.length,0);}finally{j.close();attached.detach();}
  const q=attachedAnchor.read();hold(attachedAnchor.advance({previous:q.head,next:{...q.head,revision:q.head.revision-1}}));assert.equal(x.anchor.read().providerStop,true);
 }finally{attachedAnchor.detach();}
}));

import {m4BootstrapScope,reviewM4BootstrapPlan,reviewM4BootstrapReadback} from './core-cd-v2-m4-bootstrap.mjs';
function bootstrapFixture(){
 const scope=m4BootstrapScope(),scopeSha256=hashCanonical(scope);
 const decision={kind:'PINO_CORE_CD_V2_M4_BOOTSTRAP_DECISION_V1',operationId:U(120),sourceSha:S(),controlSha:S('b'),scopeSha256,issuedAt:'2026-12-11T08:00:00.000Z',expiresAt:END};
 const inventory={accountId:scope.accountId,name:scope.name,observedAt:NOW,workers:{complete:true,count:34,matched:0,jurisdiction:null},d1:{complete:true,count:0,matched:0,jurisdiction:null},r2:{complete:true,count:18,matched:0,jurisdiction:'default'},servingPinsSha256:H('f')};
 const proofDigests={nativeInventory:hashCanonical(inventory),bootstrapIdentity:H('a'),cleanupIdentity:H('b'),protectedEnvironment:H('c'),window:H('d'),writerClosure:H('e'),servingPins:H('f')};
 const custody={bootstrapIdentitySha256:proofDigests.bootstrapIdentity,cleanupIdentitySha256:proofDigests.cleanupIdentity,writerClosureSha256:proofDigests.writerClosure,protectedEnvironmentSha256:proofDigests.protectedEnvironment,windowSha256:proofDigests.window,runtimeWriterProvisioned:false,providerStop:false,existingCredentialsChanged:false};
 const machine={kind:'PINO_CORE_CD_V2_M4_BOOTSTRAP_MACHINE_V1',repository:scope.repository,environment:scope.environment,runId:123,attempt:1,operationId:decision.operationId,sourceSha:decision.sourceSha,controlSha:decision.controlSha,decisionSha256:hashCanonical(decision),scopeSha256,proofSetSha256:hashCanonical(proofDigests),custodySha256:hashCanonical(custody),issuedAt:'2026-12-11T08:29:00.000Z',expiresAt:END,humanReviewDisposition:'N/A_BY_SOLO_FOUNDER'};
 return {decision,machine,inventory,custody,proofDigests,now:NOW};
}
function bootstrapReadbackFixture(){
 const planInput=bootstrapFixture(),reviewed=reviewM4BootstrapPlan(planInput),scope=m4BootstrapScope();
 return {planInput,now:NOW,readback:{kind:'PINO_CORE_CD_V2_M4_BOOTSTRAP_SYNTHETIC_READBACK_V1',accountId:scope.accountId,name:scope.name,observedAt:NOW,machineSha256:reviewed.machineSha256,worker:{id:'1'.repeat(32),name:scope.name,deployed:false,versionCount:0,workersDev:false,previews:false,routeCount:0,domainCount:0,scheduleCount:0,bindingCount:0},d1:{id:U(121),name:scope.name,userTableCount:0,existingAlias:false},r2:{name:scope.name,jurisdiction:'default',objectCount:0,managedDomainEnabled:false,customDomainCount:0,existingAlias:false},servingBeforeSha256:H('f'),servingAfterSha256:H('f'),createdByOperation:true,providerStop:false}};
}
const bootstrapClosed=r=>{closed(r);for(const k of ['sendable','effectAuthorized','hostedAdmissionVerified','cleanupAuthorized'])assert.equal(r[k],false,k);};
test('M4 empty bootstrap shape review pins exact three one-attempt creates, never grants authority',()=>{
 const r=reviewM4BootstrapPlan(bootstrapFixture());assert.equal(r.status,'M4_BOOTSTRAP_SHAPE_REVIEW_ONLY',r.reason);bootstrapClosed(r);
 assert.deepEqual(r.scope.effects.map(e=>[e.resource,e.method,e.maxAttempts]),[['worker','POST',1],['d1','POST',1],['r2','POST',1]]);
 assert.deepEqual(r.scope.effects[0].body.subdomain,{enabled:false,previews_enabled:false});
 assert.equal(r.scope.runtimeUpload,false);assert.equal(r.scope.credentialMutation,false);assert.equal(r.scope.existingResourceMutation,false);
});
for(const [n,mut] of [
 ['scope drift',x=>x.decision.scopeSha256=H('a')],
 ['expired approval',x=>x.now=END],
 ['invalid timestamp',x=>x.decision.issuedAt='2026-02-30T00:00:00.000Z'],
 ['wrong run attempt',x=>x.machine.attempt=2],
 ['wrong environment',x=>x.machine.environment='production'],
 ['wrong actor record',x=>x.machine.humanReviewDisposition='PASS'],
 ['wrong source',x=>x.machine.sourceSha=S('f')],
 ['missing cleanup proof',x=>delete x.proofDigests.cleanupIdentity],
 ['provider STOP',x=>x.custody.providerStop=true],
 ['runtime writer already provisioned',x=>x.custody.runtimeWriterProvisioned=true],
 ['credential change',x=>x.custody.existingCredentialsChanged=true],
 ['incomplete inventory',x=>x.inventory.workers.complete=false],
 ['preexisting worker',x=>x.inventory.workers.matched=1],
 ['preexisting D1',x=>x.inventory.d1.matched=1],
 ['preexisting R2',x=>x.inventory.r2.matched=1],
 ['stale census',x=>x.inventory.observedAt='2026-12-11T08:27:00.000Z'],
 ['wrong jurisdiction',x=>x.inventory.r2.jurisdiction='eu'],
 ['extra effect',x=>x.decision.extraEffect='UPLOAD'],
 ['inventory digest mismatch',x=>x.inventory.workers.count=35]
])test('M4 bootstrap HOLD: '+n,()=>{const x=bootstrapFixture();mut(x);const r=reviewM4BootstrapPlan(x);hold(r);bootstrapClosed(r);});
test('M4 private empty readback shape matches exact assigned identities without cleanup authority',()=>{
 const r=reviewM4BootstrapReadback(bootstrapReadbackFixture());assert.equal(r.status,'M4_BOOTSTRAP_READBACK_SHAPE_REVIEW_ONLY',r.reason);bootstrapClosed(r);assert.match(r.resourceIdentitySha256,/^[a-f0-9]{64}$/);
});
for(const [n,mut] of [
 ['unproven origin',x=>x.readback.createdByOperation=false],
 ['provider STOP',x=>x.readback.providerStop=true],
 ['serving drift',x=>x.readback.servingAfterSha256=H('a')],
 ['public workers.dev',x=>x.readback.worker.workersDev=true],
 ['preview',x=>x.readback.worker.previews=true],
 ['deployed',x=>x.readback.worker.deployed=true],
 ['version',x=>x.readback.worker.versionCount=1],
 ['binding',x=>x.readback.worker.bindingCount=1],
 ['route',x=>x.readback.worker.routeCount=1],
 ['D1 alias',x=>x.readback.d1.id=BASELINE.d1.id],
 ['nonempty D1',x=>x.readback.d1.userTableCount=1],
 ['public R2',x=>x.readback.r2.managedDomainEnabled=true],
 ['custom R2 domain',x=>x.readback.r2.customDomainCount=1],
 ['nonempty R2',x=>x.readback.r2.objectCount=1],
 ['wrong machine record',x=>x.readback.machineSha256=H('a')],
 ['forged before and after pins',x=>{x.readback.servingBeforeSha256=H('a');x.readback.servingAfterSha256=H('a');}],
 ['forged plan decision',x=>x.planInput.decision.sourceSha=S('f')],
 ['expired machine',x=>x.now=END],
 ['unknown create outcome',x=>delete x.readback.worker]
])test('M4 readback HOLD: '+n,()=>{const x=bootstrapReadbackFixture();mut(x);const r=reviewM4BootstrapReadback(x);hold(r);bootstrapClosed(r);});
