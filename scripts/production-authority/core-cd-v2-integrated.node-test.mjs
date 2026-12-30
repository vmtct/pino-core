import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {EventEmitter} from 'node:events';
import {readFileSync,readdirSync} from 'node:fs';
import {buildWorkflowInventory,reviewCoordinatedTransition,WRITER_LOCK_DOMAIN,EXTERNAL_WRITER_DOMAINS} from './core-cd-v2-writers.mjs';
import {buildRuntimePack,parseRuntimePack,reviewRuntimeArtifact,reviewNonServingRuntimeBytes} from './core-cd-v2-artifact.mjs';
import {BASELINE} from './core-cd-v2-baseline.mjs';
import {hashCanonical,hashBytes,canonicalJson,noAuthority} from './core-cd-v2-canonical.mjs';
const read=p=>readFileSync(new URL('../../'+p,import.meta.url));
const S=(s='a')=>s.repeat(40), H=(s='a')=>s.repeat(64);
const U=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const closed=r=>Object.entries(noAuthority).forEach(([k,v])=>assert.equal(r[k],v,k));
const hold=r=>{assert.equal(r.status,'HOLD');closed(r)};
const clone=x=>structuredClone(x);
function workflowFixtures(){
 const files=[
  {name:'ci.yml',bytes:Buffer.from('on: push\n')},
  {name:'core-greenfield-production-release.yml',bytes:Buffer.from('environment: production-train\n')},
  {name:'core-production-release.yml',bytes:Buffer.from('wrangler versions deploy --env production\n')},
  {name:'production-runtime-secret-bootstrap.yml',bytes:Buffer.from('wrangler secret put --env production\n')},
  {name:'retired-unknown.yml',bytes:Buffer.from('on: workflow_dispatch\n')},
 ];
 const inventory=buildWorkflowInventory(S(),files), independentInventory=clone(inventory);
 const providerWorkflowList={complete:true,rows:inventory.rows.map((r,i)=>({id:i+1,name:r.name,state:r.name==='core-production-release.yml'?'disabled_manually':'active'}))};
 const dispositions=['READ_ONLY','SEPARATE_PROTECTED','DISABLED','SEPARATE_PROTECTED','FENCED'];
 const coverage=(id,disposition)=>({id,disposition,proofSha256:H('b'),lockDomain:['FENCED','SEPARATE_PROTECTED'].includes(disposition)?WRITER_LOCK_DOMAIN:null});
 const predecessor={deploymentId:U(1),versionId:U(2)};
 const plan={kind:'PINO_CORE_CD_V2_TRANSITION_PLAN_V1',sourceSha:S(),sourceInventorySha256:hashCanonical(inventory),workflowCoverage:providerWorkflowList.rows.map((r,i)=>coverage(r.name,dispositions[i])),externalCoverage:EXTERNAL_WRITER_DOMAINS.map(id=>coverage(id,'FENCED')),providerInventorySha256:hashCanonical(providerWorkflowList),candidateConfigSha256:H(),lockDomain:WRITER_LOCK_DOMAIN,newLane:{path:'.github/workflows/core-production-cd.yml',lockDomain:WRITER_LOCK_DOMAIN,mode:'EXACT_FOUNDER_PROTECTED',protectedEnvironment:'core-production-cd-v2',workflowSha256:H('c')},predecessor,changeWindowEvidenceSha256:H('d'),guardPlanSha256:H('e')};
 return {inventory,independentInventory,providerWorkflowList,plan,observedPredecessor:clone(predecessor),expectedConfigSha256:H()};
}
test('pinned workflow census exactly regenerates all source files',()=>{
 const dir=new URL('../../.github/workflows/',import.meta.url);
 const files=readdirSync(dir,{withFileTypes:true}).filter(x=>x.isFile()).map(x=>({name:x.name,bytes:read('.github/workflows/'+x.name)}));
 // Preserve the historical baseline; pin later credential workflows and the exact Staging-only identity writers for gifts and class closing.
 // PAP-3048: retain the offline workflow's actual classifier and pin its exact bytes.
 const addedNames=new Set(['candidate-check.yml','core-cdv2-m4-bootstrap.yml','core-cdv2-m4c-rehearsal.yml','core-cdv2-m4c-user-auth-check.yml','core-cdv2-m4c-policy-review.yml','core-cdv2-m4c-scoped-qualification.yml','pap2472-post-publish-staging-identity.yml','pap2768-gift-staging-identity.yml','pap3015-closing-staging-identities.yml']);
 assert.equal(files.length,180);
 const added=files.filter(f=>addedNames.has(f.name));
 const inv=buildWorkflowInventory('d19408beaf13deaa66b873160b38f27dbabd7eb2',files.filter(f=>!addedNames.has(f.name)));
 assert.equal(inv.rows.length,171);
 // PAP-2958 TOS Tiếp Tân. Preserve the historical census and pin only the
 // reviewed Staging bootstrap change. All other bytes and classifications stay exact.
 const baseline=JSON.parse(read('ops/core-cd-v2/source-workflow-census.json'));
 const stagingName='staging-runtime-secret-bootstrap.yml';
 const stagingRow=baseline.rows.find(row=>row.name===stagingName);
 assert.deepEqual(stagingRow,{name:stagingName,sha256:'d47bfdfb03cd9ef43aefa640751b5a3fab3dd6a08fa726f986d20844ba5fa39e',tags:['EFFECT','INDIRECT'],reviewClass:'STAGING_CI_REVIEW'});
 // PAP-3180 Staging supplier evidence. Pin both the original row and the reviewed successor.
 const cdName='candidate-staging-deploy.yml';
 assert.deepEqual(baseline.rows.find(row=>row.name===cdName),{name:cdName,sha256:'66980d8246b5c212713aa99966e3dd6ba572f6d1601c006c1369ae9e19cadf18',tags:['EFFECT'],reviewClass:'STAGING_CI_REVIEW'});
 const expectedRows=baseline.rows.map(row=>row.name===cdName
  ? {...row,sha256:'4a065c5aa39c063c741ef2990fe319d6b15b6b47642934af137323e1d8bbb50f',tags:['EFFECT','INDIRECT']} : row.name===stagingName
  ? {...row,sha256:'aff2de9034b26228b402b0d7f7ab8e6556eb1a97bedea0359faeacaa62436b77'} : row);
 assert.deepEqual(inv,{...baseline,rows:expectedRows});
 assert.deepEqual(buildWorkflowInventory(S(),added).rows,[
  {name:'candidate-check.yml',sha256:'54042b17dc39621a3793bcef2f810b79def1db87baf67b60a6cbfbd7a4e3ff98',tags:['EFFECT','INDIRECT'],reviewClass:'UNCLASSIFIED_REVIEW'},
  {name:'core-cdv2-m4-bootstrap.yml',sha256:'283861d1ac2b423fecdc43dc8aecda583ee46284b155b62cb6a546b48524b612',tags:['EFFECT','INDIRECT'],reviewClass:'CREDENTIAL_SEPARATE'},
  {name:'core-cdv2-m4c-policy-review.yml',sha256:'2155e66ee8aadf3709a3c1495f7aca005120bfaad1dc2d8c47f7b062c1da6890',tags:[],reviewClass:'CREDENTIAL_SEPARATE'},
  {name:'core-cdv2-m4c-rehearsal.yml',sha256:'66aa1239acc94e94fcb08bfcfe466ad8ef4db101ea36eb1ce7fe2b7fd0a908d9',tags:[],reviewClass:'CREDENTIAL_SEPARATE'},
  {name:'core-cdv2-m4c-scoped-qualification.yml',sha256:'128bae1c9a967cb21be7a32042a559ef0d626abd5a355de607c3fe2169e5806d',tags:[],reviewClass:'CREDENTIAL_SEPARATE'},
  {name:'core-cdv2-m4c-user-auth-check.yml',sha256:'1554e851ce914db9c2bb16e1cb2e27232f88a46885f3b60256437a01db13efb2',tags:[],reviewClass:'CREDENTIAL_SEPARATE'},
  {name:'pap2472-post-publish-staging-identity.yml',sha256:'cc1fdbe067b2dc7b342fced1ef4028e266ba1bab6cd6aa1ab67b20efb2ffda4e',tags:[],reviewClass:'STAGING_CI_REVIEW'},
  {name:'pap2768-gift-staging-identity.yml',sha256:'9ec34cbb38b8d6e41b51bb0a4dd48c7388d85a3e4d6f0a014327510d29548907',tags:['EFFECT'],reviewClass:'STAGING_CI_REVIEW'},
  {name:'pap3015-closing-staging-identities.yml',sha256:'f5f2768c671c0d951de840744a7116012f3d56dac79988a59d0d29b6a4e0f4ef',tags:['EFFECT'],reviewClass:'STAGING_CI_REVIEW'},
 ]);
 assert.ok(inv.rows.find(x=>x.name==='core-production-release.yml').tags.includes('OLD_D1'));
 assert.ok(inv.rows.find(x=>x.name==='production-runtime-secret-bootstrap.yml').reviewClass==='CREDENTIAL_SEPARATE');
 assert.ok(inv.rows.find(x=>x.name==='core-greenfield-production-release.yml').reviewClass==='STRUCTURAL_SEPARATE');
});
test('source census deterministic and rejects aliases',()=>{
 const a={name:'x.yml',bytes:Buffer.from('x')}, b={name:'y.yml',bytes:Buffer.from('y')};
 assert.deepEqual(buildWorkflowInventory(S(),[a,b]),buildWorkflowInventory(S(),[b,a]));
 for(const files of [[a,a],[a,{...a,name:'X.yml'}],[{...a,name:'../x.yml'}],[{...a,bytes:Buffer.from([255])}]])assert.throws(()=>buildWorkflowInventory(S(),files));
});
test('coordinated plan is review only; actual lock and release remain false',()=>{
 const r=reviewCoordinatedTransition(workflowFixtures());assert.equal(r.status,'COORDINATED_TRANSITION_SHAPE_REVIEW_ONLY');closed(r);assert.equal(r.transitionAuthorized,false);assert.equal(r.globalLockAcquired,false);
});
for(const [name,mut] of [
 ['source drift',x=>x.independentInventory.rows[0].sha256=H('f')],
 ['missing independent source',x=>delete x.independentInventory],
 ['incomplete provider list',x=>x.providerWorkflowList.complete=false],
 ['missing source workflow in provider',x=>{x.providerWorkflowList.rows.pop();x.plan.providerInventorySha256=hashCanonical(x.providerWorkflowList)}],
 ['duplicate provider id',x=>{x.providerWorkflowList.rows[1].id=x.providerWorkflowList.rows[0].id;x.plan.providerInventorySha256=hashCanonical(x.providerWorkflowList)}],
 ['active legacy labelled disabled',x=>{x.providerWorkflowList.rows[2].state='active';x.plan.providerInventorySha256=hashCanonical(x.providerWorkflowList)}],
 ['legacy labelled read-only',x=>{x.plan.workflowCoverage[2].disposition='READ_ONLY';x.plan.workflowCoverage[2].lockDomain=null}],
 ['structural labelled staging',x=>{x.plan.workflowCoverage[1].disposition='STAGING_ISOLATED';x.plan.workflowCoverage[1].lockDomain=null}],
 ['missing workflow disposition',x=>x.plan.workflowCoverage.pop()],
 ['unknown disposition',x=>x.plan.workflowCoverage[4].disposition='UNKNOWN'],
 ['missing external writer',x=>x.plan.externalCoverage.pop()],
 ['different writer lock',x=>x.plan.workflowCoverage[1].lockDomain='legacy-lock'],
 ['different external writer lock',x=>x.plan.externalCoverage[0].lockDomain='other'],
 ['wrong canonical lock',x=>x.plan.lockDomain='wrong'],
 ['wrong protected environment',x=>x.plan.newLane.protectedEnvironment='production'],
 ['alternate new workflow',x=>x.plan.newLane.path='.github/workflows/other.yml'],
 ['wrong config digest',x=>x.plan.candidateConfigSha256=H('c')],
 ['changed predecessor',x=>x.observedPredecessor.versionId=U(8)],
 ['unbound provider list',x=>x.plan.providerInventorySha256=H('f')],
 ['missing guard plan',x=>delete x.plan.guardPlanSha256],
 ['historic active writer',x=>{const rows=x.providerWorkflowList.rows;rows.push({id:100,name:'zzz-history.yml',state:'active'});x.plan.providerInventorySha256=hashCanonical(x.providerWorkflowList);x.plan.workflowCoverage.push({id:'zzz-history.yml',disposition:'FENCED',proofSha256:H(),lockDomain:WRITER_LOCK_DOMAIN})}],
])test('transition HOLD: '+name,()=>{const x=workflowFixtures();mut(x);hold(reviewCoordinatedTransition(x))});
const modules=()=>[{name:'index.js',contentType:'application/javascript+module',bytes:Buffer.from('export default {};')},{name:'data/x.wasm',contentType:'application/wasm',bytes:Buffer.from([0,97,115,109,1,0,0,0])}];
const build=(ms=modules(),mainModule='index.js')=>buildRuntimePack({sourceSha:S(),lockfileSha256:H('d'),toolchain:{node:'24.19.0',wrangler:'4.124.0'},mainModule,modules:ms});
function fixture(){
 const bundle=build();
 const stagingConfigBytes=read('wrangler.jsonc'), productionConfigBytes=read('ops/core-cd-v2/wrangler-candidate.json');
 const receipt={kind:'PINO_CORE_STAGING_RUNTIME_ARTIFACT_V1',sourceSha:S(),workflowId:3,runId:13,attempt:1,artifactId:400,archiveSha256:bundle.archiveSha256,bundleSha256:bundle.bundleSha256,versionId:U(3),deploymentId:U(4),stagingConfigSha256:hashBytes(stagingConfigBytes)};
 const run=(workflow,n,receiptSha256)=>({workflow,workflowId:n,runId:n+10,attempt:1,sourceSha:S(),jobIds:[n+100,n+101],receiptSha256});
 const manifest={kind:'PINO_CORE_CD_V2_CANDIDATE_V1',schemaVersion:1,source:{repository:'vmtct/pino-core',ref:'refs/heads/main',sha:S(),mergePr:10,mergeCommit:S(),controlSha:S('b')},ci:run('.github/workflows/ci.yml',1,H('b')),staging:{run:run('.github/workflows/candidate-staging-deploy.yml',3,hashCanonical(receipt)),versionId:U(3),deploymentId:U(4),qualifiedBundleSha256:bundle.bundleSha256,configSha256:receipt.stagingConfigSha256,acceptanceSha256:H('d'),securitySha256:H('e')},artifact:{bundleSha256:bundle.bundleSha256,modules:bundle.index.modules.map(x=>({name:x.name,sha256:x.sha256})),lockfileSha256:H('d'),toolchain:{node:'24.19.0',wrangler:'4.124.0'},productionConfigSha256:hashBytes(productionConfigBytes)},target:{accountId:BASELINE.accountId,worker:BASELINE.worker,environment:BASELINE.environment,predecessorVersionId:U(1),predecessorDeploymentId:U(2),bindingContractSha256:hashCanonical(BASELINE)},migrations:{before:[{name:'0001_first.sql',sha256:H()}],delta:[],beforeHead:'0001_first.sql',classification:'NONE',qualificationSha256:null},features:{included:['FEATURE-1'],activeHolds:['FEATURE-2'],accepted:[{id:'FEATURE-1',sourceSha:S(),evidenceSha256:H('b')}],securityEvidenceSha256:H('e')},dependencies:[{id:'team',repository:'vmtct/pino-team-os',versionId:U(5),deploymentId:U(6),contractSha256:H('d')}],risk:{tier:'R1',safetyClass:'B',signals:['BOUNDED_RUNTIME_MUTATION'],structuralChange:false,qualificationSha256:H('f')},allowedActions:['UPLOAD_NON_SERVING','PROMOTE_EXACT','VERIFY_POSTFLIGHT'],issuedAt:'2026-12-11T08:00:00.000Z',expiresAt:'2026-12-11T09:00:00.000Z'};
 const stagingReadback={accountId:BASELINE.accountId,worker:'pino-core-staging',versionId:U(3),deploymentId:U(4),trafficPercent:100,mainModule:'index.js',modules:modules(),complete:true};
 return {manifest,archiveBytes:bundle.bytes,artifactReceipt:receipt,stagingReadback,productionConfigBytes,stagingConfigBytes};
}
test('runtime pack deterministically binds exact module bytes, types and entrypoint',()=>{
 const a=build(),b=build(modules().reverse());
 assert.ok(a.bytes.equals(b.bytes));assert.equal(a.bundleSha256,b.bundleSha256);
 const p=parseRuntimePack(a.bytes);assert.equal(p.archiveSha256,a.archiveSha256);closed(p);
 const c=modules();c[0].bytes=Buffer.from('changed');assert.notEqual(build(c).bundleSha256,a.bundleSha256);
 const d=modules();d[1].contentType='application/octet-stream';assert.notEqual(build(d).bundleSha256,a.bundleSha256);
});
for(const [name,mut] of [
 ['relative traversal',ms=>ms[1].name='../x'],
 ['backslash',ms=>ms[1].name='a\\x'],
 ['absolute path',ms=>ms[1].name='/x'],
 ['case alias',ms=>ms[1].name='INDEX.JS'],
 ['reserved filename',ms=>ms[1].name='CON.txt'],
 ['path prefix alias',ms=>ms[1].name='index.js/a'],
 ['invalid type',ms=>ms[1].contentType='text/html'],
 ['main missing',ms=>ms[0].name='other.js'],
 ['wrong main type',ms=>ms[0].contentType='text/plain']
])test('runtime pack rejects '+name,()=>{const ms=modules();mut(ms);assert.throws(()=>build(ms))});
test('pack parser rejects alternate JSON/base64 and duplicate keys',()=>{
 const a=build().bytes, obj=JSON.parse(a);
 const bad=clone(obj);bad.modules[0].base64+='\n';
 const dupe=a.toString('utf8').replace('"kind":"PINO_CORE_RUNTIME_BUNDLE_V1"','"kind":"PINO_CORE_RUNTIME_BUNDLE_V1","kind":"PINO_CORE_RUNTIME_BUNDLE_V1"');
 for(const b of [Buffer.concat([a,Buffer.from('\n')]),Buffer.from(canonicalJson(bad)),Buffer.from(dupe),Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(obj).reverse())))])assert.throws(()=>parseRuntimePack(b));
});
test('staging runtime artifact exact byte proof is review-only',()=>{
 const r=reviewRuntimeArtifact(fixture());assert.equal(r.status,'RUNTIME_BYTES_MATCH_OFFLINE_ONLY');closed(r);
});
for(const [name,mut] of [
 ['archive bytes altered',x=>x.archiveBytes=Buffer.concat([x.archiveBytes,Buffer.from('\n')])],
 ['artifact ID not bound',x=>x.artifactReceipt.artifactId=401],
 ['wrong source',x=>x.artifactReceipt.sourceSha=S('c')],
 ['wrong attempt',x=>x.artifactReceipt.attempt=2],
 ['wrong archive digest',x=>x.artifactReceipt.archiveSha256=H('e')],
 ['wrong bundle digest',x=>x.artifactReceipt.bundleSha256=H('f')],
 ['wrong workflow',x=>x.artifactReceipt.workflowId=9],
 ['wrong stage serving',x=>x.stagingReadback.versionId=U(9)],
 ['split stage traffic',x=>x.stagingReadback.trafficPercent=99],
 ['missing complete readback',x=>x.stagingReadback.complete=false],
 ['wrong stage worker',x=>x.stagingReadback.worker='pino-core'],
 ['stage bytes differ',x=>x.stagingReadback.modules[0].bytes=Buffer.from('different')],
 ['missing module',x=>x.stagingReadback.modules.pop()],
 ['extra module',x=>x.stagingReadback.modules.push({name:'extra.txt',contentType:'text/plain',bytes:Buffer.from('extra')})],
 ['production config bytes differ',x=>x.productionConfigBytes=Buffer.concat([x.productionConfigBytes,Buffer.from(' ')])],
 ['staging config bytes differ',x=>x.stagingConfigBytes=Buffer.concat([x.stagingConfigBytes,Buffer.from(' ')])],
])test('artifact HOLD: '+name,()=>{const x=fixture();mut(x);hold(reviewRuntimeArtifact(x))});
function nonServing(){
 const x=fixture();
 return {manifest:x.manifest,archiveBytes:x.archiveBytes,candidateReadback:{accountId:BASELINE.accountId,worker:BASELINE.worker,versionId:U(9),trafficPercent:0,mainModule:'index.js',modules:modules(),complete:true},observedPredecessor:{versionId:U(1),deploymentId:U(2),trafficPercent:100}};
}
test('non-serving runtime byte comparison remains review-only',()=>{const r=reviewNonServingRuntimeBytes(nonServing());assert.equal(r.status,'NON_SERVING_BYTES_MATCH_OFFLINE_ONLY');closed(r)});
for(const [name,mut] of [
 ['already serving',x=>x.candidateReadback.trafficPercent=100],
 ['predecessor reused',x=>x.candidateReadback.versionId=U(1)],
 ['wrong worker',x=>x.candidateReadback.worker='pino-core-staging'],
 ['wrong module bytes',x=>x.candidateReadback.modules[0].bytes=Buffer.from('altered')],
 ['predecessor changed',x=>x.observedPredecessor.versionId=U(10)],
 ['incomplete readback',x=>x.candidateReadback.complete=false],
])test('non-serving artifact HOLD: '+name,()=>{const x=nonServing();mut(x);hold(reviewNonServingRuntimeBytes(x))});

import {decodeExactVersionModuleReadback} from './core-cd-v2-artifact.mjs';
function rawCf(mode='STAGING'){
 const {manifest}=fixture(),stage=mode==='STAGING';
 const versionId=stage?manifest.staging.versionId:U(9);
 const worker=stage?'pino-core-staging':'pino-core';
 const pin=stage?{versionId:manifest.staging.versionId,deploymentId:manifest.staging.deploymentId}:{versionId:manifest.target.predecessorVersionId,deploymentId:manifest.target.predecessorDeploymentId};
 const ok=result=>({success:true,errors:[],result});
 const deploymentsBefore=ok({deployments:[{id:pin.deploymentId,versions:[{version_id:pin.versionId,percentage:100}]}]});
 const versionResponse=ok({id:versionId,main_module:'index.js',modules:modules().map(m=>({name:m.name,content_type:m.contentType,content_base64:m.bytes.toString('base64')}))});
 return {manifest,mode,candidateVersionId:stage?null:versionId,request:{method:'GET',path:'/accounts/'+BASELINE.accountId+'/workers/workers/'+worker+'/versions/'+versionId,query:{include:'modules'}},versionResponse,deploymentsBefore,deploymentsAfter:clone(deploymentsBefore)};
}
test('exact Cloudflare version response is decoded and bound to both review paths',()=>{
 const s=decodeExactVersionModuleReadback(rawCf());
 assert.equal(s.status,'CF_EXACT_VERSION_MODULES_MATCH_REVIEW_ONLY');closed(s);
 assert.equal(reviewRuntimeArtifact({...fixture(),stagingReadback:s.readback}).status,'RUNTIME_BYTES_MATCH_OFFLINE_ONLY');
 const n=decodeExactVersionModuleReadback(rawCf('NON_SERVING_PRODUCTION'));
 assert.equal(n.status,'CF_EXACT_VERSION_MODULES_MATCH_REVIEW_ONLY');closed(n);
 assert.equal(reviewNonServingRuntimeBytes({...nonServing(),candidateReadback:n.readback,observedPredecessor:n.observedPredecessor}).status,'NON_SERVING_BYTES_MATCH_OFFLINE_ONLY');
});
for(const [name,mut] of [
 ['latest alias',x=>x.request.path=x.request.path.replace(x.manifest.staging.versionId,'latest')],
 ['UUID prefix',x=>x.request.path=x.request.path.replace(x.manifest.staging.versionId,x.manifest.staging.versionId.slice(0,8))],
 ['wrong worker endpoint',x=>x.request.path=x.request.path.replace('pino-core-staging','pino-core')],
 ['source map query',x=>x.request.query.include='modules,sourcemaps'],
 ['legacy content endpoint',x=>x.request.path='/workers/scripts/pino-core-staging/content/v2'],
 ['provider failure',x=>x.versionResponse.success=false],
 ['provider errors',x=>x.versionResponse.errors=[{code:1000}]],
 ['wrong returned version',x=>x.versionResponse.result.id=U(8)],
 ['missing module payload',x=>delete x.versionResponse.result.modules],
 ['asset payload unqualified',x=>x.versionResponse.result.assets={config:{}}],
 ['noncanonical base64',x=>x.versionResponse.result.modules[0].content_base64+='\n'],
 ['missing module',x=>x.versionResponse.result.modules.pop()],
 ['wrong content bytes',x=>x.versionResponse.result.modules[0].content_base64=Buffer.from('changed').toString('base64')],
 ['late serving drift',x=>x.deploymentsAfter.result.deployments[0].id=U(10)],
 ['late split traffic',x=>x.deploymentsAfter.result.deployments[0].versions[0].percentage=90],
 ['empty deployment response',x=>x.deploymentsBefore.result.deployments=[]],
])test('exact provider content HOLD: '+name,()=>{const x=rawCf();mut(x);hold(decodeExactVersionModuleReadback(x))});
test('zero-traffic candidate readback rejects already-serving version',()=>{
 const x=rawCf('NON_SERVING_PRODUCTION');
 x.candidateVersionId=x.manifest.target.predecessorVersionId;
 x.request.path=x.request.path.replace(U(9),x.candidateVersionId);
 x.versionResponse.result.id=x.candidateVersionId;
 hold(decodeExactVersionModuleReadback(x));
});

// PAP-2702: exercise the exact inline, protected, read-only authentication check
// with a fake HTTPS transport. No real credential or network call is used.
const authWorkflowName='core-cdv2-m4c-user-auth-check.yml';
const authCode=()=> {
 const source=read('.github/workflows/'+authWorkflowName).toString('utf8');
 const match=source.match(/\n          node <<'NODE'\n([\s\S]+?)\n          NODE\n/);
 assert.ok(match);return match[1].split('\n').map(line=>line.replace(/^ {10}/,'')).join('\n');
};
async function simulateUserAuth({responses=[],env={}}={}){
 const calls=[],logs=[];
 const proc={env:{OPERATION_ID:'c3b9e134-2ce4-4e5c-a690-b414c148a9b1',M4C_READER_TOKEN:'fixture-reader',M4C_WRITER_TOKEN:'fixture-writer',...env},exitCode:0};
 const request=(options,callback)=>{
  calls.push(options);const req=new EventEmitter();
  req.destroy=()=>{};req.end=()=>{
   const next=responses[calls.length-1];
   if(!next||next.error){req.emit('error',new Error('fixture network failure'));return}
   const res=new EventEmitter();res.statusCode=next.status;res.destroy=()=>{};
   callback(res);
   if(next.status===200){res.emit('data',Buffer.from(next.raw??JSON.stringify(next.body)));res.emit('end')}
  };return req;
 };
 await runInNewContext(authCode(),{require:n=>{assert.equal(n,'node:https');return {request}},process:proc,console:{log:s=>logs.push(s)},Buffer,setTimeout,clearTimeout});
 return {calls,logs,exitCode:proc.exitCode};
}
const activeUserToken=id=>({status:200,body:{success:true,result:{id:id.repeat(32),status:'active'}}});
test('user token verification only sends two fixed TLS GETs, reports no IDs or credentials',async()=>{
 const r=await simulateUserAuth({responses:[activeUserToken('a'),activeUserToken('b')]});
 assert.equal(r.exitCode,0);assert.equal(r.calls.length,2);
 for(const [i,c] of r.calls.entries()){
  assert.equal(c.hostname,'api.cloudflare.com');assert.equal(c.port,443);assert.equal(c.method,'GET');
  assert.equal(c.path,'/client/v4/user/tokens/verify');assert.equal(c.agent,false);assert.equal(c.rejectUnauthorized,true);
  assert.equal(c.headers.authorization,'Bearer fixture-'+(i===0?'reader':'writer'));
 }
 assert.deepEqual(r.logs,['READER_AUTH_ACTIVE','WRITER_AUTH_ACTIVE','BOTH_USER_TOKEN_AUTHENTICATION_PASS']);
});
test('user token verification rejects wrong operation, missing or duplicate credentials before network',async()=>{
 for(const env of [{OPERATION_ID:'other'},{M4C_READER_TOKEN:''},{M4C_WRITER_TOKEN:'fixture-reader'}]){
  const r=await simulateUserAuth({env});assert.equal(r.exitCode,1);assert.equal(r.calls.length,0);assert.deepEqual(r.logs,['AUTH_PREFLIGHT_FAIL']);
 }
});
test('reader refusal, redirect, invalid response, expired or oversized response stops without retry',async()=>{
 for(const failure of [{status:401},{status:403},{status:429},{status:301},{error:true},{status:200,raw:'bad'},{status:200,raw:'x'.repeat(16385)},{status:200,body:{success:false,result:{id:'a'.repeat(32),status:'active'}}},{status:200,body:{success:true,result:{id:'a'.repeat(32),status:'expired'}}},{status:200,body:{success:true,result:{id:'a'.repeat(32),status:'active',expires_on:'2020-01-01T00:00:00Z'}}}]){
  const r=await simulateUserAuth({responses:[failure]});assert.equal(r.exitCode,1);assert.equal(r.calls.length,1);assert.deepEqual(r.logs,['READER_AUTH_FAIL; WRITER_NOT_RUN']);
 }
});
test('writer refusal or duplicate returned identity fails closed without retry or raw response disclosure',async()=>{
 for(const writer of [{status:403},activeUserToken('a')]){
  const r=await simulateUserAuth({responses:[activeUserToken('a'),writer]});assert.equal(r.exitCode,1);assert.equal(r.calls.length,2);assert.deepEqual(r.logs,['READER_AUTH_ACTIVE','WRITER_AUTH_OR_DISTINCT_ID_FAIL']);
 }
});

// PAP-2702: bounded recovery of the prior OAuth token-list denial using the
// independently provisioned policy-read-only credential. Offline fake HTTPS.
import {createHash} from 'node:crypto';
const policyWorkflowName='core-cdv2-m4c-policy-review.yml';
const policyOperation='3e3a88ea-81ac-4c9a-bc63-4f7d5f4c7813';
const policyNames=['cdv2-m4c-policy-reader-20261213','cdv2-m4c-reader-20261212-i5','cdv2-m4c-writer-20261212-i5'];
const policyCode=()=>{const source=read('.github/workflows/'+policyWorkflowName).toString('utf8');const match=source.match(/\n          node <<'NODE'\n([\s\S]+?)\n          NODE\n/);assert.ok(match);return match[1].split('\n').map(s=>s.replace(/^ {10}/,'')).join('\n')};
function policyFixture(){
 const group=(c,name)=>({id:c.repeat(32),name});
 const catalog=[group('a','API Tokens Read'),group('b','Workers Metadata Read-Only'),group('c','Workers Editor')];
 const names=policyNames;
 const tokens=names.map((name,i)=>({id:String(i+1).repeat(32),name,status:'active',expires_on:'2099-12-19T16:59:59Z',policies:[{id:String(i+4).repeat(32),effect:'allow',permission_groups:[catalog[i]],resources:i===0?{['com.cloudflare.api.user.'+'a'.repeat(32)]:'*'}:{'com.cloudflare.api.account.*':'*'}}],token_prefix:'fixture-prefix',token_suffix:'fixture-suffix'}));
 const ok=(result,info)=>({status:200,body:{success:true,errors:[],result,...(info?{result_info:info}:{})}});
 return [ok({id:tokens[0].id,status:'active'}),ok(tokens,{page:1,count:3,total_count:3,per_page:100}),ok(tokens[0]),ok(catalog),ok(tokens[1]),ok(tokens[2])];
}
async function simulatePolicyReview({responses=policyFixture(),env={}}={}){
 const calls=[],logs=[],proc={env:{OPERATION_ID:policyOperation,M4C_POLICY_READER_TOKEN:'fixture-policy-reader',...env},exitCode:0};
 const request=(options,callback)=>{calls.push(options);const req=new EventEmitter();req.destroy=()=>{};req.end=()=>{
   const next=responses[calls.length-1];if(!next||next.error){req.emit('error',new Error('fixture'));return}
   const res=new EventEmitter();res.statusCode=next.status;res.destroy=()=>{};callback(res);
   if(next.status===200){res.emit('data',Buffer.from(next.raw??JSON.stringify(next.body)));res.emit('end')}
  };return req};
 await runInNewContext(policyCode(),{require:n=>n==='node:https'?{request}:n==='node:crypto'?{createHash}:assert.fail(n),process:proc,console:{log:s=>logs.push(s)},Buffer,setTimeout,clearTimeout});
 return {calls,logs,exitCode:proc.exitCode};
}
test('policy recovery is six fixed GETs under a distinct protected policy credential, metadata only',async()=>{
 const r=await simulatePolicyReview();assert.equal(r.exitCode,0);assert.equal(r.calls.length,6);
 const p='/client/v4/user/tokens';assert.deepEqual(r.calls.map(x=>x.path),[p+'/verify',p+'?page=1&per_page=100&include_expired=false',p+'/'+'1'.repeat(32),p+'/permission_groups',p+'/'+'2'.repeat(32),p+'/'+'3'.repeat(32)]);
 for(const c of r.calls){assert.equal(c.method,'GET');assert.equal(c.hostname,'api.cloudflare.com');assert.equal(c.port,443);assert.equal(c.agent,false);assert.equal(c.rejectUnauthorized,true);assert.equal(c.headers.authorization,'Bearer fixture-policy-reader')}
 const j=JSON.parse(r.logs.find(x=>x.startsWith('NAMED_TOKEN_POLICY_REVIEW ')).slice('NAMED_TOKEN_POLICY_REVIEW '.length));
 assert.equal(j.requests,6);assert.equal(j.runtimeSecretIdentityBound,false);assert.equal(j.hostedPermissionQualified,false);assert.equal(j.mutationAuthorized,false);
 assert.equal(j.tokens[1].policies[0].resources[0].keyWildcard,true);assert.deepEqual(j.tokens[1].policies[0].groups,['Workers Editor']);
 assert.ok(!r.logs.join(' ').includes('fixture-'));assert.ok(!r.logs.join(' ').includes('2'.repeat(32)));assert.ok(!r.logs.join(' ').includes('3'.repeat(32)));
});
test('policy recovery refuses wrong operation or empty credential before opening a request',async()=>{
 for(const env of [{OPERATION_ID:'wrong'},{M4C_POLICY_READER_TOKEN:''}]){const r=await simulatePolicyReview({env});assert.equal(r.exitCode,1);assert.equal(r.calls.length,0)}
});
test('policy recovery stops on repeated denial without another attempt or target detail read',async()=>{
 const responses=policyFixture();responses[1]={status:403};const r=await simulatePolicyReview({responses});
 assert.equal(r.exitCode,1);assert.equal(r.calls.length,2);assert.deepEqual(r.logs,['POLICY_READER_AUTH_ACTIVE','POLICY_PROVIDER_DENIED']);
});
test('policy recovery refuses incomplete list, wrong own identity, extra own permissions and unknown group',async()=>{
 for(const [idx,mutate,count] of [
  [1,x=>x.body.result_info.total_count=4,2],
  [0,x=>x.body.result.id='9'.repeat(32),2],
  [2,x=>x.body.result.policies[0].permission_groups.push({id:'b'.repeat(32),name:'Workers Metadata Read-Only'}),4],
  [4,x=>x.body.result.policies[0].permission_groups[0]={id:'e'.repeat(32),name:'Workers Metadata Read-Only'},5]
 ]){const responses=policyFixture();mutate(responses[idx]);const r=await simulatePolicyReview({responses});assert.equal(r.exitCode,1);assert.equal(r.calls.length,count);assert.ok(!r.logs.some(x=>x.startsWith('NAMED_TOKEN_POLICY_REVIEW ')))}
});

// PAP-2702: distinct protected runtime identity and policy metadata jobs.
const scopedWorkflow='core-cdv2-m4c-scoped-qualification.yml';
const scopedOp='bfd37afc-8c02-467f-bdc0-80bd7eefcd62';
const scopedAccount='952c3c8a236f8e4cbcf6ee10b86ad70c';
const scopedWorker='6a46a0f0cb274407bdb511190318336b';
const scopedAccountKey='com.cloudflare.api.account.'+scopedAccount;
const scopedWorkerClass='com.cloudflare.edge.worker.script';
const scopedWorkerKey=scopedWorkerClass+'.'+scopedWorker;
const scopedTokenPath='/client/v4/accounts/'+scopedAccount+'/tokens';
const scopedIdentity=(role,id)=>createHash('sha256').update('PINO_M4C_SCOPED_ID_V1:'+scopedOp+':'+role+':'+id).digest('hex');
const scopedBodies=()=>[...read('.github/workflows/'+scopedWorkflow).toString('utf8').matchAll(/\n          node <<'NODE'\n([\s\S]+?)\n          NODE\n/g)].map(m=>m[1].split('\n').map(s=>s.replace(/^ {10}/,'')).join('\n'));
function scopedFixture(){
 const roleNames=['Account API Tokens Read','Workers Metadata Read-Only','D1 Metadata Read','Workers R2 Storage Metadata Read','Individual Workers Content Read-Only','Zone Read','Workers Routes Read','Individual Workers Editor','Workers Editor'];
 const catalog=roleNames.map((name,i)=>({id:(i+1).toString(16).repeat(32),name,scopes:[[4,7].includes(i)?scopedWorkerClass:[5,6].includes(i)?'com.cloudflare.api.account.zone':'com.cloudflare.api.account']}));
 const zone='48b2809afabf3d65d30f80f346126213';
 const accountResources={[scopedAccountKey]:'*'};
 const workerResources={[scopedAccountKey]:{[scopedWorkerKey]:'*'}};
 const pol=(i,resources,groups)=>({id:String(i).repeat(32),effect:'allow',permission_groups:groups.map(j=>({id:catalog[j].id,name:catalog[j].name})),resources});
 const tokens=['cdv2-m4c-scoped-account-policy-reader-20261213','cdv2-m4c-scoped-reader-20261213','cdv2-m4c-scoped-writer-20261213'].map((name,i)=>({id:['a','b','c'][i].repeat(32),name,status:'active',expires_on:'2099-12-19T16:59:59Z',policies:[]}));
 tokens[0].policies=[pol(1,accountResources,[0])];
 tokens[1].policies=[pol(2,accountResources,[1,2,3]),pol(3,workerResources,[4]),pol(4,{['com.cloudflare.api.account.zone.'+zone]:'*'},[5,6])];
 tokens[2].policies=[pol(5,workerResources,[7])];
 const ok=(result,info)=>({status:200,body:{success:true,errors:[],result,...(info?{result_info:info}:{})}});
 return {auth:[ok({id:tokens[1].id,status:'active'}),ok({id:tokens[2].id,status:'active'})],policy:[ok({id:tokens[0].id,status:'active'}),ok(tokens,{page:1,count:3,total_count:3}),ok(tokens[0]),ok(catalog),ok(tokens[1]),ok(tokens[2])]};
}
async function simulateScoped(i,responses,envPatch={}){
 const calls=[],logs=[],writes=[],proc={env:{OPERATION_ID:scopedOp,M4C_SCOPED_READER_TOKEN:'fixture-reader',M4C_SCOPED_WRITER_TOKEN:'fixture-writer',M4C_ACCOUNT_POLICY_READER_TOKEN:'fixture-policy',GITHUB_OUTPUT:'fixture-output',READER_ID_HASH:scopedIdentity('reader','b'.repeat(32)),WRITER_ID_HASH:scopedIdentity('writer','c'.repeat(32)),...envPatch},exitCode:0};
 const request=(options,callback)=>{calls.push(options);const req=new EventEmitter();req.destroy=()=>{};req.end=()=>{const next=responses[calls.length-1];if(!next||next.error){req.emit('error',Error('fixture'));return}const res=new EventEmitter();res.statusCode=next.status;res.destroy=()=>{};callback(res);if(next.status===200){res.emit('data',Buffer.from(JSON.stringify(next.body)));res.emit('end')}};return req};
 const bodies=scopedBodies();assert.equal(bodies.length,2);
 await runInNewContext(bodies[i],{require:n=>n==='node:https'?{request}:n==='node:crypto'?{createHash}:n==='node:fs'?{appendFileSync:(p,s,o)=>writes.push([p,s,o])}:assert.fail(n),process:proc,console:{log:s=>logs.push(s)},Buffer,setTimeout,clearTimeout});
 return {calls,logs,writes,exitCode:proc.exitCode};
}
test('scoped qualification binds the actual distinct runtime identities to exact policy metadata without sharing secrets',async()=>{
 const f=scopedFixture(),a=await simulateScoped(0,f.auth),p=await simulateScoped(1,f.policy);
 assert.equal(a.exitCode,0);assert.equal(a.calls.length,2);assert.equal(a.writes.length,1);
 assert.equal(a.writes[0][1],'reader_id_hash='+scopedIdentity('reader','b'.repeat(32))+'\nwriter_id_hash='+scopedIdentity('writer','c'.repeat(32))+'\n');
 assert.equal(p.exitCode,0);assert.equal(p.calls.length,6);assert.equal(p.writes.length,0);
 assert.deepEqual(a.calls.map(c=>c.path),[scopedTokenPath+'/verify',scopedTokenPath+'/verify']);
 assert.deepEqual(p.calls.map(c=>c.path),['/verify','?page=1&per_page=100&include_expired=false','/'+'a'.repeat(32),'/permission_groups','/'+'b'.repeat(32),'/'+'c'.repeat(32)].map(s=>scopedTokenPath+s));
 const r=JSON.parse(p.logs.find(x=>x.startsWith('SCOPED_TOKEN_POLICY_REVIEW ')).slice('SCOPED_TOKEN_POLICY_REVIEW '.length));
 assert.equal(r.kind,'M4C_SCOPED_ACCOUNT_TOKEN_POLICY_REVIEW_V2');
 assert.equal(r.runtimeSecretIdentityBound,true);assert.equal(r.policyShapeQualified,true);assert.equal(r.hostedPermissionQualified,false);assert.equal(r.cleanupCustodyQualified,false);assert.equal(r.mutationAuthorized,false);
 for(const c of [...a.calls,...p.calls]){assert.equal(c.method,'GET');assert.equal(c.hostname,'api.cloudflare.com');assert.equal(c.rejectUnauthorized,true)}
 for(const c of p.calls)assert.equal(c.headers.authorization,'Bearer fixture-policy');
 assert.ok(![...a.logs,...p.logs,a.writes[0][1]].join(' ').includes('b'.repeat(32)));
});
test('scoped policy observation refuses identity drift before either target policy detail read',async()=>{
 const r=await simulateScoped(1,scopedFixture().policy,{WRITER_ID_HASH:'0'.repeat(64)});
 assert.equal(r.exitCode,1);assert.equal(r.calls.length,2);assert.ok(!r.logs.some(x=>x.startsWith('SCOPED_TOKEN_POLICY_REVIEW ')));
});
test('scoped qualification preserves observed metadata and holds on broad, legacy or unknown Worker selectors',async()=>{
 for(const resources of [
  {[scopedAccountKey]:'*'},
  {'com.cloudflare.api.account.*':'*'},
  {[scopedAccountKey+'.worker.'+scopedWorker]:'*'},
  {[scopedAccountKey]:{[scopedWorkerClass+'.*']:'*'}},
  {[scopedAccountKey]:{[scopedWorkerKey]:'*',[scopedWorkerClass+'.'+'d'.repeat(32)]:'*'}},
  {'unknown':{'another':'*'}},
 ]){
  const f=scopedFixture();f.policy[5].body.result.policies[0].resources=resources;
  const p=await simulateScoped(1,f.policy);assert.equal(p.exitCode,1);
  const r=JSON.parse(p.logs.find(x=>x.startsWith('SCOPED_TOKEN_POLICY_REVIEW ')).slice('SCOPED_TOKEN_POLICY_REVIEW '.length));
  assert.equal(r.runtimeSecretIdentityBound,true);assert.equal(r.policyShapeQualified,false);assert.equal(r.mutationAuthorized,false);
  assert.equal(p.logs.at(-1),'POLICY_SHAPE_HOLD');
 }
});
test('scoped qualification requires an account-local policy reader and a Worker-scoped group in the catalog',async()=>{
 const badReader=scopedFixture();
 badReader.policy[2].body.result.policies[0].resources={'com.cloudflare.api.account.*':'*'};
 const readerResult=await simulateScoped(1,badReader.policy);
 assert.equal(readerResult.exitCode,1);assert.equal(readerResult.calls.length,4);
 assert.equal(readerResult.logs.at(-1),'POLICY_CREDENTIAL_ROLE_HOLD');

 const badWriter=scopedFixture();
 const writerGroup=badWriter.policy[3].body.result.find(g=>g.name==='Individual Workers Editor');
 writerGroup.scopes.push('com.cloudflare.api.account');
 const writerResult=await simulateScoped(1,badWriter.policy);
 assert.equal(writerResult.exitCode,1);assert.equal(writerResult.logs.at(-1),'POLICY_SHAPE_HOLD');
});
test('scoped qualification stops on auth or policy denial and rejects wrong operation',async()=>{
 const f=scopedFixture();f.auth[0]={status:403};f.policy[1]={status:403};
 for(const [i,rs,count] of [[0,f.auth,1],[1,f.policy,2]]){const r=await simulateScoped(i,rs);assert.equal(r.exitCode,1);assert.equal(r.calls.length,count);assert.equal(r.writes.length,0)}
 for(const i of [0,1]){const r=await simulateScoped(i,[],{OPERATION_ID:'67df6b28-389f-4ec7-bfa6-249631caf748'});assert.equal(r.exitCode,1);assert.equal(r.calls.length,0)}
});
