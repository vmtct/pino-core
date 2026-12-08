import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cutoverFixture} from './greenfield-protected-cutover-host.fixture.mjs';
import {executeProtectedCutoverHost} from './greenfield-protected-cutover-host.mjs';
import {GREENFIELD_RELEASE_TITLE,GREENFIELD_RELEASE_WORKFLOW} from './greenfield-release-request.mjs';
import {REOPEN_TITLE,REOPEN_CONFIRM,parseReopenRequest,reviewReopenContext,prepareReopenConfig,readOriginalCutoverArms,reviewOriginalHeldCutover} from './greenfield-reopen-admission.mjs';
const h=x=>createHash('sha256').update(Buffer.isBuffer(x)||typeof x==='string'?x:JSON.stringify(x)).digest('hex');
const repo='vmtct/pino-core',repoId=1332939115,actor={login:'vmtct',id:56582243},repository={full_name:repo,id:repoId},core='f'.repeat(40),runId=123,artifactId=600,issueNumber=7,reopenRun=124,reopenIssue=8;
const candidate='cccccccc-cccc-4ccc-8ccc-cccccccccccc',deployment='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const issueUrl='https://api.github.com/repos/'+repo+'/issues/'+issueNumber;
const body=f=>Object.entries(f).map(([k,v])=>k+': '+v).join('\n');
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
async function fixture(){
 const f=cutoverFixture(),{admission,configBytes,bundleBytes}=f.source,{manifest,manifestSha256}=admission.manifest;
 const releaseBody=body(admission.request.fields);
 admission.request.authorizationBodySha256=h(releaseBody);admission.request.bodySha256=h(releaseBody);
 const {evidenceHash,...payload}=admission;admission.evidenceHash=h(payload);
 const time=new Date(f.now()).toISOString(),start=new Date(f.now()-60000).toISOString(),end=new Date(f.now()+60000).toISOString();
 const comments=[],records=new Map();
 const makeArm=(header,attempt,status)=>{
  const id=98+comments.length,sha=h(attempt),body=header+'\n\nAttempt SHA-256: '+sha+'\n\n'+JSON.stringify(attempt);
  comments.push({id,body,issue_url:issueUrl,user:{id:41898282,login:'github-actions[bot]',type:'Bot'},created_at:time,updated_at:time});
  return {status,issueNumber,commentId:id,attemptSha256:sha,bodySha256:h(body)};
 };
 f.record=async(name,value)=>records.set(name,structuredClone(value));
 const originalArm=f.uploadDriver.arm;
 f.uploadDriver.arm=async a=>{await originalArm(a);const receipt=makeArm('PINO_GREENFIELD_NON_SERVING_UPLOAD: **RECOVERY_ARMED**',a,'DURABLE_UPLOAD_ATTEMPT_VERIFIED');records.set('upload-arm',{attempt:a,receipt});};
 f.promotionDriver.persist=async a=>makeArm('PINO_GREENFIELD_HELD_PROMOTION: **RECOVERY_ARMED**',a,'DURABLE_PROMOTION_ATTEMPT_VERIFIED');
 const receipt=await executeProtectedCutoverHost(f);
 assert.equal(receipt.status,'SERVING_HELD_AWAITING_SEPARATE_REOPEN_APPROVAL',receipt.reason);
 const makeArchive=(extra=[])=>zip([['greenfield-protected-cutover.json',receipt],...Array.from(records,([stage,value])=>['greenfield-cutover-'+runId+'-'+stage+'.json',value]),...extra]);
 const archive=makeArchive(),issue={id:700,number:issueNumber,title:GREENFIELD_RELEASE_TITLE,body:releaseBody,user:actor,state:'open',comments:comments.length};
 const run={id:runId,workflow_id:11,path:GREENFIELD_RELEASE_WORKFLOW,head_sha:core,head_branch:'main',event:'issues',run_attempt:1,status:'completed',conclusion:'success',actor,triggering_actor:actor,repository,head_repository:repository,created_at:start,updated_at:end,display_title:'Core greenfield production release #7 @ '+core};
 const job=(name,steps,conclusion='success')=>({name,run_id:runId,run_attempt:1,head_sha:core,status:'completed',conclusion,steps:steps.map(name=>({name,status:'completed',conclusion:'success'}))});
 const jobs=[job('admission',['Review exact protected request and independently verify hosted archives','Verify cutover host and ingress contract without credentials']),job('candidate-bootstrap',[],'skipped'),job('protected-cutover',['Install locked runtime dependencies','Execute exact held clean cutover','Preserve cutover and recovery receipts']),job('protected-reopen',[],'skipped')];
 const a={id:artifactId,name:'greenfield-protected-cutover-123-1',expired:false,size_in_bytes:archive.length,digest:'sha256:'+h(archive),created_at:time,expires_at:new Date(f.now()+86400000).toISOString(),workflow_run:{id:runId,repository_id:repoId,head_repository_id:repoId,head_branch:'main',head_sha:core}};
 const list={total_count:2,artifacts:[{id:601,name:'greenfield-protected-admission-review-123-1'},structuredClone(a)]};
 const prepared=prepareReopenConfig({manifest,manifestSha256,runId,review:admission.artifacts,configBytes,bundleBytes});
 const fields={CONFIRM:REOPEN_CONFIRM,CORE_SHA:core,RELEASE_ISSUE_NUMBER:'7',RELEASE_RUN_ID:'123',RELEASE_BODY_SHA256:h(releaseBody),RELEASE_MANIFEST_SHA256:manifestSha256,HELD_ARTIFACT_ID:String(artifactId),HELD_ARCHIVE_SHA256:h(archive),HELD_VERSION:candidate,HELD_DEPLOYMENT:deployment,OPEN_CONFIG_SHA256:prepared.configSha256};
 const newIssue={id:800,number:reopenIssue,title:REOPEN_TITLE,body:body(fields),state:'open',user:actor};
 const event={action:'opened',repository,sender:actor,issue:structuredClone(newIssue)};
 const env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:repo,GITHUB_REPOSITORY_ID:String(repoId),GITHUB_EVENT_NAME:'issues',GITHUB_ACTOR:'vmtct',GITHUB_ACTOR_ID:'56582243',GITHUB_REF:'refs/heads/main',GITHUB_WORKFLOW_REF:repo+'/'+GREENFIELD_RELEASE_WORKFLOW+'@refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:String(reopenRun),GITHUB_SHA:core,GITHUB_WORKFLOW_SHA:core};
 const data={'':repository,'issues/7':issue,'issues/8':newIssue,'actions/workflows/core-greenfield-production-release.yml':{id:11,path:GREENFIELD_RELEASE_WORKFLOW,state:'active'},'actions/runs/123':run,'actions/runs/124':{...run,id:124,status:'in_progress',conclusion:null,display_title:'Core greenfield production release #8 @ '+core},'actions/runs/123/attempts/1/jobs?per_page=100':{total_count:jobs.length,jobs},'actions/runs/123/artifacts?per_page=100':list,'actions/artifacts/600':a,'issues/7/comments?per_page=100':comments,'issues/comments/98':structuredClone(comments[0]),'issues/comments/99':structuredClone(comments[1]),'git/ref/heads/main':{object:{sha:core}}};
 const api=p=>data[p],git=args=>Buffer.from(args[0]==='rev-parse'?core+'\n':''),now=f.now()+120000,context=reviewReopenContext({event,env,api,git});
 const args={context,api,git,fetchArchive:id=>{assert.equal(id,artifactId);return archive;},artifacts:admission.artifacts,configBytes,bundleBytes,now};
 return {runtime:f,args,event,env,data,issue,run,comments,receipt,records,prepared,fields,newIssue,makeArchive,context,api,git,manifest,manifestSha256,admission};
}
test('exact separate Founder request and original successful held host receipts consumed',async()=>{
 const f=await fixture(),r=reviewOriginalHeldCutover(f.args);assert.equal(f.context.status,'REVIEW_SEPARATE_REOPEN_REQUEST_ONLY',f.context.reason);assert.equal(r.status,'REVIEW_EXACT_HELD_CUTOVER_ONLY',r.reason);
 assert.equal(r.heldVersion,candidate);assert.equal(r.heldDeployment,deployment);assert.equal(r.reopenAuthorized,false);assert.equal(r.productionHold,true);
 const old=JSON.parse(f.args.configBytes),next=JSON.parse(f.prepared.configBytes);assert.equal(next.env.production.vars.PINO_GREENFIELD_INGRESS_MODE,'OPEN');next.env.production.vars.PINO_GREENFIELD_INGRESS_MODE='HOLD';assert.deepEqual(next,old);
});
test('only exact request shape and a different Founder run/issue are accepted',async()=>{
 const f=await fixture();assert.equal(parseReopenRequest(REOPEN_TITLE,body(f.fields)).reopenAuthorized,false);
 for(const b of [body({...f.fields,OTHER:'YES'}),body({...f.fields,CONFIRM:'YES'}),body({...f.fields,HELD_DEPLOYMENT:candidate}),body(f.fields)+'\nCORE_SHA: '+core])assert.throws(()=>parseReopenRequest(REOPEN_TITLE,b),/REOPEN_/);
 for(const change of [{GITHUB_ACTOR_ID:'1'},{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_RUN_ID:'123'}])assert.equal(reviewReopenContext({event:f.event,env:{...f.env,...change},api:f.api,git:f.git}).status,'HOLD');
 f.newIssue.body+=' changed';assert.equal(reviewReopenContext({event:f.event,env:f.env,api:f.api,git:f.git}).status,'HOLD');
});
test('failed original run can still be independently reconciled from exact bot arms, never reopened',async()=>{
 const f=await fixture();f.run.conclusion='failure';
 const r=readOriginalCutoverArms({api:f.api,issue:f.issue,run:f.run,manifest:f.manifest,manifestSha256:f.manifestSha256});assert.equal(r.promotion.attempt.candidateVersion,candidate);
 assert.equal(reviewOriginalHeldCutover(f.args).status,'HOLD');
});
for(const [name,change] of [
 ['edited durable arm',f=>{f.comments[0].body+='x';}],
 ['wrong author',f=>{f.comments[0].user.id=1;}],
 ['wrong original issue',f=>{f.issue.body+='x';}],
 ['wrong approved OPEN digest',f=>{f.args.context.fields.OPEN_CONFIG_SHA256='e'.repeat(64);}],
 ['wrong held identity',f=>{f.args.context.fields.HELD_VERSION='11111111-1111-4111-8111-111111111111';}],
 ['artifact expiry',f=>{f.data['actions/artifacts/600'].expired=true;}],
 ['wrong original job',f=>{f.data['actions/runs/123/attempts/1/jobs?per_page=100'].jobs[2].conclusion='failure';}],
 ['archive tamper',f=>{f.args.fetchArchive=()=>Buffer.from('drift');}],
 ['late main drift',f=>{f.data['git/ref/heads/main'].object.sha='b'.repeat(40);}],
])test('reopen review HOLD: '+name,async()=>{const f=await fixture();change(f);const r=reviewOriginalHeldCutover(f.args);assert.equal(r.status,'HOLD');assert.equal(r.reopenAuthorized,false);});

const openVersion='55555555-5555-4555-8555-555555555555',openDeployment='66666666-6666-4666-8666-666666666666',openNonce='77777777-7777-4777-8777-777777777777';
async function reopenFixture(){
 const f=await fixture(),held=reviewOriginalHeldCutover(f.args);assert.equal(held.status,'REVIEW_EXACT_HELD_CUTOVER_ONLY',held.reason);
 const {reopenAdmissionIdentity,prepareReopenUpload,buildReopenPromotionProviderRequest}=await import('./greenfield-reopen-admission.mjs');
 const flags={releaseAuthorized:false,reopenAuthorized:false,rollbackAuthorized:false,deleteAuthorized:false,deployable:false,providerEvidenceVerified:false};
 const payload={kind:'PINO_GREENFIELD_PROTECTED_REOPEN_ADMISSION_V1',status:'REVIEW_PROTECTED_REOPEN_CONTEXT_AND_HELD_RECEIPT_ONLY',context:f.context,held,artifacts:f.args.artifacts,...flags};
 const admission={...payload,evidenceHash:h(payload)},source={...f.runtime.source,admission,heldConfigBytes:f.args.configBytes,configBytes:f.prepared.configBytes,recheckAdmission:async()=>admission};
 const identity=reopenAdmissionIdentity(admission),prepared=prepareReopenUpload(source);
 const oldRequest=f.runtime.request,path='/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/workers/scripts/pino-core';
 const state={uploaded:0,promoted:0,open:false,bindingDrift:false,integrityDrift:false,countsChanged:false},events=[],originalDeployment=(await oldRequest({method:'GET',path:path+'/deployments'})).result.deployments[0];
 let current=originalDeployment;
 const request=async a=>{
  if(a.path===path+'/deployments')return {success:true,result:{deployments:state.open?[current,originalDeployment]:[originalDeployment]}};
  if(a.path===path+'/versions/'+openVersion){
   assert.equal(state.uploaded,1);
   const v=structuredClone((await oldRequest({method:'GET',path:path+'/versions/'+candidate})).result);
   v.id=openVersion;v.annotations={'workers/tag':prepared.marker.tag,'workers/message':prepared.marker.message};
   v.resources.bindings.find(b=>b.name==='PINO_GREENFIELD_INGRESS_MODE').text='OPEN';
   if(state.bindingDrift)v.resources.bindings.push({name:'unexpected',type:'plain_text',text:'drift'});
   return {success:true,result:v};
  }
  const r=await oldRequest(a);
  if(state.open&&a.path.endsWith('/query')){
   if(state.integrityDrift)r.result[1].results=[{quick_check:'bad'}];
   if(state.countsChanged)r.result[3].results[0].n++;
  }
  return r;
 };
 const uploadDriver={
  prepare:async x=>{events.push('prepare');assert.deepEqual(x.prepared,prepared);return {configSha256:prepared.configSha256,bundleSha256:prepared.bundleSha256,sourceMapSha256:h(x.sourceMapBytes)};},
  arm:async a=>{events.push('upload-arm');return {status:'DURABLE_UPLOAD_ATTEMPT_VERIFIED',attemptSha256:h(a),issueNumber:identity.issueNumber,commentId:201,bodySha256:'a'.repeat(64)};},
  submit:async p=>{events.push('upload');assert.deepEqual(p,prepared);state.uploaded++;return Buffer.from(JSON.stringify({type:'version-upload',version:1,worker_name:'pino-core',version_id:openVersion,preview_url:null,preview_alias_url:null,wrangler_environment:'production',worker_name_overridden:false,timestamp:new Date(f.runtime.now()).toISOString()})+'\n');}
 };
 const promotionDriver={
  persist:async(a,sha)=>{events.push('promotion-arm');assert.equal(h(a),sha);return {status:'DURABLE_PROMOTION_ATTEMPT_VERIFIED',attemptSha256:sha,issueNumber:identity.issueNumber,commentId:202,bodySha256:'b'.repeat(64)};},
  submit:async(r,a)=>{events.push('promote');assert.deepEqual(r,buildReopenPromotionProviderRequest(a));state.promoted++;current={id:openDeployment,...r.body};state.open=true;return {success:true,result:current};}
 };
 return {f,source,request,uploadDriver,promotionDriver,state,events,identity,prepared,nonce:openNonce,now:f.runtime.now,record:async name=>events.push('record-'+name)};
}
test('separate reopening uploads same bytes with only OPEN, zero traffic then exact held predecessor promotion and provider postflight',async()=>{
 const {executeProtectedReopen}=await import('./greenfield-protected-reopen-host.mjs'),f=await reopenFixture();
 f.state.countsChanged=true; // post-open legitimate new business writes do not imply integrity failure.
 const r=await executeProtectedReopen(f);
 assert.equal(r.status,'OPEN_SERVING_AWAITING_AUTHENTICATED_POSTFLIGHT',r.reason);assert.equal(r.ingressState,'OPEN_VERIFIED');assert.equal(r.knownVersion,openVersion);assert.equal(r.knownDeployment,openDeployment);
 assert.equal(r.releaseComplete,false);assert.equal(r.authenticatedPostflightRequired,true);assert.equal(r.rollbackAuthorized,false);assert.equal(r.postflight.authenticatedPostflightVerified,false);
 assert.deepEqual(f.events,['record-preflight','prepare','upload-arm','upload','record-upload','promotion-arm','promote','record-promotion','record-postflight']);
});
test('OPEN config change, wrong job or old approval cannot execute',async()=>{
 const {executeProtectedReopen}=await import('./greenfield-protected-reopen-host.mjs'),{requireProtectedReopenUploadContext}=await import('./greenfield-cutover-wrangler-driver.mjs');
 const f=await reopenFixture(),env={...f.f.env,GITHUB_JOB:'protected-reopen',RUNNER_TEMP:process.cwd(),GITHUB_WORKSPACE:process.cwd()};
 assert.deepEqual(requireProtectedReopenUploadContext(env,f.source.admission),f.identity);
 for(const v of [{GITHUB_JOB:'protected-cutover'},{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_RUN_ID:'123'}])assert.throws(()=>requireProtectedReopenUploadContext({...env,...v},f.source.admission),/REOPEN_PROTECTED_CONTEXT_REQUIRED/);
 f.source.configBytes=f.source.heldConfigBytes;const r=await executeProtectedReopen(f);assert.equal(r.status,'HOLD');assert.equal(f.state.uploaded,0);
});
test('upload arm must be durable, and a changed candidate binding cannot promote',async()=>{
 const {executeProtectedReopen}=await import('./greenfield-protected-reopen-host.mjs');
 for(const modify of [f=>{f.uploadDriver.arm=async()=>null;},f=>{f.state.bindingDrift=true;},f=>{f.promotionDriver.persist=async()=>null;}]){
  const f=await reopenFixture();modify(f);const r=await executeProtectedReopen(f);assert.equal(r.status,'HOLD');assert.equal(f.state.promoted,0);assert.equal(r.rollbackAuthorized,false);
 }
});
test('lost OPEN promotion response is explicit uncertain outcome, no automatic rollback or retry',async()=>{
 const {executeProtectedReopen}=await import('./greenfield-protected-reopen-host.mjs'),f=await reopenFixture(),submit=f.promotionDriver.submit;
 f.promotionDriver.submit=async(...a)=>{await submit(...a);throw Error('lost');};
 const r=await executeProtectedReopen(f);assert.equal(r.status,'HOLD');assert.equal(r.ingressState,'UNKNOWN_AFTER_PROMOTION_ATTEMPT');assert.equal(r.recoverForwardRequired,true);assert.equal(r.automaticRetryForbidden,true);assert.equal(r.automaticRollbackForbidden,true);assert.equal(f.state.promoted,1);
});
test('OPEN postflight integrity failure keeps release HOLD without claiming ingress reclosed',async()=>{
 const {executeProtectedReopen}=await import('./greenfield-protected-reopen-host.mjs'),f=await reopenFixture();f.state.integrityDrift=true;
 const r=await executeProtectedReopen(f);assert.equal(r.status,'HOLD');assert.equal(r.ingressState,'OPEN_VERIFIED');assert.equal(r.productionHold,true);assert.equal(r.recoverForwardRequired,true);assert.equal(r.rollbackAuthorized,false);
});

test('actual protected OPEN command and durable promotion adapters refuse old context and execute only one synthetic fixed request',async()=>{
 const {mkdtempSync,mkdirSync,writeFileSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const {makeProtectedWranglerReopenDriver}=await import('./greenfield-cutover-wrangler-driver.mjs');
 const {makeProtectedReopenPromotionDriver}=await import('./greenfield-held-promotion-driver.mjs');
 const {executeProtectedReopen}=await import('./greenfield-protected-reopen-host.mjs');
 const f=await reopenFixture(),root=mkdtempSync(join(tmpdir(),'pap1017-open-driver-')),cwd=process.cwd(),ws=join(root,'workspace'),temp=join(root,'runner'),pkg=join(ws,'node_modules','wrangler');
 mkdirSync(join(pkg,'bin'),{recursive:true});mkdirSync(temp);
 writeFileSync(join(pkg,'package.json'),JSON.stringify({name:'wrangler',version:'4.124.0'}));
 const fakeCli=[
  "const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');",
  "const args=process.argv.slice(2);assert.deepEqual(args.slice(0,9),['versions','upload','bundle/index.js','--config','binding-config.json','--env','production','--no-bundle','--strict']);",
  "assert.equal(JSON.parse(fs.readFileSync('binding-config.json')).env.production.vars.PINO_GREENFIELD_INGRESS_MODE,'OPEN');assert.equal(process.env.GH_TOKEN,undefined);assert.equal(process.env.UNRELATED_SECRET,undefined);",
  "if(args.includes('--dry-run')){assert.equal(process.env.CLOUDFLARE_API_TOKEN,undefined);fs.mkdirSync('dryrun');fs.copyFileSync('bundle/index.js','dryrun/index.js');}",
  "else{assert.equal(process.env.CLOUDFLARE_API_TOKEN,'SYNTHETIC_CF_ONLY');assert.ok(fs.existsSync(path.join('..','greenfield-reopen-upload-attempt-124.json')));fs.writeFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH,JSON.stringify({type:'version-upload',version:1,worker_name:'pino-core',version_id:'"+openVersion+"',preview_url:null,preview_alias_url:null,wrangler_environment:'production',worker_name_overridden:false,timestamp:'"+new Date(f.now()).toISOString()+"'})+'\\n',{flag:'wx'});}"
 ].join('\n');
 writeFileSync(join(pkg,'bin','wrangler.js'),fakeCli);
 const env={...process.env,...f.f.env,GITHUB_JOB:'protected-reopen',GITHUB_WORKSPACE:ws,RUNNER_TEMP:temp,CLOUDFLARE_API_TOKEN:'SYNTHETIC_CF_ONLY',GH_TOKEN:'SYNTHETIC_GH_ONLY',UNRELATED_SECRET:'SYNTHETIC_OTHER'};
 const url='https://api.github.com/repos/vmtct/pino-core/issues/8',cf='https://api.cloudflare.com/client/v4/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/workers/scripts/pino-core/deployments',comments=[],calls=[];
 let armed=null,armReceipt=null;
 const fetchImpl=async(u,o)=>{
  calls.push([u,o.method]);assert.equal(o.redirect,'error');const b=o.body?JSON.parse(o.body):null;
  if(u===cf){assert.equal(o.headers.Authorization,'Bearer SYNTHETIC_CF_ONLY');assert.equal(comments.length,2);assert.equal(o.method,'POST');return Response.json(await f.promotionDriver.submit({method:'POST',path:u.slice('https://api.cloudflare.com/client/v4'.length),body:b},JSON.parse(comments[1].body.split('\n\n').at(-1))));}
  assert.equal(o.headers.Authorization,'Bearer SYNTHETIC_GH_ONLY');
  if(u===url)return Response.json({...f.f.newIssue,comments:comments.length});
  if(u===url+'/comments?per_page=100')return Response.json(comments);
  if(u===url+'/comments'){assert.equal(o.method,'POST');const c={id:901+comments.length,body:b.body,issue_url:url,user:{id:41898282,login:'github-actions[bot]',type:'Bot'},created_at:'2026-12-07T12:00:00Z',updated_at:'2026-12-07T12:00:00Z'};comments.push(c);return Response.json(c,{status:201});}
  if(u.endsWith('/issues/comments/901'))return Response.json(comments[0]);if(u.endsWith('/issues/comments/902'))return Response.json(comments[1]);
  throw Error('unexpected '+u);
 };
 try{
  process.chdir(ws);
  const driver=makeProtectedWranglerReopenDriver({env,admission:f.source.admission,heldConfigBytes:f.source.heldConfigBytes});
  const p=makeProtectedReopenPromotionDriver({env,admission:f.source.admission,request:f.request,fetchImpl});
  const uploadDriver={prepare:x=>driver.prepare(x),async arm(a){await driver.arm(a);armed=a;armReceipt=await p.persistUploadAttempt(a,h(a));return armReceipt;},async submit(x){await p.verifyUploadAttempt(armed,armReceipt);const out=await driver.submit(x);f.state.uploaded++;return out;}};
  const promotionDriver={async persist(a,h){await p.verifyUploadAttempt(armed,armReceipt);return p.persist(a,h);},submit:(...args)=>p.submit(...args)};
  const result=await executeProtectedReopen({...f,uploadDriver,promotionDriver});
  assert.equal(result.status,'OPEN_SERVING_AWAITING_AUTHENTICATED_POSTFLIGHT',result.reason);
  assert.equal(comments.length,2);assert.ok(comments[0].body.startsWith('PINO_GREENFIELD_OPEN_UPLOAD: **RECOVERY_ARMED**'));assert.ok(comments[1].body.startsWith('PINO_GREENFIELD_OPEN_PROMOTION: **RECOVERY_ARMED**'));
  assert.equal(calls.filter(([u,m])=>u===cf&&m==='POST').length,1);
  assert.throws(()=>makeProtectedWranglerReopenDriver({env,admission:f.source.admission,heldConfigBytes:f.source.heldConfigBytes}),/UPLOAD_ALREADY_ARMED/);
  const restarted=makeProtectedReopenPromotionDriver({env,admission:f.source.admission,request:f.request,fetchImpl});
  await assert.rejects(restarted.persistUploadAttempt(armed,h(armed)),/UPLOAD_ALREADY_ARMED/);
 }finally{process.chdir(cwd);rmSync(root,{recursive:true,force:true});}
});


// A failed receipt is not a successful held release. Independently reconcile
// the exact durable promotion before even preparing OPEN.
async function pendingReconciliationFixture(){
 const x=await reopenFixture(),{admission}=x.source,{held,context}=admission;
 const oldControl='a'.repeat(40),newControl='b'.repeat(40);
 Object.assign(context.fields,{CONTROL_SHA:newControl,RECOVERY_CONTROL_SHA:oldControl,RECOVERY_ISSUE_NUMBER:'9',RECOVERY_RUN_ID:'125'});
 held.recoveryIssueNumber=9;held.recoveryRunId=125;
 held.status='REVIEW_EXACT_ARMED_HELD_PROMOTION_ONLY';held.reconciliationRequired=true;
 const original=held.receipt,prior=original.promotion;
 const {heldVersion,heldDeployment,...remaining}=original;
 held.receipt={...remaining,status:'HOLD',phase:'promotion',reason:'CUTOVER_PROMOTION_PROVIDER_RECEIPT_HOLD',
  upload:{...original.upload,knownVersion:candidate},
  promotion:{...prior,status:'HOLD',reason:'CUTOVER_PROMOTION_PROVIDER_RECEIPT_HOLD',armed:true,promotionAttempted:true,
   outcomeUncertain:true,knownDeployment:null,readback:null}};
 held.receipt.preflight.staging.sourceSha=oldControl;
 const {evidenceHash,...payload}=admission;admission.evidenceHash=h(payload);
 x.source.stagingSourceSha=newControl;x.source.stagingRunId=512;
 const underlying=x.request,worker='/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/workers/scripts/pino-core',
 predecessor=held.manifest.sourceManifest.predecessor;
 const drift={marker:false,previous:false,duplicate:false};
 x.request=async a=>{
  if(a.path===worker+'/versions'){
   const marker=held.receipt.upload.attempt.marker,annotations={'workers/tag':marker.tag,'workers/message':marker.message};
   const items=[{id:candidate,annotations}];
   if(drift.duplicate)items.push({id:openVersion,annotations});
   return {success:true,result:{items},result_info:{total_count:items.length}};
  }
  const r=await underlying(a);
  if(a.path===worker+'/deployments'&&!x.state.open){
   const active=r.result.deployments[0];
   const previous={id:predecessor.deployment,versions:[{version_id:predecessor.version,percentage:100}]};
   if(drift.marker)active.annotations={'workers/message':'incorrect'};
   if(drift.previous)previous.id=openDeployment;
   return {success:true,result:{deployments:[active,previous]}};
  }
  if(a.path===worker+'-staging/deployments')r.result.deployments[0].annotations['workers/message']='staging sha='+newControl+' run=512';
  if(a.path===worker+'-staging/versions/'+held.receipt.preflight.staging.version)r.result.annotations['workers/message']='staging sha='+newControl+' run=512';
  return r;
 };
 const observations=new Map();
 x.record=async(name,value)=>{x.events.push('record-'+name);observations.set(name,structuredClone(value));};
 return {...x,drift,observations};
}
test('failed held receipt uses exact independent protected reconciliation before any OPEN write',async()=>{
 const {executeProtectedReopen}=await import('./greenfield-protected-reopen-host.mjs'),f=await pendingReconciliationFixture();
 const r=await executeProtectedReopen(f);
 assert.equal(r.status,'OPEN_SERVING_AWAITING_AUTHENTICATED_POSTFLIGHT',r.reason);
 const proof=f.observations.get('preflight').heldPromotionReconciliation;
 assert.equal(proof.status,'EXACT_HELD_SERVING_CANDIDATE_OBSERVED');
 assert.equal(proof.versionId,candidate);assert.equal(proof.observedDeployment,deployment);
 assert.equal(proof.productionHold,true);assert.equal(proof.reopenAuthorized,false);assert.equal(proof.retryAuthorized,false);
 assert.equal(f.source.admission.held.receipt.status,'HOLD');
 assert.equal(f.events[0],'record-preflight');assert.equal(f.state.promoted,1);
});
test('failed held receipt with wrong marker, predecessor or duplicate version never prepares OPEN',async()=>{
 const {executeProtectedReopen}=await import('./greenfield-protected-reopen-host.mjs');
 for(const key of ['marker','previous','duplicate']){
  const f=await pendingReconciliationFixture();f.drift[key]=true;
  const r=await executeProtectedReopen(f);
  assert.equal(r.status,'HOLD',key);assert.equal(r.reason,'REOPEN_HELD_PROMOTION_RECONCILIATION_HOLD',key);
  assert.equal(f.state.uploaded,0);assert.equal(f.state.promoted,0);assert.deepEqual(f.events,[]);
 }
});
test('partial successful deployment POST is verified through fresh independent provider state, never replayed',async()=>{
 const {executeProtectedReopen}=await import('./greenfield-protected-reopen-host.mjs'),f=await reopenFixture(),submit=f.promotionDriver.submit;
 f.promotionDriver.submit=async(...a)=>{const r=await submit(...a);return {success:true,result:{id:r.result.id}};};
 const r=await executeProtectedReopen(f);
 assert.equal(r.status,'OPEN_SERVING_AWAITING_AUTHENTICATED_POSTFLIGHT',r.reason);assert.equal(f.state.promoted,1);
});
test('contradictory successful deployment POST must HOLD after exactly one promotion attempt',async()=>{
 const {executeProtectedReopen}=await import('./greenfield-protected-reopen-host.mjs'),f=await reopenFixture(),submit=f.promotionDriver.submit;
 f.promotionDriver.submit=async(...a)=>{await submit(...a);return {success:true,result:{id:deployment}};};
 const r=await executeProtectedReopen(f);
 assert.equal(r.status,'HOLD');assert.equal(r.reason,'REOPEN_OPEN_PROMOTION_RECEIPT_HOLD');assert.equal(f.state.promoted,1);
});

// Model the real timeout boundary: only preflight, upload arm and upload
// survived in the original ZIP; the promotion arm is a durable bot comment.
async function interruptedOpenFixture(){
 const {executeProtectedReopen}=await import('./greenfield-protected-reopen-host.mjs');
 const {OPEN_RECOVERY_CONFIRM,parseReopenRequest}=await import('./greenfield-reopen-admission.mjs');
 const x=await pendingReconciliationFixture(),original=x.source.admission,oldContext=original.context,oldId=oldContext.issueNumber,oldRun=oldContext.runId,oldControl=oldContext.fields.CONTROL_SHA;
 const oldBody=body(oldContext.fields),url='https://api.github.com/repos/'+repo+'/issues/'+oldId,time=new Date(x.now()).toISOString();
 oldContext.bodySha256=h(oldBody);
 {const {evidenceHash,...payload}=original;original.evidenceHash=h(payload);}
 const comments=[],arm=(header,attempt,status)=>{
  const digest=h(attempt),text=header+'\n\nAttempt SHA-256: '+digest+'\n\n'+JSON.stringify(attempt);
  const c={id:201+comments.length,body:text,issue_url:url,user:{id:41898282,login:'github-actions[bot]',type:'Bot'},created_at:time,updated_at:time};
  comments.push(c);return {status,attemptSha256:digest,issueNumber:oldId,commentId:c.id,bodySha256:h(text)};
 };
 x.uploadDriver.arm=async attempt=>{x.events.push('upload-arm');const receipt=arm('PINO_GREENFIELD_OPEN_UPLOAD: **RECOVERY_ARMED**',attempt,'DURABLE_UPLOAD_ATTEMPT_VERIFIED');x.observations.set('upload-arm',{attempt,receipt});return receipt;};
 let promotionAttempt,promotionReceipt;
 const originalSubmit=x.promotionDriver.submit;
 x.promotionDriver.persist=async attempt=>{promotionAttempt=structuredClone(attempt);promotionReceipt=arm('PINO_GREENFIELD_OPEN_PROMOTION: **RECOVERY_ARMED**',attempt,'DURABLE_PROMOTION_ATTEMPT_VERIFIED');return promotionReceipt;};
 x.promotionDriver.submit=async()=>{throw Error('simulated timeout before observed provider effect');};
 const first=await executeProtectedReopen(x);
 assert.equal(first.status,'HOLD');assert.equal(x.state.uploaded,1);assert.equal(x.state.promoted,0);assert.equal(first.ingressState,'UNKNOWN_AFTER_PROMOTION_ATTEMPT');
 const old=structuredClone(original),oldArchive=zip([['greenfield-protected-admission-review.json',old]]);
 const archive=zip(['preflight','upload-arm','upload'].map(k=>['greenfield-reopen-'+oldRun+'-'+k+'.json',x.observations.get(k)]));
 const oldIssue={id:old.context.issueId,number:oldId,title:REOPEN_TITLE,body:oldBody,user:actor,state:'open',comments:2};
 const run={id:oldRun,workflow_id:11,path:GREENFIELD_RELEASE_WORKFLOW,head_sha:oldControl,head_branch:'main',event:'issues',run_attempt:1,status:'completed',conclusion:'cancelled',
  actor,triggering_actor:actor,repository,head_repository:repository,created_at:new Date(x.now()-60000).toISOString(),updated_at:new Date(x.now()+60000).toISOString(),display_title:'Core greenfield production release #'+oldId+' @ '+oldControl};
 const job=(name,steps,conclusion)=>({name,run_id:oldRun,run_attempt:1,head_sha:oldControl,status:'completed',conclusion,steps:steps.map(([name,conclusion])=>({name,status:'completed',conclusion}))});
 const jobs=[job('admission',[['Review exact protected request and independently verify hosted archives','success'],['Verify cutover host and ingress contract without credentials','success']],'success'),
  job('protected-reopen',[['Install locked runtime dependencies','success'],['Execute separately authorized reopening','cancelled'],['Preserve reopening and postflight receipts','success']],'cancelled'),
  ...['protected-cutover','candidate-bootstrap','protected-recovery'].map(k=>job(k,[],'skipped'))];
 const meta=(id,name,bytes)=>({id,name,expired:false,size_in_bytes:bytes.length,digest:'sha256:'+h(bytes),created_at:time,expires_at:new Date(x.now()+86400000).toISOString(),
  workflow_run:{id:oldRun,repository_id:repoId,head_repository_id:repoId,head_branch:'main',head_sha:oldControl}});
 const a=meta(701,'greenfield-protected-admission-review-'+oldRun+'-1',oldArchive),b=meta(702,'greenfield-protected-reopen-'+oldRun+'-1',archive);
 const data={['issues/'+oldId]:oldIssue,['actions/runs/'+oldRun]:run,'actions/workflows/core-greenfield-production-release.yml':{id:11,path:GREENFIELD_RELEASE_WORKFLOW,state:'active'},
  ['actions/runs/'+oldRun+'/attempts/1/jobs?per_page=100']:{total_count:5,jobs},['actions/runs/'+oldRun+'/artifacts?per_page=100']:{total_count:2,artifacts:[a,b]},
  'actions/artifacts/701':a,'actions/artifacts/702':b,['issues/'+oldId+'/comments?per_page=100']:comments,'issues/comments/201':comments[0],'issues/comments/202':comments[1]};
 const control='d'.repeat(40),fields={...old.context.fields,CONFIRM:OPEN_RECOVERY_CONFIRM,CONTROL_SHA:control,OPEN_CONTROL_SHA:oldControl,OPEN_ISSUE_NUMBER:String(oldId),OPEN_RUN_ID:String(oldRun),
  OPEN_BODY_SHA256:h(oldBody),OPEN_ADMISSION_ARTIFACT_ID:'701',OPEN_ADMISSION_ARCHIVE_SHA256:h(oldArchive),OPEN_EXECUTION_ARTIFACT_ID:'702',OPEN_EXECUTION_ARCHIVE_SHA256:h(archive),
  OPEN_VERSION:openVersion,OPEN_PROMOTION_ARM_SHA256:h(promotionAttempt)};
 const current=structuredClone(old);
 current.context={...current.context,...parseReopenRequest(REOPEN_TITLE,body(fields)),kind:current.context.kind,status:current.context.status,issueNumber:10,issueId:1000,runId:126};
 {const {evidenceHash,...payload}=current;current.evidenceHash=h(payload);}
 const api=p=>structuredClone(data[p]),fetchArchive=id=>Buffer.from(id===701?oldArchive:id===702?archive:Buffer.alloc(0));
 x.source.admission=current;x.source.recheckAdmission=async()=>current;x.source.stagingSourceSha=control;x.source.stagingRunId=513;
 const {readFailedOpenReopen}=await import('./greenfield-open-recovery-evidence.mjs');
 const evidenceArgs={source:x.source,api,fetchArchive,now:x.now()+120000};
 x.source.openRecovery=readFailedOpenReopen(evidenceArgs);
 const request=x.request,worker='/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/workers/scripts/pino-core';
 const drift={duplicate:false,priorPromotion:false};
 x.request=async a=>{
  const r=await request(a);
  if(a.path===worker+'/versions'){
   const m=x.source.openRecovery.upload.attempt.marker,annotations={'workers/tag':m.tag,'workers/message':m.message};
   r.result.items.push({id:openVersion,annotations});if(drift.duplicate)r.result.items.push({id:'11111111-1111-4111-8111-111111111111',annotations});
   r.result_info.total_count=r.result.items.length;
  }
  if(a.path===worker+'/deployments'&&!x.state.open&&drift.priorPromotion)r.result.deployments.unshift({id:openDeployment,versions:[{version_id:openVersion,percentage:100}],annotations:{'workers/message':promotionAttempt.marker}});
  if(a.path===worker+'-staging/deployments')r.result.deployments[0].annotations['workers/message']='staging sha='+control+' run=513';
  if(a.path===worker+'-staging/versions/'+current.held.receipt.preflight.staging.version)r.result.annotations['workers/message']='staging sha='+control+' run=513';
  return r;
 };
 x.events.length=0;x.observations.clear();
 x.promotionDriver={persist:async(a,sha)=>{x.events.push('recovery-promotion-arm');return {status:'DURABLE_PROMOTION_ATTEMPT_VERIFIED',attemptSha256:sha,issueNumber:10,commentId:301,bodySha256:'b'.repeat(64)};},
  submit:originalSubmit};
 delete x.uploadDriver;
 return {...x,drift,data,evidenceArgs,old,fields,control,oldIssue,oldRun,promotionAttempt,promotionReceipt};
}

test('interrupted OPEN evidence recovers only the already-uploaded version through a distinct authority and one new promotion',async()=>{
 const {executeProtectedReopen}=await import('./greenfield-protected-reopen-host.mjs'),x=await interruptedOpenFixture();
 const r=await executeProtectedReopen(x);
 assert.equal(r.status,'OPEN_SERVING_AWAITING_AUTHENTICATED_POSTFLIGHT',r.reason);
 assert.equal(r.knownVersion,openVersion);assert.equal(r.knownDeployment,openDeployment);
 assert.equal(r.uploadAttempted,false);assert.equal(x.state.uploaded,1);assert.equal(x.state.promoted,1);
 assert.equal(r.promotion.attempt.recoveryOf.promotionArmSha256,x.promotionReceipt.attemptSha256);
 assert.equal(x.observations.get('recovery').status,'EXACT_INTERRUPTED_OPEN_NON_SERVING_OBSERVED');
 assert.deepEqual(x.events,['record-preflight','record-recovery','record-upload','recovery-promotion-arm','promote','record-promotion','record-postflight']);
});
test('interrupted OPEN review denies changed archives, edited bot arm, non-terminal or retried job, and altered old request',async()=>{
 const {readFailedOpenReopen}=await import('./greenfield-open-recovery-evidence.mjs');
 for(const change of [x=>{x.data['actions/artifacts/702'].digest='sha256:'+'0'.repeat(64);},
  x=>{x.data['issues/comments/202'].updated_at='2099-01-01T00:00:00Z';},x=>{x.data['actions/runs/'+x.oldRun].run_attempt=2;},
  x=>{x.data['actions/runs/'+x.oldRun].status='in_progress';},x=>{x.oldIssue.body+='\nOTHER: YES';}]){
  const x=await interruptedOpenFixture();change(x);assert.throws(()=>readFailedOpenReopen(x.evidenceArgs),/REOPEN_RECOVERY_/);
 }
});
test('interrupted OPEN recovery refuses duplicate version, prior promotion or binding drift without upload or promotion',async()=>{
 const {executeProtectedReopen}=await import('./greenfield-protected-reopen-host.mjs');
 for(const modify of [x=>{x.drift.duplicate=true;},x=>{x.drift.priorPromotion=true;},x=>{x.state.bindingDrift=true;},x=>{x.uploadDriver={};},
  x=>{x.source.openRecovery.promotionArm.attempt.uploadSha256='a'.repeat(64);}]){
  const x=await interruptedOpenFixture();modify(x);const r=await executeProtectedReopen(x);
  assert.equal(r.status,'HOLD',r.reason);assert.equal(x.state.uploaded,1);assert.equal(x.state.promoted,0);
 }
});
test('promotion-only actual protected driver refuses upload, rechecks historical evidence and cannot arm twice',async()=>{
 const {makeProtectedReopenPromotionDriver}=await import('./greenfield-held-promotion-driver.mjs');
 const {makeProtectedWranglerReopenDriver}=await import('./greenfield-cutover-wrangler-driver.mjs');
 const {executeProtectedReopen}=await import('./greenfield-protected-reopen-host.mjs'),x=await interruptedOpenFixture();
 const admission=x.source.admission,issue={id:admission.context.issueId,number:10,title:REOPEN_TITLE,body:body(x.fields),user:actor,state:'open'};
 const env={...process.env,...x.f.env,GITHUB_JOB:'protected-reopen',GITHUB_RUN_ID:'126',GITHUB_SHA:x.control,GITHUB_WORKFLOW_SHA:x.control,
  GITHUB_WORKSPACE:process.cwd(),RUNNER_TEMP:process.cwd(),CLOUDFLARE_API_TOKEN:'SYNTHETIC_CF_ONLY',GH_TOKEN:'SYNTHETIC_GH_ONLY'};
 const url='https://api.github.com/repos/'+repo+'/issues/10',cf='https://api.cloudflare.com/client/v4/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/workers/scripts/pino-core/deployments';
 const comments=[],calls=[];let rechecks=0;
 const fetchImpl=async(u,o)=>{
  calls.push([u,o.method]);const b=o.body?JSON.parse(o.body):null;
  if(u===cf){assert.equal(o.method,'POST');assert.equal(o.headers.Authorization,'Bearer SYNTHETIC_CF_ONLY');assert.equal(comments.length,1);
   return Response.json(await x.promotionDriver.submit({method:'POST',path:u.slice('https://api.cloudflare.com/client/v4'.length),body:b},JSON.parse(comments[0].body.split('\n\n').at(-1))));}
  assert.equal(o.headers.Authorization,'Bearer SYNTHETIC_GH_ONLY');
  if(u===url)return Response.json({...issue,comments:comments.length});
  if(u===url+'/comments?per_page=100')return Response.json(comments);
  if(u===url+'/comments'){assert.equal(o.method,'POST');const c={id:901,body:b.body,issue_url:url,user:{id:41898282,login:'github-actions[bot]',type:'Bot'},created_at:'2026-12-07T12:00:00Z',updated_at:'2026-12-07T12:00:00Z'};comments.push(c);return Response.json(c,{status:201});}
  if(u.endsWith('/issues/comments/901'))return Response.json(comments[0]);
  throw Error('unexpected '+u);
 };
 const options={env,admission,request:x.request,fetchImpl,openRecovery:x.source.openRecovery,recheckOpenRecovery:()=>{rechecks++;return x.source.openRecovery;}};
 assert.throws(()=>makeProtectedWranglerReopenDriver({env,admission,heldConfigBytes:x.source.heldConfigBytes}),/OPEN_RECOVERY_CANNOT_UPLOAD/);
 assert.throws(()=>makeProtectedReopenPromotionDriver({...options,openRecovery:undefined}),/OPEN_RECOVERY_PROMOTION_CONTEXT_REQUIRED/);
 const p=makeProtectedReopenPromotionDriver(options);
 await assert.rejects(p.persistUploadAttempt(x.source.openRecovery.uploadArm.attempt,x.source.openRecovery.uploadArm.receipt.attemptSha256),/RECOVERY_CANNOT_ARM_UPLOAD/);
 const result=await executeProtectedReopen({...x,promotionDriver:p});
 assert.equal(result.status,'OPEN_SERVING_AWAITING_AUTHENTICATED_POSTFLIGHT',result.reason);
 assert.equal(rechecks,2);assert.equal(comments.length,1);assert.ok(comments[0].body.startsWith('PINO_GREENFIELD_OPEN_PROMOTION: **RECOVERY_ARMED**'));
 assert.equal(calls.filter(([u,m])=>u===cf&&m==='POST').length,1);assert.equal(x.state.uploaded,1);
 const restarted=makeProtectedReopenPromotionDriver(options);
 await assert.rejects(restarted.persist(result.promotion.attempt,h(result.promotion.attempt)),/PROMOTION_ALREADY_ARMED/);
});