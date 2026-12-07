import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {reviewHeldCutoverRecovery} from './greenfield-held-cutover-recovery.mjs';
import {buildCandidateVersionMarker} from './greenfield-cutover-version-readback.mjs';
const core='a'.repeat(40),d='d'.repeat(64),runId=123,old='11111111-1111-4111-8111-111111111111',oldDep='22222222-2222-4222-8222-222222222222',candidate='33333333-3333-4333-8333-333333333333',newDep='44444444-4444-4444-8444-444444444444',nonce='55555555-5555-4555-8555-555555555555';
const target={oldDb:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',candidateDb:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',media:'pino-media',memberMedia:'pino-member-media-cutover-pap1017',staffDocuments:'pino-staff-documents-cutover-pap1017',retainAllR2:true,legacyIdentityTransfer:false};
const flags={releaseAuthorized:false,reopenAuthorized:false,rollbackAuthorized:false,deleteAuthorized:false,deployable:false};
function fixture(){
 const predecessor={version:old,deployment:oldDep};
 const manifest={kind:'PINO_GREENFIELD_RELEASE_MANIFEST_V1',mode:'GREENFIELD_CLEAN_CUTOVER',status:'IMMUTABLE_RELEASE_PLAN_REVIEW_ONLY',sourceManifest:{source:{core},predecessor,target,artifacts:{producer:{bundleDigest:d,configDigest:d}}},...flags};
 const manifestSha256=createHash('sha256').update(JSON.stringify(manifest)).digest('hex'),marker=buildCandidateVersionMarker({manifest,manifestSha256,runId});
 const uploadAttempt={manifestSha256,coreSha:core,runId,marker,issueNumber:7,authorizationBodySha256:d,bundleSha256:d,configSha256:d};
 const promotionAttempt={kind:'PINO_GREENFIELD_HELD_PROMOTION_ATTEMPT_V1',manifestSha256,coreSha:core,runId,issueNumber:7,authorizationBodySha256:d,predecessor,candidateVersion:candidate,ingressMode:'HOLD',marker:'PINO_GREENFIELD_HELD_PROMOTION:'+core+':'+manifestSha256+':'+runId+':'+nonce};
 const oldDeployment={id:oldDep,versions:[{version_id:old,percentage:100}]},candidateDeployment={id:newDep,versions:[{version_id:candidate,percentage:100}],annotations:{'workers/message':promotionAttempt.marker}};
 const state={serving:false,missing:false,duplicate:false,open:false,wrongMarker:false,wrongPrevious:false},db=id=>({name:'DB',type:'d1',id}),r2=(name,bucket_name)=>({name,type:'r2_bucket',bucket_name}),v=(name,text)=>({name,type:'plain_text',text});
 const oldBindings=[db(target.oldDb),r2('MEDIA',target.media),r2('STAFF_DOCUMENTS','pino-staff-documents-prod')];
 const request=async a=>{
  assert.equal(a.method,'GET');let result,info;
  if(a.path.endsWith('/workers/scripts'))result=[{id:'pino-core'}];
  else if(a.path.endsWith('/deployments'))result={deployments:state.serving?[state.wrongMarker?{...candidateDeployment,annotations:{}}:candidateDeployment,state.wrongPrevious?{...oldDeployment,id:nonce}:oldDeployment]:[oldDeployment]};
  else if(a.path.endsWith('/versions')){const row={id:candidate,annotations:{'workers/tag':marker.tag,'workers/message':marker.message}};const items=state.missing?[]:state.duplicate?[row,{...row,id:nonce}]:[row];result={items};info={total_count:items.length};}
  else if(a.path.endsWith('/subdomain'))result={enabled:false,previews_enabled:false};
  else if(a.path.endsWith('/versions/'+old))result={id:old,resources:{bindings:oldBindings}};
  else if(a.path.endsWith('/versions/'+candidate))result={id:candidate,annotations:{'workers/tag':marker.tag,'workers/message':marker.message},resources:{bindings:[db(target.candidateDb),r2('MEDIA',target.media),r2('MEMBER_MEDIA',target.memberMedia),r2('STAFF_DOCUMENTS',target.staffDocuments),v('APP_ENV','production'),v('MEMBER_MEDIA_BUCKET_IDENTITY',target.memberMedia),v('PINO_GREENFIELD_INGRESS_MODE',state.open?'OPEN':'HOLD')]}};
  else throw Error('unexpected '+a.path);
  return {success:true,result:structuredClone(result),...(info?{result_info:info}:{})};
 };
 return {manifest,manifestSha256,runId,uploadAttempt,promotionAttempt,request,state};
}
test('read-only recovery finds original non-serving upload even without CLI response',async()=>{const f=fixture();delete f.promotionAttempt;const r=await reviewHeldCutoverRecovery(f);assert.equal(r.status,'EXACT_NON_SERVING_CANDIDATE_OBSERVED',r.reason);assert.equal(r.versionId,candidate);assert.equal(r.retryAuthorized,false);});
test('read-only recovery identifies original held promotion and its exact predecessor',async()=>{const f=fixture();f.state.serving=true;const r=await reviewHeldCutoverRecovery(f);assert.equal(r.status,'EXACT_HELD_SERVING_CANDIDATE_OBSERVED',r.reason);assert.equal(r.rollbackAuthorized,false);assert.equal(r.reopenAuthorized,false);});
for(const key of ['missing','duplicate','open','wrongMarker','wrongPrevious'])test('recovery holds '+key,async()=>{const f=fixture();f.state.serving=key==='wrongMarker'||key==='wrongPrevious';f.state[key]=true;const r=await reviewHeldCutoverRecovery(f);assert.equal(r.status,'HOLD');assert.equal(r.retryAuthorized,false);assert.equal(r.rollbackAuthorized,false);});
