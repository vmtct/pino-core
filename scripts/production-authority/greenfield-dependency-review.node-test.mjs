import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {collectGreenfieldDependencyReview as review} from './greenfield-dependency-review.mjs';
const h=b=>createHash('sha256').update(b).digest('hex'),u=n=>n+'1111111-1111-4111-8111-111111111111';
const T='vmtct/pino-team-os',E='vmtct/pino-access-evaluator',tId=1330753990,eId=1350412414,ts='a'.repeat(40),es='b'.repeat(40),account='952c3c8a236f8e4cbcf6ee10b86ad70c';
const noAuthority={releaseAuthorized:false,deployable:false,providerEvidenceVerified:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
const time=n=>new Date(Date.UTC(2026,11,4,0,n)).toISOString();
import {dependencyFixture as fixture} from './greenfield-dependency-review.fixture.mjs';
function addDiagnostic(f,conclusion='success'){
 const key=T+'/actions/workflows/cloudflare-build-guardian.yml/runs?head_sha='+ts+'&branch=main&per_page=100',list=f.data[key],r={...f.data[T+'/actions/runs/102'],id:106,event:'workflow_dispatch',actor:{login:'github-actions[bot]',id:41898282},created_at:time(5),updated_at:time(6),conclusion};
 list.workflow_runs.push({...r});list.total_count++;
 f.data[T+'/actions/runs/106']=r;
 f.data[T+'/actions/runs/106/attempts/1/jobs?per_page=100']={total_count:1,jobs:[{name:'status',run_id:106,run_attempt:1,head_sha:ts,status:'completed',conclusion,steps:['Checkout inspected source','Require exact current main source','Validate Cloudflare credentials','Verify canonical non-promoting production build boundary','Classify source delta','Collect Cloudflare build and serving truth','Upload diagnostics','Publish summary'].map(name=>({name,status:'completed',conclusion:'success'}))}]};
}
test('keeps pinned push build and independently verifies later successful diagnostics',async()=>{const f=fixture();addDiagnostic(f);const r=await review(f);assert.equal(r.status,'REVIEW_DEPENDENCY_OBSERVATIONS_ONLY',r.reason);assert.equal(r.team.buildRun,102);assert.deepEqual(r.team.buildDiagnosticRuns,[106]);});
test('newer failing diagnostic does not get ignored',async()=>{const f=fixture();addDiagnostic(f,'failure');const r=await review(f);assert.equal(r.reason,'LATEST_RUN_DRIFT');});
test('newer diagnostic with missing boundary verification does not get ignored',async()=>{const f=fixture();addDiagnostic(f);f.data[T+'/actions/runs/106/attempts/1/jobs?per_page=100'].jobs[0].steps.pop();const r=await review(f);assert.equal(r.reason,'BUILD_DIAGNOSTIC_STEP_DRIFT');});
test('exact Team and Evaluator dependencies independently observed, never authority',async()=>{const f=fixture(),r=await review(f);assert.equal(r.status,'REVIEW_DEPENDENCY_OBSERVATIONS_ONLY',r.reason);assert.equal(r.manifestSha256,h(JSON.stringify(f.manifest)));assert.equal(r.evaluator.authorityReceipt.commentId,888);assert.equal(r.transportProvenanceAttested,false);for(const k of Object.keys(noAuthority))assert.equal(r[k],false);});
for(const [name,mutate] of [
 ['main drift',f=>{f.data[T+'/git/ref/heads/main'].object.sha=es;}],
 ['run spoof',f=>{f.data[T+'/actions/runs/105'].actor.login='other';}],
 ['newer failed run',f=>{const l=f.data[T+'/actions/workflows/access-sync-worker-secret.yml/runs?head_sha='+ts+'&branch=main&per_page=100'];l.workflow_runs.push({...l.workflow_runs[0],id:999,conclusion:'failure'});l.total_count=2;}],
 ['missing job',f=>{f.data[T+'/actions/runs/103/attempts/1/jobs?per_page=100'].jobs=[];}],
 ['edited issue',f=>{f.data[T+'/issues/10'].body+='\n';}],
 ['fake bot',f=>{f.data[T+'/issues/10/comments?per_page=100'][0].user.id=1;}],
 ['edited receipt',f=>{f.data[T+'/issues/10/comments?per_page=100'][0].updated_at=time(6);}],
 ['marker drift',f=>{const p='/accounts/'+account+'/workers/scripts/pino-access-evaluator/deployments';f.provider[p].result.deployments[0].annotations['workers/message']='wrong';}],
 ['split traffic',f=>{const p='/accounts/'+account+'/workers/scripts/pino-team-os-staging/deployments';f.provider[p].result.deployments[0].versions[0].percentage=50;}],
 ['wrong account',f=>{f.accountId=u(9);}],
 ['late provider drift',f=>{const orig=f.request;let count=0;f.request=async x=>{const v=await orig(x);if(x.path.endsWith('/deployments')&&++count===4){return {...v,result:{deployments:[]}};}return v;};}],
])test('dependency HOLD: '+name,async()=>{const f=fixture();mutate(f);const r=await review(f);assert.equal(r.status,'HOLD');for(const k of Object.keys(noAuthority))assert.equal(r[k],false);});
