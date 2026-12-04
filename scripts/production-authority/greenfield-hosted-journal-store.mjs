// PAP-1017: bounded conditional-create R2 journal adapter, review only.
// A protected runtime must independently verify the dedicated private bucket,
// operator, context and proofs. This module grants no deployment authority.
import {canonical,validateContext,validateChain,JOURNAL_PHASE_COUNT} from './greenfield-journal-chain.mjs';
const noAuthority=Object.freeze({releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,providerEvidenceVerified:false,hostedDurabilityVerified:false});
const need=(ok,reason)=>{if(!ok)throw Error(reason);};
const hold=reason=>({status:'HOLD',reason,...noAuthority});
const safe=e=>/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'HOSTED_JOURNAL_READ_OR_CAS_FAILED';
const bytes=s=>new TextEncoder().encode(s).byteLength;
const maxBytes=32768,maxEntries=JOURNAL_PHASE_COUNT;
export function openHostedGreenfieldJournalReader(bucket,context){
 validateContext(context);
 need(bucket&&typeof bucket.get==='function'&&typeof bucket.list==='function','JOURNAL_BINDING_INVALID');
 const c=Object.freeze({...context}),prefix='pap1017-q1-journal/v1/'+c.windowId+'/';
 const key=n=>prefix+String(n).padStart(2,'0')+'.json';
 async function inventory(){
  const page=await bucket.list({prefix,limit:maxEntries+1});
  need(page?.truncated===false&&Array.isArray(page.objects)&&page.objects.length<=maxEntries&&!(page.delimitedPrefixes?.length),'JOURNAL_INVENTORY_INCOMPLETE');
  const rows=page.objects.map(o=>({key:o?.key,etag:o?.etag,size:o?.size})).sort((a,b)=>String(a.key).localeCompare(String(b.key)));
  for(const [i,o] of rows.entries())need(o.key===key(i+1)&&typeof o.etag==='string'&&o.etag.length>0&&Number.isSafeInteger(o.size)&&o.size>0&&o.size<=maxBytes,'JOURNAL_OBJECT_SEQUENCE_OR_METADATA_DRIFT');
  return rows;
 }
 async function read(){
  try{
   const before=await inventory(),entries=[];
   for(const o of before){
    const object=await bucket.get(o.key);
    need(object?.key===o.key&&object.etag===o.etag&&object.size===o.size&&typeof object.text==='function','JOURNAL_OBJECT_READBACK_DRIFT');
    const raw=await object.text();
    need(typeof raw==='string'&&bytes(raw)===o.size,'JOURNAL_OBJECT_BYTES_DRIFT');
    const entry=JSON.parse(raw);
    need(entry&&raw===canonical(entry),'JOURNAL_NONCANONICAL_BYTES');entries.push(entry);
   }
   const after=await inventory();
   need(JSON.stringify(before)===JSON.stringify(after),'JOURNAL_INVENTORY_DRIFT');
   const head=validateChain(c,entries),phase=entries.at(-1)?.phase??null;
   return {status:'HOSTED_JOURNAL_READBACK_REVIEW_ONLY',entries,head,phase,attemptOutcomeUnknown:['PROMOTION_ATTEMPTED','REOPEN_ATTEMPTED'].includes(phase),...noAuthority};
  }catch(e){return hold(safe(e));}
 }
 return Object.freeze({read});
}
export function openHostedGreenfieldJournal(bucket,context){
 validateContext(context);
 need(bucket&&typeof bucket.put==='function','JOURNAL_BINDING_INVALID');
 const c=Object.freeze({...context}),{read}=openHostedGreenfieldJournalReader(bucket,c);
 const key=n=>'pap1017-q1-journal/v1/'+c.windowId+'/'+String(n).padStart(2,'0')+'.json';
 async function appendIfHead(expectedHead,receipt){
  let attempted=false;
  try{
   const before=await read();
   need(before.status==='HOSTED_JOURNAL_READBACK_REVIEW_ONLY'&&before.head===expectedHead,'JOURNAL_COMPARE_HEAD_FAILED');
   validateChain(c,[...before.entries,receipt]);
   const raw=canonical(receipt),name=key(receipt.sequence);
   need(bytes(raw)>0&&bytes(raw)<=maxBytes,'JOURNAL_OBJECT_SIZE_INVALID');
   // A racing writer cannot replace the winner at the same immutable slot.
   attempted=true;
   const written=await bucket.put(name,raw,{onlyIf:new Headers({'If-None-Match':'*'}),httpMetadata:{contentType:'application/json'}});
   if(written===null)return hold('JOURNAL_CONDITIONAL_CREATE_CONFLICT');
   need(written?.key===name&&written.size===bytes(raw),'JOURNAL_APPEND_RESPONSE_DRIFT');
   const after=await read();
   need(after.status==='HOSTED_JOURNAL_READBACK_REVIEW_ONLY'&&after.head===receipt.receiptHash,'JOURNAL_POST_APPEND_READBACK_DRIFT');
   return {...after,status:'HOSTED_JOURNAL_APPENDED_REVIEW_ONLY'};
  }catch(e){
   // Unknown publication outcome requires independent readback, never retry.
   return hold(attempted?'JOURNAL_APPEND_OUTCOME_UNKNOWN':safe(e));
  }
 }
 return Object.freeze({read,appendIfHead});
}
