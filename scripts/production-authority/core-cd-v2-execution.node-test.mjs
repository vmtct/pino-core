import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {BASELINE} from './core-cd-v2-baseline.mjs';
import {hashBytes,hashCanonical,canonicalJson,noAuthority} from './core-cd-v2-canonical.mjs';
import {validateCandidate} from './core-cd-v2-manifest.mjs';
import {sourceMigrationIndex,reviewMigrationQualification,rehearseSyntheticAdditive,rehearseSyntheticBackfill} from './core-cd-v2-migrations.mjs';
import {createDisposableWriterJournal} from './core-cd-v2-local-journal.mjs';
import {reviewProtectedAdmission,prepareProtectedIntent,reviewEffectReadback,reviewRollbackRequest} from './core-cd-v2-protected.mjs';
const H=x=>(x??'a').repeat(64),S=x=>(x??'b').repeat(40),U=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const NOW='2026-12-11T09:30:00.000Z', BEFORE='2026-12-11T09:29:30.000Z',EXP='2026-12-11T09:45:00.000Z';
const closed=r=>Object.entries(noAuthority).forEach(([k,v])=>assert.equal(r[k],v,k));
const hold=r=>{assert.equal(r.status,'HOLD',JSON.stringify(r));closed(r)};
const files=()=>[{name:'0001_initial.sql',bytes:Buffer.from('CREATE TABLE fixture_items(id INTEGER PRIMARY KEY,label TEXT NOT NULL);\n')},{name:'0002_add.sql',bytes:Buffer.from('ALTER TABLE fixture_items ADD COLUMN extra TEXT;\n')}];
function fixture(tier='R2'){
 const all=files(), sourceFiles=tier==='R1'?all.slice(0,1):all;
 const index=sourceMigrationIndex(sourceFiles),before=index.slice(0,1),delta=index.slice(1);
 const ledger={accountId:BASELINE.accountId,databaseId:BASELINE.d1.id,databaseName:BASELINE.d1.name,rows:[{id:1,name:before[0].name}],observedAt:BEFORE};
 const sourceHistorySha256=hashCanonical(before), proof={kind:'PINO_CORE_MIGRATION_QUALIFICATION_V1',databaseId:BASELINE.d1.id,beforeLedgerSha256:hashCanonical(ledger.rows),deltaSha256:hashCanonical(delta),historicalSourceSha256:sourceHistorySha256,recovery:{bookmarkSha256:H('c'),observedAt:BEFORE,databaseId:BASELINE.d1.id,verificationSha256:H('d')},integrity:{quickCheck:'ok',foreignKeyViolations:0,temporaryRebuildTables:0,schemaSha256:H()},compatibility:{oldVersionId:U(1),newSourceSha:S(),oldRuntimeEvidenceSha256:H(),newRuntimeEvidenceSha256:H(),concurrentWriterEvidenceSha256:H()},portabilitySha256:H(),syntheticRehearsalSha256:H(),backfill:'NONE'};
 const run=(workflow,id)=>({workflow,workflowId:id,runId:id+100,attempt:1,sourceSha:S(),jobIds:[id+1000],receiptSha256:H()});
 const actions=tier==='R2'?['APPLY_EXACT_MIGRATIONS','UPLOAD_NON_SERVING','PROMOTE_EXACT','VERIFY_POSTFLIGHT']:['UPLOAD_NON_SERVING','PROMOTE_EXACT','VERIFY_POSTFLIGHT'];
 const m={kind:'PINO_CORE_CD_V2_CANDIDATE_V1',schemaVersion:1,source:{repository:'vmtct/pino-core',ref:'refs/heads/main',sha:S(),mergePr:10,mergeCommit:S(),controlSha:S('c')},ci:run('.github/workflows/ci.yml',1),staging:{run:run('.github/workflows/candidate-staging-deploy.yml',2),versionId:U(3),deploymentId:U(4),qualifiedBundleSha256:H('b'),configSha256:H('c'),acceptanceSha256:H('d'),securitySha256:H('e')},artifact:{bundleSha256:H('b'),modules:[{name:'index.js',sha256:H()}],lockfileSha256:H(),toolchain:{node:'24.19.0',wrangler:'4.124.0'},productionConfigSha256:H('f')},target:{accountId:BASELINE.accountId,worker:BASELINE.worker,environment:BASELINE.environment,predecessorVersionId:U(1),predecessorDeploymentId:U(2),bindingContractSha256:hashCanonical(BASELINE)},migrations:{before,delta,beforeHead:before.at(-1).name,classification:tier==='R2'?'ADDITIVE_COMPATIBLE':'NONE',qualificationSha256:tier==='R2'?hashCanonical(proof):null},features:{included:['FEATURE-1'],activeHolds:['FEATURE-2'],accepted:[{id:'FEATURE-1',sourceSha:S(),evidenceSha256:H()}],securityEvidenceSha256:H()},dependencies:[{id:'team',repository:'vmtct/pino-team-os',versionId:U(5),deploymentId:U(6),contractSha256:H()}],risk:{tier,safetyClass:tier==='R2'?'C':'B',signals:[tier==='R2'?'DATABASE_OR_DATA_MIGRATION':'BOUNDED_RUNTIME_MUTATION'],structuralChange:false,qualificationSha256:H()},allowedActions:actions,issuedAt:'2026-12-11T09:00:00.000Z',expiresAt:EXP};
 return {manifest:m,sourceFiles,appliedHistoryIndex:before,sourceHistorySha256,ledger,proof,now:NOW};
}
test('R1 exact prefix and R2 bounded additive delta',()=>{
 const r1=reviewMigrationQualification(fixture('R1'));assert.equal(r1.status,'R1_NO_MIGRATION_DELTA_REVIEW_ONLY',r1.reason);closed(r1);assert.equal(r1.steps.length,0);
 const r2=reviewMigrationQualification(fixture());assert.equal(r2.status,'R2_ADDITIVE_DELTA_REVIEW_ONLY',r2.reason);closed(r2);assert.equal(r2.steps[0].ledgerId,2);assert.equal(r2.steps[0].kind,'ADD_NULLABLE_COLUMN');
});
for(const [name,mut] of [
 ['wrong DB',x=>x.ledger.databaseId=U(20)],['stale ledger',x=>x.ledger.observedAt='2026-12-11T09:20:00.000Z'],['missing ledger row',x=>x.ledger.rows=[]],['ledger sequence',x=>x.ledger.rows[0].id=2],['wrong historical name',x=>x.ledger.rows[0].name='0001_other.sql'],['historical bytes changed',x=>x.sourceFiles[0].bytes=Buffer.from('changed')],['history not independently retained',x=>x.appliedHistoryIndex=[]],['wrong history digest',x=>x.sourceHistorySha256=H('b')],['delta changed',x=>x.sourceFiles[1].bytes=Buffer.from('DROP TABLE fixture_items;')],['stale recovery',x=>x.proof.recovery.observedAt='2026-12-11T09:20:00.000Z'],['foreign key failure',x=>x.proof.integrity.foreignKeyViolations=1],['wrong old runtime',x=>x.proof.compatibility.oldVersionId=U(30)],['backfill not separate',x=>x.proof.backfill='RUN'],['unbound proof digest',x=>x.manifest.migrations.qualificationSha256=H('f')]
])test('migration qualification HOLD: '+name,()=>{const x=fixture();mut(x);if(['stale recovery','foreign key failure','wrong old runtime','backfill not separate'].includes(name))x.manifest.migrations.qualificationSha256=hashCanonical(x.proof);hold(reviewMigrationQualification(x))});
test('unsupported SQL holds even with matching source and proof hashes',()=>{
 for(const sql of ['DROP TABLE fixture_items;','ALTER TABLE fixture_items ADD COLUMN x TEXT NOT NULL;','ALTER TABLE fixture_items ADD COLUMN x TEXT; DELETE FROM fixture_items;','CREATE INDEX x ON fixture_items(label);']){
  const x=fixture();x.sourceFiles[1].bytes=Buffer.from(sql);x.manifest.migrations.delta=sourceMigrationIndex(x.sourceFiles).slice(1);x.proof.deltaSha256=hashCanonical(x.manifest.migrations.delta);x.manifest.migrations.qualificationSha256=hashCanonical(x.proof);hold(reviewMigrationQualification(x));
 }
});
test('synthetic migration rollback, lost response, sequential integrity and old-writer compatibility',()=>{
 const rows=[{id:1,label:'synthetic'}],steps=[files()[1],{name:'0003_add.sql',bytes:Buffer.from('ALTER TABLE fixture_items ADD COLUMN second INTEGER;')}];
 const ok=rehearseSyntheticAdditive({rows,steps});assert.equal(ok.status,'SYNTHETIC_ADDITIVE_REHEARSAL_PASS',ok.reason);closed(ok);assert.equal(ok.after.ledger.length,2);
 const fail=rehearseSyntheticAdditive({rows,steps,failAt:2});assert.equal(fail.status,'SYNTHETIC_NOT_APPLIED_STOP',fail.reason);assert.equal(fail.after.ledger.length,1);assert.ok(!fail.after.columns.includes('second'));
 const lost=rehearseSyntheticAdditive({rows,steps,loseResponseAt:1});assert.equal(lost.status,'SYNTHETIC_APPLIED_RECONCILE_STOP',lost.reason);assert.equal(lost.after.ledger.length,1);
 hold(rehearseSyntheticAdditive({rows,steps:[{name:'0002_bad.sql',bytes:Buffer.from('ALTER TABLE other ADD COLUMN x TEXT;')}]}));
});
test('synthetic bounded NULL-only backfill, no replay after lost response',()=>{
 const rows=[{id:1,label:'one',derived:null},{id:2,label:'two',derived:'keep'},{id:3,label:'three',derived:null}],ids=[1,2],value='new';
 const r=rehearseSyntheticBackfill({rows,ids,value});assert.equal(r.status,'SYNTHETIC_BACKFILL_REHEARSAL_PASS',r.reason);closed(r);assert.equal(r.writes,1);assert.equal(r.replayWrites,0);
 const fail=rehearseSyntheticBackfill({rows,ids,value,failBeforeCommit:true});assert.equal(fail.status,'SYNTHETIC_BACKFILL_NOT_APPLIED_STOP');assert.equal(fail.beforeSha256,fail.afterSha256);
 const lost=rehearseSyntheticBackfill({rows,ids,value,loseResponse:true});assert.equal(lost.status,'SYNTHETIC_BACKFILL_APPLIED_RECONCILE_STOP');assert.equal(lost.replayWrites,undefined);
 for(const bad of [[2,1],[1,1],[9],[]])hold(rehearseSyntheticBackfill({rows,ids:bad,value}));
});
function admitted(tier='R2'){
 const f=fixture(tier),m=f.manifest,v=validateCandidate(m);
 const authority={kind:'PINO_CORE_CD_V2_AUTHORITY_V1',repository:m.source.repository,actor:'vmtct',issueNumber:123,sourceSha:m.source.sha,candidateSha256:v.candidateSha256,issuedAt:'2026-12-11T09:10:00.000Z',expiresAt:EXP,allowedActions:[...m.allowedActions]};
 const proofDigests=Object.fromEntries(['artifact','baseline','dependencies','featureAcceptance','migrationQualification','security','writerClosure','window','protectedEnvironment'].map(k=>[k,k==='migrationQualification'&&tier==='R2'?m.migrations.qualificationSha256:H()]));
 const machineRecord={kind:'PINO_CORE_CD_V2_MACHINE_ADMISSION_V1',repository:m.source.repository,workflow:'.github/workflows/core-production-cd.yml',environment:'core-production-cd-v2',runId:99,attempt:1,operationId:U(12),sourceSha:m.source.sha,controlSha:m.source.controlSha,candidateSha256:v.candidateSha256,authoritySha256:hashCanonical(authority),proofSetSha256:hashCanonical(proofDigests),effects:[...m.allowedActions],issuedAt:'2026-12-11T09:20:00.000Z',expiresAt:EXP,humanReviewDisposition:'N/A_BY_SOLO_FOUNDER'};
 return {manifest:m,independentlyReconstructedManifest:structuredClone(m),currentMainSha:m.source.sha,currentControlSha:m.source.controlSha,authority,machineRecord,proofDigests,now:NOW};
}
test('machine admission shape preserves exact authority and duplicate-human-review N/A',()=>{const r=reviewProtectedAdmission(admitted());assert.equal(r.status,'PROTECTED_ADMISSION_SHAPE_REVIEW_ONLY',r.reason);closed(r);assert.equal(r.hostedAdmissionVerified,false);});
for(const [name,mut] of [
 ['wrong candidate',x=>x.machineRecord.candidateSha256=H()],['wrong environment',x=>x.machineRecord.environment='production'],['wrong workflow',x=>x.machineRecord.workflow='other'],['wrong attempt',x=>x.machineRecord.attempt=2],['missing proof',x=>delete x.proofDigests.writerClosure],['altered proof digest',x=>x.proofDigests.security=H('c')],['fabricated human pass',x=>x.machineRecord.humanReviewDisposition='PASS'],['stale machine record',x=>x.machineRecord.expiresAt=NOW],['main drift',x=>x.currentMainSha=S('d')],['unauthorized extra effect',x=>x.machineRecord.effects.push('ROLLBACK')]
])test('protected admission HOLD: '+name,()=>{const x=admitted();mut(x);hold(reviewProtectedAdmission(x))});
const pin=(versionId=U(1),deploymentId=U(2))=>({versionId,deploymentId,trafficPercent:100});
function observation(a,serving=pin()){return {accountId:a.manifest.target.accountId,worker:a.manifest.target.worker,databaseId:BASELINE.d1.id,observedAt:BEFORE,serving,windowProofSha256:a.proofDigests.window,writerClosureSha256:a.proofDigests.writerClosure,bindingContractSha256:a.manifest.target.bindingContractSha256,integritySha256:H(),securitySha256:a.proofDigests.security,dependenciesSha256:a.proofDigests.dependencies,providerRefusal:false};}
function effect(a,intent){
 const m=a.manifest,base={action:intent.request.action,requestSha256:intent.requestSha256,result:'APPLIED',observedAt:BEFORE,evidenceSha256:H(),accountId:m.target.accountId,worker:m.target.worker};
 switch(base.action){
 case 'APPLY_EXACT_MIGRATIONS':return {...base,databaseId:BASELINE.d1.id,appliedIndexSha256:hashCanonical([...m.migrations.before,...m.migrations.delta]),integritySha256:H(),compatibilitySha256:H(),serving:pin()};
 case 'UPLOAD_NON_SERVING':return {...base,versionId:U(9),trafficPercent:0,bundleSha256:m.artifact.bundleSha256,configSha256:m.artifact.productionConfigSha256,perimeterSha256:H(),serving:pin()};
 case 'PROMOTE_EXACT':return {...base,versionId:U(9),deploymentId:U(10),trafficPercent:100,configSha256:m.artifact.productionConfigSha256,perimeterSha256:H()};
 case 'VERIFY_POSTFLIGHT':return {...base,serving:pin(U(9),U(10)),integritySha256:H(),dependencyReadbackSha256:H(),authenticatedJourneySha256:H(),negativeAclSha256:H(),cleanupSha256:H(),productAcceptanceSha256:a.proofDigests.featureAcceptance};
 }
}
function start(a,j){
 const s=j.read().state,ar=reviewProtectedAdmission(a);
 assert.equal(ar.status,'PROTECTED_ADMISSION_SHAPE_REVIEW_ONLY',ar.reason);
 const e={kind:'ACQUIRE',expectedRevision:s.revision,now:NOW,owner:ar.owner,independentIdleProofSha256:H()};
 const r=j.apply(e);assert.equal(r.status,'LOCAL_ATOMIC_CAS_COMMITTED',r.reason);closed(r);return {state:r.state,event:e};
}
const useJournal=fn=>{const h=createDisposableWriterJournal();let a,b;try{a=h.open();b=h.open();return fn(h,a,b);}finally{a?.close();b?.close();h.cleanup();}};
function intent(a,state,action,priorEffects={},obs=observation(a)){return prepareProtectedIntent({manifest:a.manifest,state,admissionInput:a,observation:obs,priorEffects,action,now:NOW});}
function seal(j,s,e){const r=j.apply(e);assert.equal(r.status,'LOCAL_ATOMIC_CAS_COMMITTED',r.reason);closed(r);assert.equal(r.state.revision,s.revision+1);return r.state;}
test('atomic SQLite CAS is durable across independent connections and replay is rejected',()=>useJournal((h,j,k)=>{
 const a=admitted(),{state,event}=start(a,j);
 assert.deepEqual(k.read().state,state);hold(k.apply(event));const other=h.open();try{assert.deepEqual(other.read().state,state);}finally{other.close();}
}));
for(const tier of ['R1','R2'])test(tier+' protected intent -> atomic arm -> independent readback -> terminal synthetic control',()=>useJournal((h,j,k)=>{
 const a=admitted(tier);let {state}=start(a,j);const priorEffects={};
 for(const action of a.manifest.allowedActions){
  const obs=observation(a,action==='VERIFY_POSTFLIGHT'?pin(U(9),U(10)):pin());
  const prepared=intent(a,state,action,priorEffects,obs);assert.equal(prepared.status,'PROTECTED_INTENT_PREPARED_ONLY',prepared.reason);closed(prepared);assert.equal(prepared.sendable,false);
  state=seal(j,state,prepared.event);assert.deepEqual(k.read().state,state);
  const proof=effect(a,prepared),r=reviewEffectReadback({manifest:a.manifest,state,request:prepared.request,observation:proof,now:NOW});
  assert.equal(r.status,'EFFECT_SHAPE_RECONCILED_ONLY',r.reason);closed(r);state=seal(k,state,r.event);
  if(action==='APPLY_EXACT_MIGRATIONS')priorEffects.migration=proof;if(action==='UPLOAD_NON_SERVING')priorEffects.upload=proof;if(action==='PROMOTE_EXACT')priorEffects.promotion=proof;
 }
 const e={kind:'RELEASE',expectedRevision:state.revision,now:NOW,operationId:state.owner.operationId,authoritySha256:state.owner.authoritySha256,terminal:'COMPLETE',terminalProofSha256:H(),cleanupProofSha256:H()};state=seal(j,state,e);assert.equal(state.phase,'IDLE');assert.equal(state.retired.length,1);
}));
test('unknown effect remains durable on reconnect, blocks re-arm and release',()=>useJournal((h,j,k)=>{
 const a=admitted('R1');let {state}=start(a,j);const p=intent(a,state,'UPLOAD_NON_SERVING');assert.equal(p.status,'PROTECTED_INTENT_PREPARED_ONLY',p.reason);state=seal(j,state,p.event);
 const r=reviewEffectReadback({manifest:a.manifest,state,request:p.request,observation:null,now:NOW});hold(r);assert.equal(r.event.result,'UNKNOWN');state=seal(k,state,r.event);
 assert.equal(j.read().state.phase,'RECONCILING');hold(intent(a,state,'UPLOAD_NON_SERVING'));
 hold(j.apply({kind:'RELEASE',expectedRevision:state.revision,now:EXP,operationId:state.owner.operationId,authoritySha256:state.owner.authoritySha256,terminal:'ABORTED',terminalProofSha256:H(),cleanupProofSha256:H()}));
 const other=h.open();try{assert.deepEqual(other.read().state,state);}finally{other.close();}
}));
test('provider refusal, stale or changed predecessor, wrong order all prevent arming',()=>useJournal((h,j)=>{
 const a=admitted('R1'),{state}=start(a,j);
 for(const mutate of [o=>o.providerRefusal=true,o=>o.observedAt='2026-12-11T09:00:00.000Z',o=>o.serving=pin(U(30)),o=>o.writerClosureSha256=H('d'),o=>o.databaseId=U(30)]){const o=observation(a);mutate(o);hold(intent(a,state,'UPLOAD_NON_SERVING',{},o));}
 hold(intent(a,state,'PROMOTE_EXACT'));hold(reviewRollbackRequest());assert.equal(j.read().state.revision,state.revision);
}));
test('wrong uploaded bytes or nonzero traffic yields UNKNOWN not retry authority',()=>useJournal((h,j)=>{
 const a=admitted('R1');let {state}=start(a,j);const p=intent(a,state,'UPLOAD_NON_SERVING');state=seal(j,state,p.event);
 for(const mutate of [o=>o.bundleSha256=H('c'),o=>o.trafficPercent=100,o=>o.versionId=U(1),o=>o.serving=pin(U(30)),o=>delete o.perimeterSha256]){const o=effect(a,p);mutate(o);const r=reviewEffectReadback({manifest:a.manifest,state,request:p.request,observation:o,now:NOW});hold(r);assert.equal(r.event.result,'UNKNOWN');}
}));
test('no historical SQL replays: exact source index of pinned main tree',()=>{
 const ref='d19408beaf13deaa66b873160b38f27dbabd7eb2';
 const paths=execFileSync('git',['ls-tree','-r','--name-only',ref,'--','migrations'],{encoding:'utf8'}).trim().split(/\r?\n/).filter(x=>x.endsWith('.sql'));
 const req=Buffer.from(paths.map(x=>ref+':'+x).join('\n')+'\n');
 const bytes=execFileSync('git',['cat-file','--batch'],{input:req,maxBuffer:32*1024*1024});
 let off=0;const source=paths.map(path=>{
  const end=bytes.indexOf(10,off),header=bytes.subarray(off,end).toString('ascii').split(' ');assert.equal(header[1],'blob');const n=Number(header[2]);assert.ok(Number.isSafeInteger(n)&&n>0);
  off=end+1;const content=bytes.subarray(off,off+n);off+=n;assert.equal(bytes[off++],10);return {name:path.split('/').at(-1),bytes:content};
 });
 assert.equal(off,bytes.length);const index=sourceMigrationIndex(source);assert.equal(index.length,219);assert.equal(index.at(-1).name,'0221_workforce_staff_current_bank_profile.sql');
});

import {HISTORICAL_0095,assertMigrationOrder} from './core-cd-v2-migration-order.mjs';
import {prepareProtectedTerminal} from './core-cd-v2-protected.mjs';
test('exact historical 0095 pair only; future duplicate and historical hash drift HOLD',()=>{
 assert.doesNotThrow(()=>assertMigrationOrder(HISTORICAL_0095,{historical:true}));
 assert.throws(()=>assertMigrationOrder(HISTORICAL_0095));
 assert.throws(()=>assertMigrationOrder([{...HISTORICAL_0095[0],sha256:H('d')},HISTORICAL_0095[1]],{historical:true}));
 assert.throws(()=>assertMigrationOrder([...HISTORICAL_0095,{name:'0095_znew.sql',sha256:H()}],{historical:true}));
 const x=fixture('R1');x.manifest.migrations.before=[...HISTORICAL_0095];x.manifest.migrations.beforeHead=HISTORICAL_0095.at(-1).name;
 assert.equal(validateCandidate(x.manifest).status,'IMMUTABLE_CANDIDATE_REVIEW_ONLY');
 const y=fixture();y.manifest.migrations.before=[HISTORICAL_0095[0]];y.manifest.migrations.beforeHead=HISTORICAL_0095[0].name;y.manifest.migrations.delta=[HISTORICAL_0095[1]];
 assert.throws(()=>validateCandidate(y.manifest));
});
const terminalObservation=(s,serving=pin(),cleanupSha256=H())=>({operationId:s.owner.operationId,candidateSha256:s.owner.candidateSha256,observedAt:BEFORE,serving,cleanupSha256,terminalAuditSha256:H(),noFurtherEffectsSha256:H()});
test('terminal guard permits only independently shaped no-effect abort or complete postflight',()=>useJournal((h,j)=>{
 const a=admitted('R1');let {state}=start(a,j);
 let t=prepareProtectedTerminal({manifest:a.manifest,state,terminal:'ABORTED',observation:terminalObservation(state),now:NOW});
 assert.equal(t.status,'TERMINAL_EVENT_PREPARED_ONLY',t.reason);closed(t);
 hold(prepareProtectedTerminal({manifest:a.manifest,state,terminal:'COMPLETE',observation:terminalObservation(state),now:NOW}));
 const p=intent(a,state,'UPLOAD_NON_SERVING');state=seal(j,state,p.event);
 hold(prepareProtectedTerminal({manifest:a.manifest,state,terminal:'ABORTED',observation:terminalObservation(state),now:NOW}));
 const r=reviewEffectReadback({manifest:a.manifest,state,request:p.request,observation:effect(a,p),now:NOW});state=seal(j,state,r.event);
 hold(prepareProtectedTerminal({manifest:a.manifest,state,terminal:'ABORTED',observation:terminalObservation(state),now:NOW}));
}));
test('terminal completion binds authenticated postflight and cleanup proof',()=>useJournal((h,j)=>{
 const a=admitted('R1');let {state}=start(a,j),postflightProof;const priorEffects={};
 for(const action of a.manifest.allowedActions){const p=intent(a,state,action,priorEffects,observation(a,action==='VERIFY_POSTFLIGHT'?pin(U(9),U(10)):pin()));assert.equal(p.status,'PROTECTED_INTENT_PREPARED_ONLY',p.reason);state=seal(j,state,p.event);const proof=effect(a,p),r=reviewEffectReadback({manifest:a.manifest,state,request:p.request,observation:proof,now:NOW});state=seal(j,state,r.event);if(action==='UPLOAD_NON_SERVING')priorEffects.upload=proof;if(action==='PROMOTE_EXACT')priorEffects.promotion=proof;if(action==='VERIFY_POSTFLIGHT')postflightProof=proof;}
 const input={manifest:a.manifest,state,terminal:'COMPLETE',observation:terminalObservation(state,pin(U(9),U(10)),postflightProof.cleanupSha256),postflightProof,now:NOW};
 hold(prepareProtectedTerminal({...input,observation:{...input.observation,cleanupSha256:H('e')}}));
 hold(prepareProtectedTerminal({...input,postflightProof:{...postflightProof,negativeAclSha256:H('f')}}));
 const r=prepareProtectedTerminal(input);assert.equal(r.status,'TERMINAL_EVENT_PREPARED_ONLY',r.reason);closed(r);state=seal(j,state,r.event);assert.equal(state.phase,'IDLE');
}));

import {createSyntheticProtectedHost} from './core-cd-v2-host.mjs';
import {createNativeReadTransport} from './core-cd-v2-native-read.mjs';
import {captureBuildOncePack,prepareStagingRuntimeReceipt} from './core-cd-v2-producer.mjs';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const nativeTokens={githubReadToken:'synthetic-gh-read-token',cloudflareReadToken:'synthetic-cf-read-token'};
const jsonResponse=o=>new Response(JSON.stringify(o),{status:200,headers:{'content-type':'application/json'}});
test('native read transport pins exact GET origin and does not forward bearer on artifact redirect',async()=>{
 const calls=[],fetchImpl=async(url,init)=>{
  calls.push({url,init});
  if(url.endsWith('/zip'))return new Response(null,{status:302,headers:{location:'https://synthetic.blob.core.windows.net/path?synthetic=1'}});
  if(url.startsWith('https://synthetic.blob.core.windows.net/'))return new Response(Buffer.from('synthetic archive'),{status:200});
  return jsonResponse({success:true});
 };
 const n=createNativeReadTransport({...nativeTokens,fetchImpl});
 closed(n);assert.equal(n.protectedHostVerified,false);
 await n.readGithub('/repos/vmtct/pino-core/git/ref/heads/main');
 await n.readGithub('/repos/vmtct/pino-core/actions/workflows/ci.yml');
 await n.readGithub('/repos/vmtct/pino-core/actions/runs/123/attempts/1/jobs?per_page=100');
 await n.readCloudflare({method:'GET',path:'/accounts/'+BASELINE.accountId+'/workers/workers/pino-core-staging/versions/'+U(3),query:{include:'modules'}});
 assert.deepEqual(await n.downloadZip(123),Buffer.from('synthetic archive'));
 assert.ok(calls.every(c=>c.init.method==='GET'&&c.init.redirect==='manual'));
 assert.equal(calls[0].init.headers.Authorization,'Bearer '+nativeTokens.githubReadToken);
 assert.equal(calls[3].init.headers.Authorization,'Bearer '+nativeTokens.cloudflareReadToken);
 assert.equal(calls.at(-1).init.headers.Authorization,undefined);
 const count=calls.length;
 for(const path of ['/repos/vmtct/pino-core/actions/workflows/evil.yml','/repos/other/project/git/ref/heads/main','/repos/vmtct/pino-core/actions/runs/123/../../secrets','https://evil.invalid','/repos/vmtct/pino-core/actions/runs/123?token=x'])await assert.rejects(()=>n.readGithub(path));
 await assert.rejects(()=>n.readCloudflare({method:'POST',path:'/accounts/'+BASELINE.accountId+'/workers/scripts/pino-core/versions',query:{include:'modules'}}));
 assert.equal(calls.length,count);
});
test('native transport fails closed on provider refusal or unapproved redirect without replay',async()=>{
 let nCalls=0;const n=createNativeReadTransport({...nativeTokens,fetchImpl:async()=>{nCalls++;return new Response('denied',{status:403});}});
 await assert.rejects(()=>n.readGithub('/repos/vmtct/pino-core/git/ref/heads/main'),/NATIVE_GET_NOT_200/);assert.equal(nCalls,1);
 for(const loc of ['http://synthetic.blob.core.windows.net/a','https://blob.core.windows.net.evil.invalid/a','https://user@synthetic.blob.core.windows.net/a','https://evil.invalid/a']){
  let count=0;const x=createNativeReadTransport({...nativeTokens,fetchImpl:async()=>{count++;return new Response(null,{status:302,headers:{location:loc}});}});
  await assert.rejects(()=>x.downloadZip(123));assert.equal(count,1);
 }
});
test('build-once capture and native receipt preparation use exactly captured bytes',()=>{
 const root=mkdtempSync(join(tmpdir(),'pino-cd-v2-build-'));
 try{
  mkdirSync(join(root,'modules'));const moduleBytes=Buffer.from('export default {};'),wasm=Buffer.from([0,97,115,109,1,0,0,0]);
  writeFileSync(join(root,'index.js'),moduleBytes);writeFileSync(join(root,'modules','a.wasm'),wasm);
  const declaredModules=[{name:'index.js',contentType:'application/javascript+module'},{name:'modules/a.wasm',contentType:'application/wasm'}];
  const input={buildRoot:root,declaredModules,sourceSha:S(),lockfileBytes:Buffer.from('synthetic lock'),toolchain:{node:'24.19.0',wrangler:'4.124.0'},mainModule:'index.js'};
  const p=captureBuildOncePack(input);assert.equal(p.status,'BUILD_ONCE_PACK_CAPTURED_REVIEW_ONLY',p.reason);closed(p);
  const rb={worker:'pino-core-staging',versionId:U(3),deploymentId:U(4),trafficPercent:100,mainModule:'index.js',modules:[{...declaredModules[0],bytes:moduleBytes},{...declaredModules[1],bytes:wasm}],before:pin(U(3),U(4)),after:pin(U(3),U(4)),complete:true};
  const q={packBytes:p.bytes,artifactId:123,workflowId:456,runId:789,attempt:1,stagingConfigBytes:Buffer.from('synthetic staging config'),readback:rb};
  const r=prepareStagingRuntimeReceipt(q);assert.equal(r.status,'STAGING_RUNTIME_RECEIPT_PREPARED_ONLY',r.reason);closed(r);assert.equal(r.receipt.artifactId,123);assert.equal(r.receipt.bundleSha256,p.bundleSha256);assert.equal(hashBytes(r.bytes),r.receiptSha256);
  hold(prepareStagingRuntimeReceipt({...q,readback:{...rb,after:pin(U(30),U(4))}}));
  hold(prepareStagingRuntimeReceipt({...q,readback:{...rb,modules:[{...rb.modules[0],bytes:Buffer.from('changed')},rb.modules[1]]}}));
  writeFileSync(join(root,'unlisted.txt'),'unexpected');hold(captureBuildOncePack(input));
  rmSync(join(root,'unlisted.txt'));hold(captureBuildOncePack({...input,declaredModules:[...declaredModules,{name:'../escape.js',contentType:'application/javascript+module'}]}));
 }finally{rmSync(root,{recursive:true,force:true});}
});
function authorityStatus(a,status='ACTIVE'){return {candidateSha256:a.machineRecord.candidateSha256,authoritySha256:hashCanonical(a.authority),currentMainSha:a.currentMainSha,currentControlSha:a.currentControlSha,observedAt:BEFORE,status,providerStop:false,nativeAuthorityReadbackSha256:H()};}
const useHost=fn=>{const h=createSyntheticProtectedHost();let j,k;try{j=h.open();k=h.open();return fn(h,j,k);}finally{j?.close();k?.close();h.cleanup();}};
function hostStart(a,j){
 const r=j.submit({kind:'ACQUIRE',admission:a,authorityStatus:authorityStatus(a),idleProofSha256:H()},NOW,0);
 assert.equal(r.status,'SYNTHETIC_CONTROL_COMMITTED',r.reason);closed(r);return r.state;
}
function hostArm(a,j,s,action,obs=observation(a),as=authorityStatus(a)){
 return j.prepareArm({admission:a,authorityStatus:as,observation:obs,action,now:NOW,expectedRevision:s.revision});
}
for(const tier of ['R1','R2'])test('integrated '+tier+' host retains complete intent/readback evidence through restart',()=>useHost((h,j,k)=>{
 const a=admitted(tier);let s=hostStart(a,j);assert.equal(k.read().releasePhase,'ADMITTED_SYNTHETIC_ONLY');
 for(const action of a.manifest.allowedActions){
  const p=hostArm(a,j,s,action,observation(a,action==='VERIFY_POSTFLIGHT'?pin(U(9),U(10)):pin()));
  assert.equal(p.status,'SYNTHETIC_CONTROL_COMMITTED',p.reason);closed(p);s=p.state;
  const r=k.read();assert.equal(r.history.at(-1).details.kind,'ARM');assert.deepEqual(r.history.at(-1).details.request,p.request);assert.equal(r.state.armed.requestSha256,hashCanonical(p.request));
  const proof=effect(a,{request:p.request,requestSha256:hashCanonical(p.request)});
  const q=k.submit({kind:'RECONCILE',request:p.request,observation:proof,observer:'SYNTHETIC_INDEPENDENT_READBACK'},NOW,s.revision);
  assert.equal(q.status,'SYNTHETIC_CONTROL_COMMITTED',q.reason);s=q.state;
  assert.deepEqual(j.read().history.at(-1).details.observation,proof);
 }
 const t=j.submit({kind:'RELEASE',terminal:'COMPLETE',observation:terminalObservation(s,pin(U(9),U(10)),H())},NOW,s.revision);
 assert.equal(t.status,'SYNTHETIC_CONTROL_COMMITTED',t.reason);assert.equal(t.releasePhase,'RELEASED_SYNTHETIC_ONLY');closed(t);
 const other=h.open();try{assert.equal(other.read().chainSha256,t.chainSha256);assert.equal(other.read().history.length,2+a.manifest.allowedActions.length*2);}finally{other.close();}
}));
test('host rejects revoked/superseded authority and stale CAS, preserves UNKNOWN across reopen',()=>useHost((h,j,k)=>{
 const a=admitted('R1');let s=hostStart(a,j);
 for(const status of ['REVOKED','SUPERSEDED','UNKNOWN'])hold(hostArm(a,j,s,'UPLOAD_NON_SERVING',observation(a),authorityStatus(a,status)));
 const stop={...authorityStatus(a),providerStop:true};hold(hostArm(a,j,s,'UPLOAD_NON_SERVING',observation(a),stop));
 const p=hostArm(a,j,s,'UPLOAD_NON_SERVING');assert.equal(p.status,'SYNTHETIC_CONTROL_COMMITTED',p.reason);hold(hostArm(a,k,s,'UPLOAD_NON_SERVING'));s=p.state;
 const forged={...p.request,scope:{...p.request.scope,trafficPercent:100}};hold(k.submit({kind:'RECONCILE',request:forged,observation:null,observer:'SYNTHETIC_INDEPENDENT_READBACK'},NOW,s.revision));
 const q=k.submit({kind:'RECONCILE',request:p.request,observation:null,observer:'SYNTHETIC_INDEPENDENT_READBACK'},NOW,s.revision);
 assert.equal(q.status,'SYNTHETIC_EFFECT_UNKNOWN_HOLD',q.reason);assert.equal(q.releasePhase,'RECONCILING');closed(q);s=q.state;
 hold(hostArm(a,j,s,'UPLOAD_NON_SERVING'));hold(j.submit({kind:'RELEASE',terminal:'ABORTED',observation:terminalObservation(s)},NOW,s.revision));
 const other=h.open();try{assert.equal(other.read().releasePhase,'RECONCILING');assert.deepEqual(other.read().history.at(-2).details.request,p.request);}finally{other.close();}
 // Recovery readback can resolve the prior effect, but never grants new arm.
 const proof=effect(a,{request:p.request,requestSha256:hashCanonical(p.request)});
 const rr=k.submit({kind:'RECONCILE',request:p.request,observation:proof,observer:'SYNTHETIC_INDEPENDENT_READBACK'},NOW,s.revision);
 assert.equal(rr.status,'SYNTHETIC_CONTROL_COMMITTED',rr.reason);hold(hostArm(a,j,rr.state,'PROMOTE_EXACT',observation(a),authorityStatus(a,'REVOKED')));
}));
