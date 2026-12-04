// PAP-1017: fixed-scope S3 conditional-create journal transport with independent REST readback.
// No CLI, credential acquisition, operator admission, or live release authority.
// https://developers.cloudflare.com/r2/api/s3/conditional-operations/
import {createHash,createHmac} from 'node:crypto';
import {canonical,validateContext,validateChain,JOURNAL_PHASE_COUNT} from './greenfield-journal-chain.mjs';
import {openRestGreenfieldJournalReader} from './greenfield-rest-journal-reader.mjs';
const host='952c3c8a236f8e4cbcf6ee10b86ad70c.r2.cloudflarestorage.com';
const bucket='pino-q1-journal-pap1017';
const maxBytes=32768,hash=/^[a-f0-9]{64}$/;
const noAuthority=Object.freeze({releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,deployable:false,providerMutationAuthorized:false,providerEvidenceVerified:false,hostedDurabilityVerified:false,runtimeAdmitted:false,writerClosureVerified:false,producerAuthenticated:false,bindingIdentityVerified:false});
const need=(ok,reason)=>{if(!ok)throw Error(reason);};
const hold=reason=>({status:'HOLD',reason,...noAuthority});
const sha256=x=>createHash('sha256').update(x).digest('hex');
const hmac=(k,v)=>createHmac('sha256',k).update(v).digest();
function signedPut({path,raw,at,accessKeyId,secretAccessKey}){
 const payloadHash=sha256(raw),date=new Date(at).toISOString().replace(/[:-]|\.\d{3}/g,'');
 const day=date.slice(0,8),scope=day+'/auto/s3/aws4_request';
 const headers={'content-type':'application/json',host,'if-none-match':'*','x-amz-content-sha256':payloadHash,'x-amz-date':date};
 const keys=Object.keys(headers).sort(),signedHeaders=keys.join(';');
 const request=['PUT',path,'',keys.map(k=>k+':'+headers[k]+'\n').join(''),signedHeaders,payloadHash].join('\n');
 const toSign=['AWS4-HMAC-SHA256',date,scope,sha256(request)].join('\n');
 const key=hmac(hmac(hmac(hmac('AWS4'+secretAccessKey,day),'auto'),'s3'),'aws4_request');
 return {...headers,authorization:'AWS4-HMAC-SHA256 Credential='+accessKeyId+'/'+scope+', SignedHeaders='+signedHeaders+', Signature='+hmac(key,toSign).toString('hex')};
}
/** Caller must independently authenticate original context, evidence, scope and exclusive operator.
 * Distinct bucket-scoped S3 credentials are required; REST token is only used by the independent reader.
 * No automatic retry, overwrite, delete, arbitrary path, or generic signed-request API is exposed.
 */
export function openS3GreenfieldJournalWriter({context,restToken,accessKeyId,secretAccessKey,expectedPolicyDigest,fetchImpl=fetch,clock=Date.now}={}){
 validateContext(context);
 need(typeof accessKeyId==='string'&&/^[a-f0-9]{32}$/.test(accessKeyId)&&typeof secretAccessKey==='string'&&hash.test(secretAccessKey),'JOURNAL_S3_CREDENTIAL_INVALID');
 need(typeof expectedPolicyDigest==='string'&&hash.test(expectedPolicyDigest)&&typeof clock==='function'&&typeof fetchImpl==='function','JOURNAL_S3_INPUT_INVALID');
 const c=Object.freeze({...context});
 const reader=openRestGreenfieldJournalReader({context:c,token:restToken,fetchImpl,clock});
 const pathFor=n=>'/'+bucket+'/pap1017-q1-journal/v1/'+c.windowId+'/'+String(n).padStart(2,'0')+'.json';
 const checkTime=(start,receipt)=>{
  const at=clock(),receiptAt=Date.parse(receipt.at);
  need(Number.isFinite(at)&&at>=start&&at-start<=120000&&at<Date.parse(c.windowEnd)&&receiptAt<=at&&at-receiptAt<=60000,'JOURNAL_S3_WINDOW_OR_RECEIPT_STALE');
  return at;
 };
 async function appendIfHead(expectedHead,receipt){
  let attempted=false;
  try{
   need(expectedHead===null||typeof expectedHead==='string'&&hash.test(expectedHead),'JOURNAL_S3_HEAD_INVALID');
   need(receipt&&Object.getPrototypeOf(receipt)===Object.prototype,'JOURNAL_S3_RECEIPT_INVALID');
   const r=structuredClone(receipt),start=clock();
   checkTime(start,r);
   const before=await reader.read();
   need(before.status==='REVIEW_REST_JOURNAL_READBACK_ONLY'&&before.policyDigest===expectedPolicyDigest&&before.head===expectedHead,'JOURNAL_S3_PRECONDITION_HOLD');
   validateChain(c,[...before.entries,r]);
   need(Number.isSafeInteger(r.sequence)&&r.sequence>=1&&r.sequence<=JOURNAL_PHASE_COUNT,'JOURNAL_S3_SEQUENCE_INVALID');
   const raw=canonical(r),size=Buffer.byteLength(raw);
   need(size>0&&size<=maxBytes,'JOURNAL_S3_BODY_SIZE_INVALID');
   const at=checkTime(start,r),path=pathFor(r.sequence);
   const headers=signedPut({path,raw,at,accessKeyId,secretAccessKey});
   // Once attempted, uncertain response or failed readback stays HOLD. Never retry.
   attempted=true;
   const response=await fetchImpl('https://'+host+path,{method:'PUT',headers,body:raw,redirect:'error',signal:AbortSignal.timeout(15000)});
   const status=response?.status,tag=response?.headers?.get('etag');
   await response?.body?.cancel().catch(()=>{});
   if(status===412)return hold('JOURNAL_S3_CONDITIONAL_CREATE_CONFLICT');
   // R2 bucket lock may reject an existing key with 409 instead of 412.
   // Do not infer an outcome from a generic 409 or replay after unknown response.
   need(status===200&&response.ok===true&&tag==='"'+createHash('md5').update(raw).digest('hex')+'"','JOURNAL_S3_PUT_RESPONSE_DRIFT');
   const after=await reader.read();
   checkTime(start,r);
   need(after.status==='REVIEW_REST_JOURNAL_READBACK_ONLY'&&after.policyDigest===expectedPolicyDigest&&after.head===r.receiptHash&&after.entries.length===before.entries.length+1&&after.entries.every((x,i)=>canonical(x)===canonical(i<before.entries.length?before.entries[i]:r)),'JOURNAL_S3_POST_APPEND_READBACK_DRIFT');
   return {...after,status:'REVIEW_S3_JOURNAL_APPENDED_ONLY',...noAuthority};
  }catch(e){
   return hold(attempted?'JOURNAL_S3_APPEND_OUTCOME_UNKNOWN':(/^JOURNAL_[A-Z0-9_]+$/.test(e?.message??'')?e.message:'JOURNAL_S3_PRECONDITION_HOLD'));
  }
 }
 return Object.freeze({appendIfHead});
}
