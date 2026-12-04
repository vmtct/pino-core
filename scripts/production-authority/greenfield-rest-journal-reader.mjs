// PAP-1017: bounded provider REST journal reader; review only.
// A protected caller must authenticate the original window and independent proofs.
// No CLI, credential acquisition, write method, or release authority.
import {validateContext,JOURNAL_PHASE_COUNT} from './greenfield-journal-chain.mjs';
import {openHostedGreenfieldJournalReader} from './greenfield-hosted-journal-store.mjs';
import {collectGreenfieldJournalBucketObservation} from './greenfield-journal-bucket-observer.mjs';
import {makeJournalPerimeterGetTransport} from './greenfield-hosted-journal-perimeter.mjs';

const accountId='952c3c8a236f8e4cbcf6ee10b86ad70c';
const base='/accounts/'+accountId+'/r2/buckets/pino-q1-journal-pap1017/objects';
const origin='https://api.cloudflare.com/client/v4';
const maxObject=32768,maxList=65536,limit=JOURNAL_PHASE_COUNT+1;
const noAuthority=Object.freeze({releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,deployable:false,providerMutationAuthorized:false,providerEvidenceVerified:false,hostedDurabilityVerified:false,runtimeAdmitted:false,writerClosureVerified:false,producerAuthenticated:false,bindingIdentityVerified:false});
const hold=reason=>({status:'HOLD',reason,...noAuthority});
const need=(ok,reason)=>{if(!ok)throw Error(reason);};
const etag=/^(?:[a-f0-9]{32}|[a-f0-9]{64})(?:-[1-9][0-9]{0,5})?$/;
const sizeOk=x=>Number.isSafeInteger(x)&&x>0&&x<=maxObject;
async function boundedText(response,maximum){
 need(response?.status===200&&response.ok===true&&response.body&&typeof response.body.getReader==='function','JOURNAL_REST_RESPONSE_INVALID');
 const reader=response.body.getReader(),chunks=[];let bytes=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;
   need(value instanceof Uint8Array,'JOURNAL_REST_BODY_INVALID');
   bytes+=value.byteLength;need(bytes<=maximum,'JOURNAL_REST_BODY_TOO_LARGE');chunks.push(value);
  }
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 need(bytes>0,'JOURNAL_REST_BODY_EMPTY');
 return {text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(Buffer.concat(chunks,bytes)),bytes};
}
function makeReaderBinding(c,token,fetchImpl){
 const prefix='pap1017-q1-journal/v1/'+c.windowId+'/';
 const keys=new Set(Array.from({length:JOURNAL_PHASE_COUNT},(_,i)=>prefix+String(i+1).padStart(2,'0')+'.json'));
 const listPath=base+'?'+new URLSearchParams({prefix,per_page:String(limit)}).toString();
 async function getPath(path,accept){
  need(path===listPath||(path.startsWith(base+'/')&&keys.has(path.slice(base.length+1))),'JOURNAL_REST_PATH_FORBIDDEN');
  return fetchImpl(origin+path,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:accept},redirect:'error',signal:AbortSignal.timeout(15000)});
 }
 return Object.freeze({
  async list(arg){
   need(arg&&Object.keys(arg).length===2&&arg.prefix===prefix&&arg.limit===limit,'JOURNAL_REST_LIST_SCOPE');
   const r=JSON.parse((await boundedText(await getPath(listPath,'application/json'),maxList)).text);
   need(r?.success===true&&Array.isArray(r.errors)&&r.errors.length===0&&Array.isArray(r.result)&&r.result.length<=JOURNAL_PHASE_COUNT,'JOURNAL_REST_LIST_INCOMPLETE');
   // The actual empty R2 list envelope omits optional result_info. Accept
   // only an entirely absent property with zero objects; never infer complete
   // pagination for nonempty lists or accept explicit malformed metadata.
   const emptyEnvelope=r.result.length===0&&!Object.hasOwn(r,'result_info');
   const info=r.result_info;
   const complete=info?.is_truncated===false&&(info.cursor===undefined||info.cursor===null||info.cursor==='')&&(info.delimited===undefined||Array.isArray(info.delimited)&&info.delimited.length===0);
   need(emptyEnvelope||complete,'JOURNAL_REST_LIST_INCOMPLETE');
   const objects=r.result.map(x=>{
    need(x&&keys.has(x.key)&&typeof x.etag==='string'&&etag.test(x.etag)&&sizeOk(x.size),'JOURNAL_REST_LIST_METADATA_INVALID');
    return {key:x.key,etag:x.etag,size:x.size};
   });
   return {truncated:false,objects};
  },
  async get(key){
   need(typeof key==='string'&&keys.has(key),'JOURNAL_REST_OBJECT_SCOPE');
   const r=await getPath(base+'/'+key,'application/octet-stream');
   need(r?.status===200&&r.ok===true&&typeof r.headers?.get==='function','JOURNAL_REST_OBJECT_READ_FAILED');
   const rawTag=r.headers.get('etag'),len=r.headers.get('content-length');
   need(typeof rawTag==='string'&&rawTag.startsWith('"')&&rawTag.endsWith('"')&&etag.test(rawTag.slice(1,-1))&&typeof len==='string'&&/^[1-9][0-9]{0,4}$/.test(len)&&sizeOk(Number(len)),'JOURNAL_REST_OBJECT_METADATA_INVALID');
   const body=await boundedText(r,maxObject);
   need(body.bytes===Number(len),'JOURNAL_REST_OBJECT_SIZE_DRIFT');
   return Object.freeze({key,etag:rawTag.slice(1,-1),size:body.bytes,async text(){return body.text;}});
  }
 });
}
/** A GET-only capability for one independently authenticated context. No append. */
export function openRestGreenfieldJournalReader({context,token,fetchImpl=fetch,clock=Date.now}={}){
 validateContext(context);
 need(typeof clock==='function','JOURNAL_REST_CLOCK_INVALID');
 const c=Object.freeze({...context});
 // The existing factory validates the token and confines metadata GETs.
 const request=makeJournalPerimeterGetTransport(token,fetchImpl);
 const reader=openHostedGreenfieldJournalReader(makeReaderBinding(c,token,fetchImpl),c);
 const observe=()=>collectGreenfieldJournalBucketObservation({request,accountId,expectedSourceSha:c.sourceSha,clock});
 async function read(){
  try{
   const start=clock();need(Number.isFinite(start),'JOURNAL_REST_CLOCK_INVALID');
   const before=await observe();
   if(before.status!=='REVIEW_JOURNAL_BUCKET_PERIMETER_ONLY')return hold('JOURNAL_REST_PERIMETER_HOLD');
   const readback=await reader.read();
   if(readback.status!=='HOSTED_JOURNAL_READBACK_REVIEW_ONLY')return hold('JOURNAL_REST_CHAIN_HOLD');
   const after=await observe(),end=clock();
   if(after.status!=='REVIEW_JOURNAL_BUCKET_PERIMETER_ONLY'||before.policyDigest!==after.policyDigest||before.bucketId!==after.bucketId||before.createdAt!==after.createdAt||!Number.isFinite(end)||end<start||end-start>120000)return hold('JOURNAL_REST_PERIMETER_OR_TIME_DRIFT');
   return {...readback,status:'REVIEW_REST_JOURNAL_READBACK_ONLY',policyDigest:after.policyDigest,...noAuthority};
  }catch{return hold('JOURNAL_REST_READ_FAILED');}
 }
 return Object.freeze({read});
}
