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
