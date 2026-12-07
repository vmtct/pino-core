import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildCandidateRehearsalRequest,issueTitle,workflowPath,repo,repoId,founderId} from './greenfield-candidate-rehearsal-admission.mjs';
import {collectCandidateRehearsalReview,reviewCandidateRehearsalPayload} from './greenfield-candidate-release-evidence.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const core='a'.repeat(40),dig='d'.repeat(64),runId=23,artifactId=24,issueNumber=25;
const expected=buildCandidateRehearsalRequest(core),{plan,planSha256}=expected;
const actor={login:'vmtct',id:founderId},repository={full_name:repo,id:repoId},file='core-greenfield-protected-candidate-rehearsal.yml';
const noRelease={releaseAuthorized:false,reopenAuthorized:false,rollbackAuthorized:false};
const centerId=plan.founderReceipt.id;
function payload(){
 const part=status=>({status,centerId,writeAttempted:true,outcomeUncertain:false,sessionClosed:true,fixtureRecordsRetained:true,...noRelease});
 const bundles=Object.fromEntries(['core','team','evaluator'].map(k=>[k,{sha:plan[k+'Sha'],lockSha256:dig,sha256:dig,...(k==='team'?{generatedAssetSha256:dig}:{})}]));
 const receipt={status:'CANDIDATE_PROTECTED_REHEARSAL_VERIFIED',productionHold:true,centerId,writeAttempted:true,
  identity:{status:'CANDIDATE_IDENTITY_REHEARSAL_VERIFIED',centerId,writeAttempted:true,staffBo:{...part('CANDIDATE_STAFF_BO_REHEARSAL_VERIFIED'),privateHoIngressVerified:true},hoTos:part('CANDIDATE_CORE_HO_TOS_REHEARSAL_VERIFIED'),...noRelease},
  media:{status:'CANDIDATE_PRIVATE_MEDIA_BINDINGS_VERIFIED',writeAttempted:true,outcomeUncertain:false,sessionClosed:true,fixturesRemoved:true,...noRelease},
  evaluator:{status:'CANDIDATE_EVALUATOR_DENIAL_VERIFIED',coreCode:'ACCESS_PRINCIPAL_UNKNOWN'},coreSha:core,planSha256,baselineSnapshotRunId:plan.snapshot.runId,
  bundleDigests:{core:dig,team:dig,evaluator:dig},...noRelease};
 return {receipt,bundles,expected};
}
function crc32(b){let crc=-1;for(const byte of b){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^-1)>>>0;}
function zip(entries){
 const local=[],central=[];let offset=0;
 for(const [name,value] of entries){
  const n=Buffer.from(name),bytes=Buffer.from(JSON.stringify(value)),crc=crc32(bytes),l=Buffer.alloc(30),c=Buffer.alloc(46);
  l.writeUInt32LE(0x04034b50);l.writeUInt16LE(20,4);l.writeUInt32LE(crc,14);l.writeUInt32LE(bytes.length,18);l.writeUInt32LE(bytes.length,22);l.writeUInt16LE(n.length,26);
  c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt32LE(crc,16);c.writeUInt32LE(bytes.length,20);c.writeUInt32LE(bytes.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
  local.push(l,n,bytes);central.push(c,n);offset+=l.length+n.length+bytes.length;
 }
 const e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(entries.length,8);e.writeUInt16LE(entries.length,10);
 e.writeUInt32LE(central.reduce((s,x)=>s+x.length,0),12);e.writeUInt32LE(offset,16);return Buffer.concat([...local,...central,e]);
}
function fixture(change=()=>{},extra=[]){
 const p=payload();change(p);
 const archive=zip([['greenfield-protected-candidate-rehearsal.json',p.receipt],['candidate-rehearsal-bundles/manifest.json',p.bundles],...extra]);
 const context={status:'REQUEST_CONTEXT_REVIEW_ONLY',releaseAuthorized:false,fields:{CONFIRM:'RELEASE_GREENFIELD_CLEAN_CUTOVER_OPTION_A',SOURCE_RUN_ID:'100',SOURCE_ARTIFACT_ID:'101',REVIEW_RUN_ID:'102',REVIEW_ARTIFACT_ID:'103',TEAM_CI_RUN_ID:'201',TEAM_BUILD_RUN_ID:'202',TEAM_STAGING_CD_RUN_ID:'203',EVALUATOR_AUTHORITY_RUN_ID:'204',EVALUATOR_CI_RUN_ID:'206',CANDIDATE_REHEARSAL_ISSUE_NUMBER:String(issueNumber),CANDIDATE_REHEARSAL_RUN_ID:String(runId),CANDIDATE_REHEARSAL_ARTIFACT_ID:String(artifactId),CANDIDATE_REHEARSAL_ARCHIVE_SHA256:hash(archive),CANDIDATE_REHEARSAL_PLAN_SHA256:planSha256,TARGET_SNAPSHOT_RUN_ID:'26',TARGET_SNAPSHOT_ARTIFACT_ID:'27',TARGET_SNAPSHOT_ARCHIVE_SHA256:dig,CORE_SHA:core,TEAM_SHA:plan.teamSha,EVALUATOR_SHA:plan.evaluatorSha,CANDIDATE_DB:plan.target.candidateDb,OLD_DB:plan.target.oldDb,MEDIA:plan.target.media,MEMBER_MEDIA:plan.target.memberMedia,STAFF_DOCUMENTS:plan.target.staffDocuments,PREDECESSOR_VERSION:plan.predecessor.version,PREDECESSOR_DEPLOYMENT:plan.predecessor.deployment}};
 const targetSnapshot={status:'REVIEW_POST_REHEARSAL_V2_SNAPSHOT_ONLY',sourceSha:core,candidateDbId:plan.target.candidateDb,runId:26,artifactId:27,archiveSha256:dig,observedAt:'2026-12-07T10:05:00Z',releaseAuthorized:false,providerMutationAuthorized:false};
 const run={id:runId,workflow_id:7,path:workflowPath,head_sha:core,head_branch:'main',event:'issues',run_attempt:1,status:'completed',conclusion:'success',repository,head_repository:repository,actor,triggering_actor:actor,display_title:'Protected candidate rehearsal #25 @ '+core,created_at:'2026-12-07T10:00:00Z',updated_at:'2026-12-07T10:04:00Z'};
 const issue={id:2025,number:issueNumber,user:actor,title:issueTitle,body:expected.body};
 const job={name:'protected-candidate-rehearsal',run_id:runId,run_attempt:1,head_sha:core,status:'completed',conclusion:'success',steps:['Run actions/checkout@v4','Run actions/setup-node@v4','Test exact candidate admission and proxy','Checkout pinned public Worker sources','Build and hash exact runner-local Worker bundles','Execute candidate-only rehearsal','Preserve protected candidate rehearsal receipt'].map(name=>({name,status:'completed',conclusion:'success'}))};
 const a={id:artifactId,name:'greenfield-protected-candidate-rehearsal-23-1',expired:false,size_in_bytes:archive.length,digest:'sha256:'+hash(archive),created_at:'2026-12-07T10:03:50Z',expires_at:'2026-12-14T10:03:50Z',workflow_run:{id:runId,repository_id:repoId,head_repository_id:repoId,head_branch:'main',head_sha:core}};
 const listing={total_count:1,workflow_runs:[structuredClone(run)]};
 const data={['actions/workflows/'+file]:{id:7,path:workflowPath,state:'active'},['actions/workflows/'+file+'/runs?head_sha='+core+'&branch=main&event=issues&per_page=100']:listing,['actions/runs/'+runId]:run,['issues/'+issueNumber]:issue,['actions/runs/'+runId+'/attempts/1/jobs?per_page=100']:{total_count:1,jobs:[job]},['actions/runs/'+runId+'/artifacts?per_page=100']:{total_count:1,artifacts:[structuredClone(a)]},['actions/artifacts/'+artifactId]:a,'git/ref/heads/main':{object:{sha:core}}};
 return {context,targetSnapshot,api:p=>data[p],fetchArchive:id=>{assert.equal(id,artifactId);return archive;},now:Date.parse('2026-12-07T10:06:00Z'),run,issue,job,a,listing,data};
}
test('consume exact v2 protected rehearsal and later exact target snapshot',()=>{
 const r=collectCandidateRehearsalReview(fixture());
 assert.equal(r.status,'REVIEW_EXACT_CANDIDATE_REHEARSAL_ONLY',r.reason);assert.equal(r.runId,runId);assert.equal(r.fixtureGeneration,'retained-v2');assert.equal(r.releaseAuthorized,false);assert.equal(r.snapshotRunId,26);
});
for(const [name,change] of [
 ['failed protected receipt',p=>{p.receipt.status='HOLD';}],
 ['wrong plan',p=>{p.receipt.planSha256=dig;}],
 ['HO missing',p=>{p.receipt.identity.staffBo.privateHoIngressVerified=false;}],
 ['open session',p=>{p.receipt.identity.hoTos.sessionClosed=false;}],
 ['uncertain writes',p=>{p.receipt.identity.staffBo.outcomeUncertain=true;}],
 ['private media not removed',p=>{p.receipt.media.fixturesRemoved=false;}],
 ['evaluator false',p=>{p.receipt.evaluator.status='HOLD';}],
 ['wrong Team SHA',p=>{p.bundles.team.sha=core;}],
 ['forged authority',p=>{p.receipt.releaseAuthorized=true;}],
])test('payload HOLD: '+name,()=>assert.throws(()=>reviewCandidateRehearsalPayload((()=>{const p=payload();change(p);return p;})()),/CANDIDATE_RELEASE_/));
for(const [name,change] of [
 ['run failed',f=>{f.run.conclusion='failure';}],
 ['approved QA archive drift',f=>{f.context.fields.CANDIDATE_REHEARSAL_ARCHIVE_SHA256='e'.repeat(64);}],
 ['approved snapshot archive drift',f=>{f.targetSnapshot.archiveSha256='e'.repeat(64);}],
 ['approved issue drift',f=>{f.context.fields.CANDIDATE_REHEARSAL_ISSUE_NUMBER='999';}],
 ['stale snapshot',f=>{f.targetSnapshot.observedAt='2026-12-07T10:03:00Z';}],
 ['wrong snapshot',f=>{f.targetSnapshot.status='REVIEW_POST_BOOTSTRAP_SNAPSHOT_ONLY';}],
 ['edited issue',f=>{f.issue.body+=' changed';}],
 ['job execute failed',f=>{f.job.steps.at(-2).conclusion='failure';}],
 ['newer run',f=>{f.listing.workflow_runs.push({...f.run,id:99,status:'in_progress'});f.listing.total_count++;}],
 ['expired archive',f=>{f.a.expired=true;}],
 ['digest mismatch',f=>{f.a.digest='sha256:'+dig;}],
 ['late main drift',f=>{f.data['git/ref/heads/main'].object.sha='b'.repeat(40);}],
])test('provenance HOLD: '+name,()=>{const f=fixture();change(f);const r=collectCandidateRehearsalReview(f);assert.equal(r.status,'HOLD');assert.equal(r.releaseAuthorized,false);});
function addSkippedIssueRun(f){
 const id=99,number=98;
 f.listing.workflow_runs.unshift({...f.run,id,display_title:'Protected candidate rehearsal #98 @ '+core,conclusion:'skipped'});
 f.listing.total_count++;
 f.data['issues/'+number]={id:2098,number,user:actor,title:'[GPT] Core greenfield production release'};
 const job={...f.job,run_id:id,conclusion:'skipped',steps:[]};
 f.data['actions/runs/'+id+'/attempts/1/jobs?per_page=100']={total_count:1,jobs:[job]};
 return {issue:f.data['issues/'+number],job,run:f.listing.workflow_runs[0]};
}
test('release and reopen issues that never executed the rehearsal do not supersede the pinned run',()=>{
 for(const title of ['[GPT] Core greenfield production release','[GPT] Core greenfield production reopen']){
  const f=fixture();addSkippedIssueRun(f).issue.title=title;
  const r=collectCandidateRehearsalReview(f);
  assert.equal(r.status,'REVIEW_EXACT_CANDIDATE_REHEARSAL_ONLY',r.reason);
  assert.equal(r.runId,runId);
 }
});
for(const [name,change] of [
 ['skipped candidate issue',x=>{x.issue.title=issueTitle;}],
 ['unverified issue',x=>{x.issue.number=123;}],
 ['job has steps',x=>{x.job.steps=[{name:'candidate step'}];}],
 ['run failed',x=>{x.run.conclusion='failure';}],
])test('newer run remains authoritative when '+name,()=>{
 const f=fixture();change(addSkippedIssueRun(f));
 assert.equal(collectCandidateRehearsalReview(f).reason,'CANDIDATE_RELEASE_RUN_HOLD');
});
test('unexpected ZIP member refused',()=>assert.equal(collectCandidateRehearsalReview(fixture(()=>{},[['unexpected.json',{}]])).status,'HOLD'));

test('fresh release snapshot can requalify rehearsal after verifier-only commits',()=>{
 const f=parityFixture();
 const r=collectCandidateRehearsalReview(f);
 assert.equal(r.status,'REVIEW_EXACT_CANDIDATE_REHEARSAL_ONLY',r.reason);
 assert.equal(r.coreSha,f.context.fields.CORE_SHA);
 assert.equal(r.rehearsalCoreSha,core);
});
for(const [name,edit] of [
 ['runtime byte drift',f=>{f.tree.tree[1].sha='9'.repeat(40);}],
 ['incomplete tree',f=>{f.tree.truncated=true;}],
 ['candidate workflow drift',f=>{f.tree.tree.push({path:workflowPath,type:'blob',mode:'100644',sha:'9'.repeat(40)});}],
 ['unrelated history',f=>{f.range.merge_base_commit.sha='9'.repeat(40);}],
 ['newer failed rehearsal',f=>{f.listingNew.workflow_runs.push({...f.run,id:101,head_sha:f.context.fields.CORE_SHA,conclusion:'failure'});f.listingNew.total_count++;}],
 ['old snapshot substituted',f=>{f.targetSnapshot.sourceSha=core;}],
])test('cross-source requalification HOLD: '+name,()=>{
 const f=parityFixture();edit(f);
 assert.equal(collectCandidateRehearsalReview(f).status,'HOLD');
});
function parityFixture(){
 const f=fixture(),next='f'.repeat(40),oldTree='1'.repeat(40),newTree='2'.repeat(40);
 const path='scripts/production-authority/greenfield-candidate-release-evidence.mjs';
 const before=[
  {path,type:'blob',mode:'100644',sha:'3'.repeat(40)},
  {path:'src/index.ts',type:'blob',mode:'100644',sha:'4'.repeat(40)},
 ];
 const tree={sha:newTree,truncated:false,tree:structuredClone(before)};
 tree.tree[0].sha='5'.repeat(40);
 const range={status:'ahead',merge_base_commit:{sha:core},behind_by:0,ahead_by:1,total_commits:1,commits:[{sha:next}]};
 const listingNew={total_count:0,workflow_runs:[]};
 f.context.fields.CORE_SHA=next;
 f.targetSnapshot.sourceSha=next;
 Object.assign(f.data,{
  ['compare/'+core+'...'+next]:range,
  ['git/commits/'+core]:{sha:core,tree:{sha:oldTree}},
  ['git/commits/'+next]:{sha:next,tree:{sha:newTree}},
  ['git/trees/'+oldTree+'?recursive=1']:{sha:oldTree,truncated:false,tree:before},
  ['git/trees/'+newTree+'?recursive=1']:tree,
  ['actions/workflows/'+file+'/runs?head_sha='+next+'&branch=main&event=issues&per_page=100']:listingNew,
  'git/ref/heads/main':{object:{sha:next}},
 });
 return {...f,tree,range,listingNew};
}
