import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {collectGreenfieldDependencyReview as review} from './greenfield-dependency-review.mjs';
const h=b=>createHash('sha256').update(b).digest('hex'),u=n=>n+'1111111-1111-4111-8111-111111111111';
const T='vmtct/pino-team-os',E='vmtct/pino-access-evaluator',tId=1330753990,eId=1350412414,ts='a'.repeat(40),es='b'.repeat(40),account='952c3c8a236f8e4cbcf6ee10b86ad70c';
const noAuthority={releaseAuthorized:false,deployable:false,providerEvidenceVerified:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
const time=n=>new Date(Date.UTC(2026,11,4,0,n)).toISOString();
function fixture(){
 const t={sha:ts,ciRunId:'101',buildRunId:'102',stagingCdRunId:'103',predecessorVersion:u(1),predecessorDeployment:u(2),stagingVersion:u(3),stagingDeployment:u(4)},e={sha:es,ciRunId:'104',authorityRunId:'105',authorityIssueNumber:'10',version:u(5),deployment:u(6)};
 const manifest={kind:'PINO_GREENFIELD_RELEASE_MANIFEST_V1',status:'IMMUTABLE_RELEASE_PLAN_REVIEW_ONLY',sourceManifest:{source:{team:ts,evaluator:es}},dependencies:{team:t,evaluator:e},...noAuthority};
 const data={},provider={},key=(r,p)=>r+'/'+p;
 for(const [r,i,s] of [[T,tId,ts],[E,eId,es]]){data[key(r,'')]={id:i,full_name:r,default_branch:'main'};data[key(r,'git/ref/heads/main')]={object:{sha:s}};data[key(r,'commits/'+s+'/pulls?per_page=100')]=[{state:'closed',merge_commit_sha:s,base:{ref:'main',repo:{id:i}},number:2,merged_at:time(0)}];}
 for(const [r,i,s,file,w,event,n,jobs,start,end] of [[T,tId,ts,'pr-validation.yml',338354422,'push',101,{validate:'success',dispatch_staging_after_main_validation:'skipped'},1,2],[T,tId,ts,'cloudflare-build-guardian.yml',332369599,'push',102,{status:'success'},1,2],[T,tId,ts,'candidate-staging-deploy.yml',376000977,'workflow_run',103,{deploy:'success'},3,4],[E,eId,es,'ci.yml',357433510,'push',104,{validate:'success'},1,2],[T,tId,ts,'access-sync-worker-secret.yml',345222108,'issues',105,{configure:'success'},5,6]]){
  const path='.github/workflows/'+file,repo={id:i,full_name:r},run={id:n,workflow_id:w,path,head_sha:s,head_branch:'main',event,repository:repo,head_repository:repo,actor:{login:'vmtct'},run_attempt:1,status:'completed',conclusion:'success',created_at:time(start),updated_at:time(end)};
  data[key(r,'actions/workflows/'+file)]={id:w,path,state:'active'};data[key(r,'actions/runs/'+n)]=run;data[key(r,'actions/workflows/'+file+'/runs?head_sha='+s+'&branch=main&per_page=100')]={total_count:1,workflow_runs:[{...run}]};
  data[key(r,'actions/runs/'+n+'/attempts/1/jobs?per_page=100')]={total_count:Object.keys(jobs).length,jobs:Object.entries(jobs).map(([name,conclusion])=>({name,conclusion,status:'completed',run_id:n,run_attempt:1,head_sha:s,steps:[{name:'Create non-serving secret version and promote with recovery ownership',status:'completed',conclusion:'success'}]}))};
 }
 const body='EVALUATOR_SHA: '+es+'\nCONFIRM: SET_ACCESS_SYNC_SECRET',marker='PINO_ACCESS_SECRET:'+ts+':'+es+':105:1:'+u(7),tag='evaluator-'+es.slice(0,12)+'-team-'+ts.slice(0,12)+'-run-105';
 data[key(T,'issues/10')]={id:999,number:10,title:'[GPT] Access sync worker secret',user:{login:'vmtct',id:56582243},state:'open',body,comments:1,created_at:time(4)};
 const receipt=['ACCESS_SYNC_WORKER_SECRET: **PASS**',...Object.entries({'Workflow run':'105','Workflow attempt':'1','Team source':ts,'Evaluator source':es,'Evaluator merged PR':'#2','Evaluator CI run':'104','Evaluator version tag':tag,'Authorization body hash':h(body),'Evaluator version':e.version,'Evaluator deployment':e.deployment,'Evaluator deployment marker':marker,'Control-plane token reuse':'REFUSED','Evaluator health':'PASS'}).map(([k,v])=>k+': '+v)].join('\\n');
 data[key(T,'issues/10/comments?per_page=100')]=[{id:888,user:{login:'github-actions[bot]',id:41898282,type:'Bot'},body:receipt,created_at:time(5),updated_at:time(5)}];
 const stage='team-cd-guarded staging sha='+ts+' run=103';
 for(const [name,version,deployment,dm,vm,versionTag] of [['pino-team-os',t.predecessorVersion,t.predecessorDeployment,'old','old','old'],['pino-team-os-staging',t.stagingVersion,t.stagingDeployment,stage,stage,'team-cd-'+ts.slice(0,12)],['pino-access-evaluator',e.version,e.deployment,marker,'Evaluator '+es+' Team '+ts+' run 105',tag]]){
  const p='/accounts/'+account+'/workers/scripts/'+name;provider[p+'/deployments']={success:true,result:{deployments:[{id:deployment,versions:[{version_id:version,percentage:100}],annotations:{'workers/message':dm}}]}};provider[p+'/versions/'+version]={success:true,result:{id:version,annotations:{'workers/message':vm,'workers/tag':versionTag}}};
 }
 const f={manifest,accountId:account,now:()=>Date.parse(time(7)),data,provider,api:async(r,p)=>data[key(r,p)],request:async({method,path})=>{assert.equal(method,'GET');return provider[path];}};
 return f;
}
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
