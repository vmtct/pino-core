import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {reviewGreenfieldOperatorPreflight as review} from './greenfield-operator-preflight.mjs';
const sha='a'.repeat(40),now=Date.parse('2026-12-01T06:50:00Z'),repo='vmtct/pino-core',live='2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',candidate='b7c0f18c-afc2-4f2c-beed-949838d9bbfd';
const hash=b=>createHash('sha256').update(b).digest('hex'),bytes=x=>Buffer.from(JSON.stringify(x));
function fixture(){
 const b={env:{production:{name:'pino-core',workers_dev:false,preview_urls:false,vars:{APP_ENV:'production'},d1_databases:[{binding:'DB',database_id:live,database_name:'old-db'}],r2_buckets:[{binding:'MEDIA',bucket_name:'pino-media'},{binding:'STAFF_DOCUMENTS',bucket_name:'pino-staff-documents-prod'}]},staging:{name:'stage'}}};
 const x=structuredClone(b),p=x.env.production;p.d1_databases[0].database_id=candidate;p.d1_databases[0].database_name='pino-core-cutover-20261127-pap1017';p.r2_buckets[1].bucket_name='pino-staff-documents-cutover-pap1017';p.r2_buckets.push({binding:'MEMBER_MEDIA',bucket_name:'pino-member-media-cutover-pap1017'});p.vars.MEMBER_MEDIA_BUCKET_IDENTITY='pino-member-media-cutover-pap1017';
 const baselineConfig=bytes(b),proposedConfig=bytes(x),bundle=Buffer.from('fixture bundle'),migrations=[{name:'0001_fixture.sql',bytes:Buffer.from('CREATE TABLE fixture(id INTEGER);')}];
 const blobs={'wrangler.jsonc':baselineConfig,'migrations/0001_fixture.sql':migrations[0].bytes};
 const git=args=>args[0]==='ls-tree'?Buffer.from('migrations/0001_fixture.sql\n'):blobs[args[1].slice(41)];
 const ciJobs=['Fast feedback (lint, typecheck, reviewer boundary)','Core governance, migrations and typecheck',...Array.from({length:4},(_,i)=>'Core Vitest shard '+(i+1)+'/4'),'validate'];
 const data={'git/ref/heads/main':{object:{sha}},['commits/'+sha+'/pulls?per_page=100']:[{number:1,merge_commit_sha:sha,merged_at:'2026-12-01T00:00:00Z',base:{ref:'main',repo:{full_name:repo}}}]};
 for(const [file,wid,id,event,jobs] of [['ci.yml',10,11,'push',ciJobs],['candidate-staging-deploy.yml',20,21,'workflow_run',['release']]]){
  const path='.github/workflows/'+file;data['actions/workflows/'+file]={path,id:wid,state:'active'};
  data['actions/workflows/'+file+'/runs?head_sha='+sha+'&branch=main&per_page=100']={total_count:1,workflow_runs:[{id,workflow_id:wid,path,head_sha:sha,head_branch:'main',head_repository:{full_name:repo},event,run_attempt:1,status:'completed',conclusion:'success'}]};
  data['actions/runs/'+id+'/attempts/1/jobs?per_page=100']={total_count:jobs.length,jobs:jobs.map(name=>({name,run_id:id,run_attempt:1,head_sha:sha,status:'completed',conclusion:'success'}))};
 }
 const privateNames=['pino-member-media-cutover-pap1017','pino-staff-documents-cutover-pap1017','pino-media-cutover-pap1017'];
 const bucketNames='app-piner mytime pino-asset-publisher-assets pino-asset-publisher-state pino-media pino-media-cutover-pap1017 pino-media-staging pino-member-media-cutover-pap1017 pino-member-media-prod pino-member-media-staging pino-staff-documents-cutover-pap1017 pino-staff-documents-prod pino-staff-documents-staging pino-tos toppi toppi-staging'.split(' ');
 const tables='access_users access_roles access_role_assignments access_staff_password_credentials persons centers workforce_staff_members workforce_staff_registration_requests parent_users student_profiles subscriptions running_classes access_bootstrap_state access_person_view_sessions delivery_opening_evidence_events delivery_checklist_item_revisions delivery_running_class_checklist_revisions delivery_class_checklist_snapshots pinoria_guest_house_visits pinoria_guest_house_visit_receipts'.split(' ');
 const provider={kind:'PINO_GREENFIELD_PROVIDER_OBSERVATION_V1',status:'PROVIDER_SNAPSHOT_ONLY',reasons:[],accountId:'952c3c8a236f8e4cbcf6ee10b86ad70c',expectedSourceSha:sha,startedAt:new Date(now-20000).toISOString(),observedAt:new Date(now-10000).toISOString(),candidateDbId:candidate,baselineBindings:{DB:live,MEDIA:'pino-media',STAFF_DOCUMENTS:'pino-staff-documents-prod'},baselineServing:{traffic:100},workerSettingsTargetRefs:[],workerSettingsCount:3,publicMediaDomainActive:true,publicConsumers:['pino-core','pino-core-dev'],privateBuckets:privateNames.map(name=>({name,empty:true,customDomainCount:0,managedPublic:false})),bucketNames,releaseAuthorized:false,deployable:false,writerFenceVerified:false,historicalObjectRetentionVerified:false,activeVersionsOfAllWorkersVerified:false,stagingServing:{sourceMatches:true,sourceSha:sha,traffic:100,runId:'21'},ledger:migrations.map(m=>m.name),quickCheck:'ok',foreignKeyViolations:0,temporaryRebuildTables:0,counts:Object.fromEntries(tables.map(k=>[k,0]))};
 return {sourceSha:sha,now,git,api:k=>structuredClone(data[k]),data,provider,artifacts:{baselineConfig,proposedConfig,bundle,migrations,expectedBundleDigest:hash(bundle),expectedConfigDigest:hash(proposedConfig)}};
}
test('composed checks report review-only even with all supplied evidence matching',()=>{
 const r=review(fixture());assert.equal(r.status,'REVIEW_COMPOSITE_ONLY',JSON.stringify(r));for(const k of ['releaseAuthorized','deployable','rollbackAuthorized','reopenAuthorized','deleteAuthorized','providerProvenanceVerified','hostedAdmissionVerified'])assert.equal(r[k],false);
});
const ci='actions/workflows/ci.yml/runs?head_sha='+sha+'&branch=main&per_page=100';
for(const [name,change] of [
 ['CI pending',f=>{f.data[ci].workflow_runs[0].status='in_progress';f.data[ci].workflow_runs[0].conclusion=null;}],
 ['stale provider',f=>{f.provider.observedAt=new Date(now-200000).toISOString();f.provider.startedAt=f.provider.observedAt;}],
 ['future provider',f=>{f.provider.observedAt=new Date(now+1).toISOString();}],
 ['staging mismatch',f=>{f.provider.stagingServing.sourceMatches=false;}],
 ['wrong CD run',f=>{f.provider.stagingServing.runId='22';}],
 ['candidate refs',f=>{f.provider.workerSettingsTargetRefs=[{worker:'fixture'}];}],
 ['retained bucket missing',f=>{f.provider.bucketNames.pop();}],
 ['private exposed',f=>{f.provider.privateBuckets[0].managedPublic=true;}],
 ['bundle changed',f=>{f.artifacts.bundle=Buffer.from('different');}],
 ['migration changed',f=>{f.artifacts.migrations[0]={name:'0001_fixture.sql',bytes:Buffer.from('wrong')};}],
 ['main drift',f=>{f.data['git/ref/heads/main'].object.sha='b'.repeat(40);}],
 ['supplied authority',f=>{f.provider.releaseAuthorized=true;}]
])test('composition holds on '+name,()=>{const f=fixture();change(f);const r=review(f);assert.equal(r.status,'HOLD',JSON.stringify(r));assert.equal(r.releaseAuthorized,false);});
test('CI pending does not erase independent valid provider/artifact observations',()=>{
 const f=fixture();f.data[ci].workflow_runs[0].status='in_progress';f.data[ci].workflow_runs[0].conclusion=null;
 const r=review(f);assert.equal(r.status,'HOLD');assert.equal(r.checks.source,'HOLD');assert.ok(r.reasons.includes('SOURCE:LATEST_EXACT_RUN_NOT_SUCCESS:ci.yml'));assert.equal(r.checks.provider,'PROVIDER_SNAPSHOT_ONLY');assert.equal(r.checks.artifacts,'REVIEW_ARTIFACT_CONSISTENCY_ONLY');
});

import {reviewGreenfieldHostedArtifact as hostedReview} from './greenfield-hosted-artifact-review.mjs';
import {collectGreenfieldSourceEvidence} from './greenfield-source-preflight.mjs';
import {prepareGreenfieldBundle} from './greenfield-bundle-preflight.mjs';
function hostedFixture(){
 const f=fixture(),runId=31,artifactId=41,repoId=1332939115,path='.github/workflows/core-greenfield-source-preflight.yml';
 const created=new Date(now-40000).toISOString(),updated=new Date(now-20000).toISOString(),expires=new Date(now+60000).toISOString();
 const lock=bytes({packages:{'node_modules/wrangler':{version:'4.124.0'}}});
 const base=JSON.parse(f.artifacts.baselineConfig);base.env.production.d1_databases[0].migrations_dir='migrations';
 const baselineConfig=bytes(base),git0=f.git;
 f.git=args=>args[1]===sha+':package-lock.json'?lock:args[1]===sha+':wrangler.jsonc'?baselineConfig:git0(args);
 const r={id:runId,workflow_id:30,path,head_sha:sha,head_branch:'main',event:'workflow_dispatch',repository:{id:repoId,full_name:repo},head_repository:{id:repoId,full_name:repo},actor:{login:'vmtct'},status:'completed',conclusion:'success',run_attempt:1,created_at:created,updated_at:updated};
 f.data['actions/workflows/core-greenfield-source-preflight.yml']={id:30,path,state:'active'};
 f.data['actions/runs/'+runId]=r;
 f.data['actions/workflows/core-greenfield-source-preflight.yml/runs?head_sha='+sha+'&branch=main&per_page=100']={total_count:1,workflow_runs:[structuredClone(r)]};
 f.data['actions/runs/'+runId+'/attempts/1/jobs?per_page=100']={total_count:1,jobs:[{name:'source-evidence',run_id:runId,run_attempt:1,head_sha:sha,status:'completed',conclusion:'success'}]};
 const archive=Buffer.from('synthetic archive bytes, not a trusted extractor');
 const a={id:artifactId,name:'greenfield-source-evidence-31-1',size_in_bytes:archive.length,digest:'sha256:'+hash(archive),expired:false,created_at:new Date(now-30000).toISOString(),expires_at:expires,workflow_run:{id:runId,repository_id:repoId,head_repository_id:repoId,head_sha:sha,head_branch:'main'}};
 f.data['actions/artifacts/'+artifactId]=a;
 f.data['actions/runs/'+runId+'/artifacts?per_page=100']={total_count:1,artifacts:[structuredClone(a)]};
 const producer={kind:'HOSTED_WORKFLOW_OBSERVATION',runId:'31',attempt:'1',workflowRef:repo+'/'+path+'@refs/heads/main'};
 const s=collectGreenfieldSourceEvidence({sourceSha:sha,api:f.api,git:f.git,producer});
 const {config,...prepared}=prepareGreenfieldBundle({sourceEvidence:s,baselineConfig,migrations:f.artifacts.migrations,lock,gitLock:lock});
 const files=['README.md','index.js','index.js.map'].map(name=>[name,Buffer.from('fixture '+name)]);
 const outputs=files.map(([name,b])=>({name,bytes:b.length,sha256:hash(b)}));
 const receipt={kind:'PINO_GREENFIELD_BUNDLE_PREFLIGHT_V1',status:'DRY_RUN_ONLY',...prepared,nodeVersion:'v24.19.0',wranglerVersion:'4.124.0',outputs,releaseAuthorized:false,deployable:false,providerEvidenceVerified:false,rollbackAuthorized:false};
 const b={...receipt,evidenceHash:hash(JSON.stringify(receipt))};
 const members=new Map([['greenfield-source-evidence.json',bytes(s)],['greenfield-build/binding-config.json',config],['greenfield-build/bundle-evidence.json',bytes(b)],...files.map(([n,v])=>['greenfield-build/bundle/'+n,v])]);
 return {...f,runId,artifactId,archive,members};
}
test('hosted archive review binds supplied run, attempt, archive digest and exact source, never grants authority',()=>{
 const r=hostedReview(hostedFixture());assert.equal(r.status,'REVIEW_HOSTED_ARTIFACT_ONLY',JSON.stringify(r));for(const k of ['apiProvenanceAttested','archiveExtractionVerified','hostedAdmissionVerified','releaseAuthorized','deployable','rollbackAuthorized','reopenAuthorized','deleteAuthorized'])assert.equal(r[k],false);
});
for(const [label,mutate] of [
 ['archive bytes changed',f=>{f.archive=Buffer.from('wrong');}],
 ['artifact expired',f=>{f.data['actions/artifacts/41'].expired=true;}],
 ['artifact digest absent',f=>{delete f.data['actions/artifacts/41'].digest;}],
 ['artifact substituted',f=>{f.data['actions/artifacts/41'].workflow_run.id=32;}],
 ['artifact listing disagreement',f=>{f.data['actions/runs/31/artifacts?per_page=100'].artifacts[0].name='other';}],
 ['extra archive member',f=>{f.members.set('unexpected',Buffer.from('x'));}],
 ['same attempt failed job',f=>{f.data['actions/runs/31/attempts/1/jobs?per_page=100'].jobs[0].conclusion='failure';}],
 ['wrong run actor',f=>{f.data['actions/runs/31'].actor.login='other';}],
 ['newer pending run',f=>{const l=f.data['actions/workflows/core-greenfield-source-preflight.yml/runs?head_sha='+sha+'&branch=main&per_page=100'];l.workflow_runs.push({...l.workflow_runs[0],id:32,status:'queued',conclusion:null});l.total_count=2;}],
 ['source evidence altered',f=>{f.members.set('greenfield-source-evidence.json',Buffer.from('{}'));}],
 ['bundle evidence altered',f=>{f.members.set('greenfield-build/bundle-evidence.json',Buffer.from('{}'));}],
 ['binding config changed',f=>{f.members.set('greenfield-build/binding-config.json',Buffer.from('{}'));}],
 ['bundle bytes changed',f=>{f.members.set('greenfield-build/bundle/index.js',Buffer.from('wrong'));}],
 ['main drift',f=>{f.data['git/ref/heads/main'].object.sha='b'.repeat(40);}]
])test('hosted archive review holds on '+label,()=>{const f=hostedFixture();mutate(f);const r=hostedReview(f);assert.equal(r.status,'HOLD',JSON.stringify(r));assert.equal(r.releaseAuthorized,false);});

import {reviewGreenfieldHostedZip as zipReview} from './greenfield-hosted-artifact-review.mjs';
import {crc32} from 'node:zlib';
// Minimal stored ZIP fixture writer; the reader uses the platform ZIP utility.
function storedZip(entries){
 const local=[],central=[];let offset=0;
 for(const [name,data] of entries){
  const n=Buffer.from(name),crc=crc32(data),l=Buffer.alloc(30),c=Buffer.alloc(46);
  l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(20,4);l.writeUInt32LE(crc,14);l.writeUInt32LE(data.length,18);l.writeUInt32LE(data.length,22);l.writeUInt16LE(n.length,26);
  c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt32LE(crc,16);c.writeUInt32LE(data.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
  local.push(l,n,data);central.push(c,n);offset+=l.length+n.length+data.length;
 }
 const directory=Buffer.concat(central),end=Buffer.alloc(22);
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...local,directory,end]);
}
function zipFixture(change=x=>x){
 const f=hostedFixture();f.archive=storedZip(change([...f.members]));
 const a=f.data['actions/artifacts/41'];a.size_in_bytes=f.archive.length;a.digest='sha256:'+hash(f.archive);f.data['actions/runs/31/artifacts?per_page=100'].artifacts=[structuredClone(a)];
 return f;
}
test('read verified ZIP directly and reject supplied member substitutions',()=>{
 const f=zipFixture();f.members.set('greenfield-build/bundle/index.js',Buffer.from('untrusted caller member'));const r=zipReview(f);
 assert.equal(r.status,'REVIEW_HOSTED_ARTIFACT_ONLY',JSON.stringify(r));assert.equal(r.archiveExtractionVerified,true);assert.equal(r.apiProvenanceAttested,false);assert.equal(r.hostedAdmissionVerified,false);assert.equal(r.releaseAuthorized,false);
});
for(const [name,change] of [
 ['extra entry',x=>[...x,['unexpected.txt',Buffer.from('x')]]],
 ['duplicate entry',x=>[...x,x[0]]],
 ['traversal name',x=>x.map((v,i)=>i===0?['../greenfield-source-evidence.json',v[1]]:v)],
 ['missing member',x=>x.slice(0,-1)],
 ['altered bundle with correct archive digest',x=>x.map(([k,v])=>[k,k.endsWith('/index.js')?Buffer.from('wrong'):v])]
])test('verified ZIP holds on '+name,()=>{const r=zipReview(zipFixture(change));assert.equal(r.status,'HOLD',JSON.stringify(r));assert.equal(r.archiveExtractionVerified,false);assert.equal(r.releaseAuthorized,false);});
test('verified ZIP refuses substituted raw archive before extraction',()=>{const f=zipFixture();f.archive=Buffer.from(f.archive);f.archive[40]^=1;const r=zipReview(f);assert.equal(r.status,'HOLD');assert.equal(r.reason,'ARCHIVE_DIGEST_INVALID');});

import {validateHostedArtifactReviewContext as consumerContext} from './greenfield-hosted-artifact-review.mjs';
import {readFileSync} from 'node:fs';
function hostedContextFixture(){
 return {sourceSha:sha,runId:31,artifactId:41,checkoutSha:sha,clean:true,env:{GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'vmtct/pino-core',GITHUB_REF:'refs/heads/main',GITHUB_SHA:sha,GITHUB_ACTOR:'vmtct',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_WORKFLOW_REF:'vmtct/pino-core/.github/workflows/core-greenfield-artifact-review.yml@refs/heads/main',GITHUB_RUN_ID:'42',GITHUB_RUN_ATTEMPT:'1'}};
}
test('hosted review consumer binds independent hosted run identity',()=>{
 const r=consumerContext(hostedContextFixture());assert.equal(r.kind,'HOSTED_ARTIFACT_REVIEW_OBSERVATION');assert.equal(r.runId,'42');
});
for(const [name,change] of [
 ['non-hosted',x=>{x.env.GITHUB_ACTIONS='false';}],
 ['non-Founder actor',x=>{x.env.GITHUB_ACTOR='other';}],
 ['wrong ref',x=>{x.env.GITHUB_REF='refs/heads/topic';}],
 ['wrong workflow',x=>{x.env.GITHUB_WORKFLOW_REF='wrong';}],
 ['wrong source',x=>{x.env.GITHUB_SHA='b'.repeat(40);}],
 ['wrong event',x=>{x.env.GITHUB_EVENT_NAME='pull_request';}],
 ['producer run reused',x=>{x.env.GITHUB_RUN_ID='31';}],
 ['dirty checkout',x=>{x.clean=false;}],
 ['checkout source drift',x=>{x.checkoutSha='b'.repeat(40);}]
])test('consumer context denies '+name,()=>{const f=hostedContextFixture();change(f);assert.throws(()=>consumerContext(f));});
test('hosted artifact consumer is manually dispatched, read-only and independent from production',()=>{
 const w=readFileSync(new URL('../../.github/workflows/core-greenfield-artifact-review.yml',import.meta.url),'utf8');
 for(const re of [/name: Core Greenfield Artifact Review/,/workflow_dispatch:/,/github\.actor == 'vmtct'/,/contents: read/,/actions: read/,/pull-requests: read/,/greenfield-hosted-artifact-review\.mjs/,/persist-credentials: false/,/test "\$EXPECTED_SHA" = "\$GITHUB_SHA"/])assert.match(w,re);
 assert.doesNotMatch(w,/secrets\.|contents: write|issues: write|actions: write|workflow_run:|wrangler |versions deploy|recover-worker-promotion|environment:/);
});
test('PAP-1017 proposed artifact consumer process scope is static and narrow',async()=>{
 const {findCodexInvocationViolations,PROCESS_LAUNCH_POLICY}=await import('../lib/codex-audit-boundary.mjs');
 const p='scripts/production-authority/greenfield-hosted-artifact-review.mjs';
 assert.deepEqual(PROCESS_LAUNCH_POLICY[p],{apis:['execFileSync'],executables:['git','gh','tar.exe','unzip']});
 const src=readFileSync(new URL('./greenfield-hosted-artifact-review.mjs',import.meta.url),'utf8');
 assert.deepEqual(findCodexInvocationViolations(p,src),[]);
 for(const cmd of ['bash','powershell','cmd.exe','npx','codex','curl','node']){
  const s='import {execFileSync} from "node:child_process";execFileSync('+JSON.stringify(cmd)+',[]);';
  assert.ok(findCodexInvocationViolations(p,s).length>0,cmd);
 }
 assert.ok(findCodexInvocationViolations(p,'import {execFileSync} from "node:child_process";execFileSync(process.env.COMMAND,[]);').length>0);
 assert.ok(findCodexInvocationViolations('scripts/production-authority/unregistered-review.mjs',src).length>0);
});
