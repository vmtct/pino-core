import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {reviewGreenfieldPostBootstrapSnapshot as reviewPostBootstrapSnapshot} from './greenfield-post-bootstrap-snapshot-review.mjs';
import {reviewGreenfieldConsumerArtifact as review,reviewGreenfieldReleaseArtifacts as fullReview} from './greenfield-release-artifact-review.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const sourceSha='a'.repeat(40),runId=23,artifactId=24,repo='vmtct/pino-core',repoId=1332939115,workflow='.github/workflows/core-greenfield-artifact-review.yml';
const noAuthority={apiProvenanceAttested:false,providerEvidenceVerified:false,releaseAuthorized:false,deployable:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
const sourceReview={kind:'PINO_GREENFIELD_HOSTED_ARTIFACT_REVIEW_V1',sourceSha,status:'REVIEW_HOSTED_ARTIFACT_ONLY',reason:'SUPPLIED_HOSTED_OBSERVATIONS_AND_BYTES_MATCH',evidence:{runId:20,artifactId:21,attempt:1},archiveExtractionVerified:true,hostedAdmissionVerified:false,...noAuthority};
// Minimal stored ZIP; test bytes are constructed independently of the reader.
function crc32(b){let crc=-1;for(const byte of b){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^-1)>>>0;}
function zip(name,bytes){const n=Buffer.from(name),crc=crc32(bytes),l=Buffer.alloc(30),c=Buffer.alloc(46),e=Buffer.alloc(22);
 l.writeUInt32LE(0x04034b50);l.writeUInt16LE(20,4);l.writeUInt32LE(crc,14);l.writeUInt32LE(bytes.length,18);l.writeUInt32LE(bytes.length,22);l.writeUInt16LE(n.length,26);
 c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt32LE(crc,16);c.writeUInt32LE(bytes.length,20);c.writeUInt32LE(bytes.length,24);c.writeUInt16LE(n.length,28);
 e.writeUInt32LE(0x06054b50);e.writeUInt16LE(1,8);e.writeUInt16LE(1,10);e.writeUInt32LE(c.length+n.length,12);e.writeUInt32LE(l.length+n.length+bytes.length,16);
 return Buffer.concat([l,n,bytes,c,n,e]);}
const receiptPayload={...sourceReview,producer:{kind:'HOSTED_ARTIFACT_REVIEW_OBSERVATION',runId:String(runId),attempt:'1',workflowRef:repo+'/'+workflow+'@refs/heads/main'}};
const makeArchive=(payload=receiptPayload,name='greenfield-artifact-review.json')=>zip(name,Buffer.from(JSON.stringify({...payload,evidenceHash:hash(JSON.stringify(payload))})));
function fixture(archive=makeArchive()){
 const r={id:runId,workflow_id:7,path:workflow,head_sha:sourceSha,head_branch:'main',event:'workflow_dispatch',repository:{id:repoId,full_name:repo},head_repository:{id:repoId,full_name:repo},actor:{login:'vmtct'},status:'completed',conclusion:'success',run_attempt:1,created_at:'2026-12-03T10:00:00Z',updated_at:'2026-12-03T10:01:00Z'};
 const a={id:artifactId,name:'greenfield-artifact-review-23-1',expired:false,size_in_bytes:archive.length,digest:'sha256:'+hash(archive),created_at:'2026-12-03T10:00:30Z',expires_at:'2026-12-10T10:00:30Z',workflow_run:{id:runId,repository_id:repoId,head_repository_id:repoId,head_sha:sourceSha,head_branch:'main'}};
 const job={name:'artifact-review',run_id:runId,run_attempt:1,head_sha:sourceSha,status:'completed',conclusion:'success',steps:['Review exact hosted archive','Run actions/upload-artifact@v4'].map(name=>({name,status:'completed',conclusion:'success'}))};
 const data={'actions/workflows/core-greenfield-artifact-review.yml':{id:7,path:workflow,state:'active'},['actions/runs/'+runId]:r,['actions/workflows/core-greenfield-artifact-review.yml/runs?head_sha='+sourceSha+'&branch=main&per_page=100']:{total_count:1,workflow_runs:[structuredClone(r)]},['actions/runs/'+runId+'/attempts/1/jobs?per_page=100']:{total_count:1,jobs:[job]},['actions/runs/'+runId+'/artifacts?per_page=100']:{total_count:1,artifacts:[structuredClone(a)]},['actions/artifacts/'+artifactId]:a,'git/ref/heads/main':{object:{sha:sourceSha}}};
 return {sourceSha,runId,artifactId,sourceReview:structuredClone(sourceReview),archive,now:Date.parse('2026-12-03T10:02:00Z'),api:p=>data[p],data,r,a,job};
}
const assertNoAuthority=r=>{for(const k of Object.keys(noAuthority))assert.equal(r[k],false,k);};
test('PAP-1017 consumer artifact exact independent recomputation is review-only',()=>{const r=review(fixture());assert.equal(r.status,'REVIEW_CONSUMER_ARTIFACT_ONLY',r.reason);assertNoAuthority(r);});
for(const [name,mutate] of [
 ['changed source review',f=>{f.sourceReview.evidence.attempt=2;}],
 ['wrong actor',f=>{f.r.actor.login='other';}],
 ['nonterminal run',f=>{f.r.status='in_progress';}],
 ['missing review step',f=>{f.job.steps.pop();}],
 ['stale main',f=>{f.data['git/ref/heads/main'].object.sha='b'.repeat(40);}],
 ['digest drift',f=>{f.a.digest='sha256:'+'0'.repeat(64);}],
 ['expired artifact',f=>{f.a.expired=true;}],
 ['source authority spoof',f=>{f.sourceReview.releaseAuthorized=true;}],
 ['newer review run',f=>{const k=Object.keys(f.data).find(x=>x.includes('/runs?head_sha='));const q=f.data[k];q.workflow_runs.push({...f.r,id:99,status:'in_progress'});q.total_count++;}],
]){
 test('PAP-1017 consumer artifact HOLD: '+name,()=>{const f=fixture();mutate(f);const r=review(f);assert.equal(r.status,'HOLD');assertNoAuthority(r);});
}
test('PAP-1017 forged resealed receipt and unexpected ZIP member fail',()=>{for(const a of [makeArchive({...receiptPayload,sourceSha:'b'.repeat(40)}),makeArchive(receiptPayload,'other.json')]){const r=review(fixture(a));assert.equal(r.status,'HOLD');assertNoAuthority(r);}});
test('PAP-1017 full review requires a valid request context before reading archives',()=>{let calls=0;const r=fullReview({context:{status:'PASS'},fetchArchive:()=>{calls++;},api:()=>{},git:()=>{}});assert.equal(r.status,'HOLD');assert.equal(calls,0);assertNoAuthority(r);});

const snapshotWorkflow = '.github/workflows/core-greenfield-clean-cutover-preflight.yml';
const snapshotActor = {login: 'vmtct', id: 56582243};
const snapshotAccount = '952c3c8a236f8e4cbcf6ee10b86ad70c';
const candidateDbId = '11111111-1111-1111-1111-111111111111';
const snapshotLedger = ['0001_schema.sql'];
const snapshotPayload = {
  kind: 'PINO_GREENFIELD_CLEAN_TARGET_V1',
  status: 'REVIEW_PROTECTED_TARGET_SNAPSHOT_ONLY',
  context: {
    repository: repo, workflowRef: repo + '/' + snapshotWorkflow + '@refs/heads/main',
    sourceSha, runId: String(runId), runAttempt: 1, accountId: snapshotAccount,
    confirm: 'REVIEW_POST_BOOTSTRAP_TARGET_ONLY',
  },
  observedAt: '2026-12-03T10:00:15Z',
  exactMigrationNameParity: true,
  observation: {
    status: 'PROVIDER_SNAPSHOT_ONLY', reasons: [], accountId: snapshotAccount, expectedSourceSha: sourceSha,
    candidateDbId, candidateState: 'POST_BOOTSTRAP', postBootstrapChecksVerified: true, quickCheck: 'ok',
    foreignKeyViolations: 0, temporaryRebuildTables: 0, ledger: snapshotLedger, workerSettingsCount: 2,
    workerSettingsTargetRefs: [], stagingServing: {sourceMatches: true, sourceSha, runId: '21', traffic: 100},
  },
  activeBindingCensus: {workerCount: 2, activeVersionCount: 2, targetRefs: [], inventoryDigest: 'f'.repeat(64)},
  releaseAuthorized: false, deployable: false, providerMutationAuthorized: false, providerEvidenceVerified: false,
  rollbackAuthorized: false, reopenAuthorized: false, deleteAuthorized: false,
  legacyNonAccessVerified: false, continuousIsolationVerified: false,
};

function snapshotFixture(changeReceipt = () => {}) {
  const receipt = structuredClone(snapshotPayload);
  changeReceipt(receipt);
  const archive = makeArchive(receipt, 'greenfield-clean-target.json');
  const f = fixture(archive);
  const {data, r, a, job} = f;
  data['actions/workflows/core-greenfield-clean-cutover-preflight.yml'] = {id: 7, path: snapshotWorkflow, state: 'active'};
  Object.assign(r, {path: snapshotWorkflow, actor: snapshotActor, triggering_actor: snapshotActor});
  a.name = 'greenfield-clean-target-' + runId + '-1';
  data['actions/runs/' + runId + '/artifacts?per_page=100'].artifacts = [structuredClone(a)];
  job.name = 'target-snapshot';
  job.steps = [
    'Verify exact source before credential use', 'Collect bounded fresh target snapshot',
    'Verify exact source after observation', 'Run actions/upload-artifact@v4',
  ].map(name => ({name, status: 'completed', conclusion: 'success'}));
  const pin = {
    sourceSha, runId, artifactId, archiveSha256: hash(archive), candidateDbId, stagingRunId: 21,
    migrationNames: [...snapshotLedger],
  };
  return {api: f.api, archive, now: f.now, pin};
}

test('post-bootstrap snapshot only verifies the exact protected observation', () => {
  const r = reviewPostBootstrapSnapshot(snapshotFixture());
  assert.equal(r.status, 'REVIEW_POST_BOOTSTRAP_SNAPSHOT_ONLY', r.reason);
  assert.equal(r.migrationCount, 1);
  assert.equal(r.releaseAuthorized, false);
  assert.equal(r.providerMutationAuthorized, false);
  assert.equal(r.continuousIsolationVerified, false);
});

for (const [name, change, reason] of [
  ['blank-target mode', r => { r.context.confirm = 'REVIEW_CLEAN_CUTOVER_TARGET_ONLY'; }, 'SNAPSHOT_RECEIPT_INVALID'],
  ['release claim', r => { r.releaseAuthorized = true; }, 'SNAPSHOT_RECEIPT_INVALID'],
  ['blank candidate', r => { r.observation.candidateState = 'BLANK'; }, 'SNAPSHOT_TARGET_STATE_INVALID'],
  ['migration drift', r => { r.observation.ledger = ['0002_other.sql']; }, 'SNAPSHOT_TARGET_STATE_INVALID'],
  ['active candidate binding', r => { r.activeBindingCensus.targetRefs = [{worker: 'fixture'}]; }, 'SNAPSHOT_PERIMETER_INVALID'],
]) {
  test('post-bootstrap snapshot holds on ' + name, () => {
    const r = reviewPostBootstrapSnapshot(snapshotFixture(change));
    assert.equal(r.status, 'HOLD');
    assert.equal(r.reason, reason);
    assert.equal(r.releaseAuthorized, false);
  });
}

test('post-rehearsal v2 snapshot requires explicit exact mode; old receipt cannot substitute',()=>{
  const f=snapshotFixture(r=>{r.context.confirm='REVIEW_POST_REHEARSAL_V2_TARGET_ONLY';r.observation.candidateState='POST_REHEARSAL_V2';});
  assert.equal(reviewPostBootstrapSnapshot(f).status,'HOLD');
  f.pin.candidateState='POST_REHEARSAL_V2';
  const r=reviewPostBootstrapSnapshot(f);
  assert.equal(r.status,'REVIEW_POST_REHEARSAL_V2_SNAPSHOT_ONLY',r.reason);
  const old=snapshotFixture();old.pin.candidateState='POST_REHEARSAL_V2';
  assert.equal(reviewPostBootstrapSnapshot(old).status,'HOLD');
});
