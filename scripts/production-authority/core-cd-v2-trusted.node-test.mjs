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
 const x=fixture();for(const target of ['STAGING','NON_SERVING_PRODUCTION']){const r=prepareNoRebuildModuleParts({manifest:x.manifest,packBytes:x.packBytes,target});assert.equal(r.status,'MODULE_PARTS_ONLY_NOT_SENDABLE');closed(r);assert.equal(r.sendable,false);assert.equal(r.metadataQualified,false);assert.deepEqual(r.parts.map(x=>[x.name,hashBytes(x.bytes)]),x.manifest.artifact.modules.map(x=>[x.name,x.sha256]));assert.ok(r.path.endsWith(target==='STAGING'?'/pino-core-staging/versions':'/pino-core/versions'));}
 hold(prepareNoRebuildModuleParts({manifest:x.manifest,packBytes:Buffer.concat([x.packBytes,Buffer.from(' ')]),target:'STAGING'}));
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
