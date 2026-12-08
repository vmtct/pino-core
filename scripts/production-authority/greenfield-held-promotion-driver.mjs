// PAP-1017 Production Preflight. Narrow protected transport for one held
// promotion. Persist the exact recovery identity in the approved GitHub issue
// before any traffic change; no retry, force, settings change or rollback.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {requireProtectedUploadContext,requireProtectedReopenUploadContext} from './greenfield-cutover-wrangler-driver.mjs';
import {buildHeldPromotionProviderRequest} from './greenfield-held-promotion.mjs';
import {GREENFIELD_RELEASE_TITLE} from './greenfield-release-request.mjs';
import {REOPEN_TITLE,buildReopenVersionMarker,buildReopenPromotionProviderRequest} from './greenfield-reopen-admission.mjs';
import {RECOVERY_PROMOTION_ARM_HEADER} from './greenfield-held-recovery-evidence.mjs';
const repo='vmtct/pino-core',github='https://api.github.com/repos/'+repo;
const cf='https://api.cloudflare.com/client/v4';
const hash=x=>createHash('sha256').update(typeof x==='string'?x:JSON.stringify(x)).digest('hex');
const hex=/^[a-f0-9]{64}$/;
const check=(ok,reason)=>{if(!ok)throw Error('CUTOVER_'+reason);};
const credential=v=>typeof v==='string'&&v.length>0&&v.length<=8192&&!/[\x00-\x20\x7f]/.test(v);
const bot=c=>c?.user?.id===41898282&&c.user.login==='github-actions[bot]'&&c.user.type==='Bot';
function receiptBody(header,attempt,sha){
 check(hex.test(sha)&&sha===hash(attempt),'PROMOTION_ARM_DIGEST_DRIFT');
 return header+'\n\nAttempt SHA-256: '+sha+'\n\n'+JSON.stringify(attempt);
}
async function jsonResponse(response){
 check(response?.ok===true&&response.body&&typeof response.body.getReader==='function','PROMOTION_HTTP_HOLD');
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;check(size<=4*1024*1024,'PROMOTION_RESPONSE_TOO_LARGE');chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function makeProtectedPromotionDriver({env=process.env,admission,request,fetchImpl=fetch,mode,recoveryContext,recheckContext,originalUploadArm,openRecovery,recheckOpenRecovery}={}){
 const reopen=mode==='reopen',recover=mode==='recovery',recoverOpen=reopen&&Boolean(admission?.context?.fields?.OPEN_CONTROL_SHA);
 check(recoverOpen===Boolean(openRecovery)&&(!recoverOpen||typeof recheckOpenRecovery==='function'&&openRecovery.status==='REVIEW_EXACT_ARMED_OPEN_ONLY'&&
  openRecovery.promotionArm?.receipt?.attemptSha256===admission.context.fields.OPEN_PROMOTION_ARM_SHA256&&
  openRecovery.upload?.receipt?.versionId===admission.context.fields.OPEN_VERSION),'OPEN_RECOVERY_PROMOTION_CONTEXT_REQUIRED');
 const original=admission?.request;
 if(recover)check(env?.GITHUB_JOB==='protected-recovery'&&typeof recheckContext==='function'&&recoveryContext&&originalUploadArm&&
  recoveryContext.fields?.HELD_VERSION&&recoveryContext.runId===Number(env.GITHUB_RUN_ID)&&
  recoveryContext.fields?.CONTROL_SHA===env.GITHUB_SHA,'RECOVERY_PROMOTION_CONTEXT_REQUIRED');
 const identity=reopen?requireProtectedReopenUploadContext(env,admission):recover?{
  coreSha:original?.fields?.CORE_SHA,manifestSha256:admission?.manifest?.manifestSha256,runId:Number(original?.runId),
  issueNumber:original?.issueNumber,authorizationBodySha256:original?.authorizationBodySha256,
 }:requireProtectedUploadContext(env,admission);
 const context=reopen?admission.context:admission.request,manifest=reopen?admission.held.manifest:admission.manifest.manifest;
 const predecessor=reopen?{version:admission.held.heldVersion,deployment:admission.held.heldDeployment}:manifest.sourceManifest.predecessor;
 const heldHeader='PINO_GREENFIELD_HELD_PROMOTION: **RECOVERY_ARMED**';
 const header=reopen?'PINO_GREENFIELD_OPEN_PROMOTION: **RECOVERY_ARMED**':recover?RECOVERY_PROMOTION_ARM_HEADER:heldHeader;
 const uploadHeader=reopen?'PINO_GREENFIELD_OPEN_UPLOAD: **RECOVERY_ARMED**':'PINO_GREENFIELD_NON_SERVING_UPLOAD: **RECOVERY_ARMED**';
 const approvalTitle=reopen?REOPEN_TITLE:GREENFIELD_RELEASE_TITLE;
 const uploadMarker=reopen?buildReopenVersionMarker(admission):{message:'PINO_GREENFIELD_CANDIDATE:'+identity.coreSha+':'+identity.manifestSha256+':'+identity.runId,tag:'pap1017-'+identity.coreSha.slice(0,12)+'-'+identity.runId};
 const configSha256=reopen?admission.held.openConfigSha256:manifest.sourceManifest.artifacts.producer.configDigest;
 const ghToken=env.GH_TOKEN,cfToken=env.CLOUDFLARE_API_TOKEN;
 check(credential(ghToken)&&credential(cfToken)&&typeof request==='function'&&typeof fetchImpl==='function','PROMOTION_PROTECTED_CREDENTIALS_REQUIRED');
 const issueUrl=github+'/issues/'+identity.issueNumber,commentUrl=issueUrl+'/comments';
 let persistAttempted=false,submitted=false,armedAttempt=null,armedReceipt=null,uploadAttempted=false;
 const call=async(url,method,token,body)=>{
  try{return await jsonResponse(await fetchImpl(url,{method,headers:{Authorization:'Bearer '+token,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(15000)}));}
  catch{throw Error('CUTOVER_PROMOTION_PROTECTED_TRANSPORT_HOLD');}
 };
 const gh=(url,method='GET',body)=>call(url,method,ghToken,body);
 const issue=async()=>{
  const i=await gh(issueUrl);
  check(i?.number===identity.issueNumber&&i.id===context.issueId&&i.state==='open'&&!i.pull_request&&
   i.user?.id===56582243&&i.user.login==='vmtct'&&i.title===approvalTitle&&
   hash(i.body)===identity.authorizationBodySha256&&Number.isSafeInteger(i.comments)&&i.comments>=0&&i.comments<100,'PROMOTION_ISSUE_DRIFT');
  return i;
 };
 const comments=async()=>{
  const i=await issue(),list=await gh(commentUrl+'?per_page=100');
  check(Array.isArray(list)&&list.length===i.comments&&new Set(list.map(c=>c.id)).size===list.length,'PROMOTION_COMMENT_CENSUS_HOLD');
  return list;
 };
 const validateAttempt=attempt=>{
  if(recoverOpen)check(attempt?.candidateVersion===openRecovery.upload.receipt.versionId&&attempt.uploadSha256===hash(openRecovery.upload)&&
   attempt.uploadReceiptSha256===openRecovery.upload.receipt.receiptSha256&&equal(attempt.recoveryOf,{issueNumber:Number(context.fields.OPEN_ISSUE_NUMBER),
    runId:Number(context.fields.OPEN_RUN_ID),promotionArmSha256:context.fields.OPEN_PROMOTION_ARM_SHA256}),'OPEN_RECOVERY_ATTEMPT_DRIFT');
  check(attempt&&Object.entries(identity).every(([key,value])=>attempt[key]===value)&&
   equal(attempt.predecessor,predecessor)&&(!recover||attempt.candidateVersion===recoveryContext.fields.HELD_VERSION&&
    equal(attempt.recoveryAuthority,{issueNumber:recoveryContext.issueNumber,runId:recoveryContext.runId,bodySha256:recoveryContext.bodySha256})),
   'PROMOTION_ATTEMPT_CONTEXT_DRIFT');
  return reopen?buildReopenPromotionProviderRequest(attempt):buildHeldPromotionProviderRequest(attempt);
 };
 const validateComment=(c,expected,id)=>check(c?.id===id&&Number.isSafeInteger(id)&&id>0&&bot(c)&&c.issue_url===issueUrl&&
  c.body===expected&&typeof c.created_at==='string'&&Number.isFinite(Date.parse(c.created_at))&&c.created_at===c.updated_at,'PROMOTION_DURABLE_COMMENT_DRIFT');
 const readArm=async(attempt,receipt)=>{
  await issue();
  const expected=receiptBody(header,attempt,receipt.attemptSha256),id=receipt.commentId;
  check(receipt.issueNumber===identity.issueNumber&&receipt.bodySha256===hash(expected),'PROMOTION_DURABLE_RECEIPT_DRIFT');
  const list=await comments(),arms=list.filter(c=>c.body?.startsWith(header));
  check(arms.length===1,'PROMOTION_DURABLE_COMMENT_AMBIGUOUS');
  validateComment(arms[0],expected,id);
  validateComment(await gh(github+'/issues/comments/'+id),expected,id);
 };
 const validateUpload=attempt=>{
  const expected=manifest.sourceManifest.artifacts.producer;
  check(attempt&&Object.entries(identity).every(([key,value])=>attempt[key]===value)&&attempt.bundleSha256===expected.bundleDigest&&
   attempt.configSha256===configSha256&&hex.test(attempt.sourceMapSha256??'')&&equal(attempt.marker,uploadMarker)&&Number.isFinite(Date.parse(attempt.armedAt)),'UPLOAD_ARM_CONTEXT_DRIFT');
 };
 const uploadBody=(attempt,sha)=>{validateUpload(attempt);check(hex.test(sha)&&hash(attempt)===sha,'UPLOAD_ARM_DIGEST_DRIFT');return uploadHeader+'\n\nAttempt SHA-256: '+sha+'\n\n'+JSON.stringify(attempt);};
 const readUpload=async(attempt,receipt)=>{
  const expected=uploadBody(attempt,receipt.attemptSha256),list=await comments(),arms=list.filter(c=>c.body?.startsWith(uploadHeader));
  check(receipt.issueNumber===identity.issueNumber&&receipt.bodySha256===hash(expected)&&arms.length===1,'UPLOAD_DURABLE_ARM_DRIFT');
  validateComment(arms[0],expected,receipt.commentId);
  validateComment(await gh(github+'/issues/comments/'+receipt.commentId),expected,receipt.commentId);
 };
 return {
  async persistUploadAttempt(attempt,sha){
   check(!recover&&!recoverOpen,'RECOVERY_CANNOT_ARM_UPLOAD');
   const body=uploadBody(attempt,sha),list=await comments();
   check(!uploadAttempted&&!persistAttempted&&!submitted&&list.every(c=>!c.body?.startsWith(uploadHeader)&&!c.body?.startsWith(header)),'UPLOAD_ALREADY_ARMED');
   uploadAttempted=true;
   const c=await gh(commentUrl,'POST',{body});validateComment(c,body,c?.id);
   const receipt={status:'DURABLE_UPLOAD_ATTEMPT_VERIFIED',attemptSha256:sha,issueNumber:identity.issueNumber,commentId:c.id,bodySha256:hash(body)};
   await readUpload(attempt,receipt);return receipt;
  },
  async verifyUploadAttempt(attempt,receipt){check(!recoverOpen&&uploadAttempted&&receipt?.status==='DURABLE_UPLOAD_ATTEMPT_VERIFIED','UPLOAD_ARM_REQUIRED');await readUpload(attempt,receipt);},
  async persist(attempt,sha){
   validateAttempt(attempt);check(!persistAttempted&&!submitted&&(!reopen||uploadAttempted||recoverOpen),'PROMOTION_ALREADY_ARMED');
   const body=receiptBody(header,attempt,sha),list=await comments();
   check(list.every(c=>!c.body?.startsWith(header)&&(!recover||!c.body?.startsWith(heldHeader))&&(!recoverOpen||!c.body?.startsWith(uploadHeader))),'PROMOTION_ALREADY_ARMED');
   if(recoverOpen)check(equal(await recheckOpenRecovery(),openRecovery),'OPEN_RECOVERY_EVIDENCE_DRIFT');
   if(recover){
    check(equal(await recheckContext(),recoveryContext),'RECOVERY_PROMOTION_CONTEXT_DRIFT');
    await readUpload(originalUploadArm.attempt,originalUploadArm.receipt);
   }
   persistAttempted=true;
   const c=await gh(commentUrl,'POST',{body});
   validateComment(c,body,c?.id);
   const receipt={status:'DURABLE_PROMOTION_ATTEMPT_VERIFIED',attemptSha256:sha,issueNumber:identity.issueNumber,commentId:c.id,bodySha256:hash(body)};
   await readArm(attempt,receipt);
   armedAttempt=structuredClone(attempt);armedReceipt=structuredClone(receipt);
   return receipt;
  },
  async submit(input,attempt,receipt){
   const expected=validateAttempt(attempt);
   check(persistAttempted&&!submitted&&equal(armedAttempt,attempt)&&equal(armedReceipt,receipt)&&equal(expected,input),'PROMOTION_SUBMISSION_REFUSED');
   await readArm(attempt,receipt);
   if(recoverOpen)check(equal(await recheckOpenRecovery(),openRecovery),'OPEN_RECOVERY_EVIDENCE_DRIFT');
   if(recover){
    check(equal(await recheckContext(),recoveryContext),'RECOVERY_PROMOTION_CONTEXT_DRIFT');
    await readUpload(originalUploadArm.attempt,originalUploadArm.receipt);
   }
   const deployment=await request({method:'GET',path:expected.path});
   const current=deployment?.result?.deployments?.[0];
   check(deployment?.success===true&&current?.id===attempt.predecessor.deployment&&
    equal(current.versions,[{version_id:attempt.predecessor.version,percentage:100}])&&(!reopen||current.annotations?.['workers/message']===admission.held.receipt.promotion.attempt.marker),'PROMOTION_LAST_PREDECESSOR_DRIFT');
   // Only one fixed deployment POST. Do not use Wrangler versions deploy:
   // it may patch non-versioned settings following the traffic mutation.
   submitted=true;
   return call(cf+expected.path,'POST',cfToken,expected.body);
  }
 };
}

export function makeProtectedRecoveredPromotionDriver(options={}){return makeProtectedPromotionDriver({...options,mode:'recovery'});}
export function makeProtectedHeldPromotionDriver({env=process.env,admission,request,fetchImpl=fetch}={}){return makeProtectedPromotionDriver({env,admission,request,fetchImpl,mode:'cutover'});}
export function makeProtectedReopenPromotionDriver({env=process.env,admission,request,fetchImpl=fetch,openRecovery,recheckOpenRecovery}={}){return makeProtectedPromotionDriver({env,admission,request,fetchImpl,mode:'reopen',openRecovery,recheckOpenRecovery});}
