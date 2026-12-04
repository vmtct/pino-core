// PAP-1017 local persistence rehearsal. Exact-context, append-only journal
// using atomic no-overwrite publication on one filesystem. NOT a hosted
// durable backend, trusted proof producer, or provider mutation authority.
import {closeSync,fsyncSync,linkSync,lstatSync,mkdirSync,openSync,readFileSync,readdirSync,realpathSync,unlinkSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join,resolve} from 'node:path';
import {q1JournalReceiptDigest} from './fresh-d1-operator-journal.mjs';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/,sha=/^[a-f0-9]{40}$/,hash=/^[a-f0-9]{64}$/;
const phases=['PREPARED','FROZEN','ARMED','PROMOTION_ATTEMPTED','PROMOTED_FROZEN','REOPEN_AUTHORIZED','REOPEN_ATTEMPTED','REOPENED','POST_REOPEN_VERIFIED'];
const contextKeys=['mode','mediaBindingPolicy','sourceSha','manifestHash','windowId','oldDb','candidateDb','oldVersion','oldDeployment','candidateVersion','authorizationHash','runId','runAttempt','windowStart','windowEnd'];
const extra=[
 [],['fenceEvidenceHash','zeroWrites'],['fenceEvidenceHash'],[],
 ['candidateDeployment','previousDeployment','frozenReadbackHash','zeroWrites'],
 ['candidateDeployment','reopenAuthorizationHash','frozenReadbackHash','acknowledgedForwardOnly'],
 ['candidateDeployment','reopenAuthorizationHash'],
 ['candidateDeployment','reopenAuthorizationHash','reopenReadbackHash'],
 ['candidateDeployment','reopenReadbackHash','smokeEvidenceHash','authenticatedSmoke','negativeAcl','integrity']
];
const noAuthority={releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,providerEvidenceVerified:false,hostedDurabilityVerified:false};
const need=(x,r)=>{if(!x)throw Error(r);};
const time=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString()===x?Date.parse(x):NaN;
const canonical=x=>JSON.stringify(Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])));
const hold=e=>({status:'HOLD',reason:/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'LOCAL_JOURNAL_IO_OR_CAS_FAILED',...noAuthority});
function validateContext(c){
 need(c?.mode==='FULL_GREENFIELD'&&c.mediaBindingPolicy==='RETAIN_PUBLIC_MEDIA'&&c.oldDb==='2f26900d-ffa0-40aa-9d4e-01b72eb4bd71'&&c.candidateDb==='b7c0f18c-afc2-4f2c-beed-949838d9bbfd','JOURNAL_TARGET_DRIFT');
 need(Object.keys(c).length===contextKeys.length&&contextKeys.every(k=>Object.hasOwn(c,k))&&sha.test(c.sourceSha)&&hash.test(c.manifestHash)&&hash.test(c.authorizationHash)&&Number.isSafeInteger(c.runId)&&c.runId>0&&c.runAttempt===1&&time(c.windowStart)<time(c.windowEnd),'JOURNAL_CONTEXT_INVALID');
 const ids=[c.windowId,c.oldVersion,c.oldDeployment,c.candidateVersion,c.oldDb,c.candidateDb];
 need(ids.every(v=>uuid.test(v))&&new Set(ids).size===ids.length,'JOURNAL_IDENTITY_ALIAS');
}
function validateChain(c,entries){
 need(entries.length<=phases.length,'JOURNAL_OVERFLOW');
 let previous=null;
 for(const [i,e] of entries.entries()){
  const keys=[...contextKeys,'phase','sequence','at','previousReceiptHash','receiptHash',...extra[i]];
  need(e&&Object.keys(e).length===keys.length&&keys.every(k=>Object.hasOwn(e,k))&&contextKeys.every(k=>e[k]===c[k])&&e.sequence===i+1&&e.phase===phases[i]&&e.previousReceiptHash===(previous?.receiptHash??null)&&q1JournalReceiptDigest(e)===e.receiptHash&&hash.test(e.receiptHash)&&Number.isFinite(time(e.at))&&(!previous||time(previous.at)<=time(e.at)),'JOURNAL_CHAIN_DRIFT');
  if(i===0)need(time(e.at)<time(c.windowEnd),'JOURNAL_PREPARE_TIME_DRIFT');
  if(i>=1&&i<=7)need(time(c.windowStart)<=time(e.at)&&time(e.at)<time(c.windowEnd),'JOURNAL_WINDOW_DRIFT');
  if(i===1)need(hash.test(e.fenceEvidenceHash)&&e.zeroWrites===true,'JOURNAL_FREEZE_PROOF_MISSING');
  if(i===2)need(e.fenceEvidenceHash===entries[1].fenceEvidenceHash,'JOURNAL_ARM_DRIFT');
  if(i===4)need(uuid.test(e.candidateDeployment)&&![c.windowId,c.oldVersion,c.oldDeployment,c.candidateVersion,c.oldDb,c.candidateDb].includes(e.candidateDeployment)&&e.previousDeployment===c.oldDeployment&&hash.test(e.frozenReadbackHash)&&e.zeroWrites===true,'JOURNAL_PROMOTION_PROOF_MISSING');
  if(i>=5)need(e.candidateDeployment===entries[4].candidateDeployment,'JOURNAL_CANDIDATE_DEPLOYMENT_DRIFT');
  if(i===5)need(hash.test(e.reopenAuthorizationHash)&&e.reopenAuthorizationHash!==c.authorizationHash&&e.frozenReadbackHash===entries[4].frozenReadbackHash&&e.acknowledgedForwardOnly===true,'JOURNAL_REOPEN_AUTHORITY_DRIFT');
  if(i===6||i===7)need(e.reopenAuthorizationHash===entries[5].reopenAuthorizationHash,'JOURNAL_REOPEN_ATTEMPT_DRIFT');
  if(i===7)need(hash.test(e.reopenReadbackHash),'JOURNAL_REOPEN_READBACK_MISSING');
  if(i===8)need(e.reopenReadbackHash===entries[7].reopenReadbackHash&&hash.test(e.smokeEvidenceHash)&&e.authenticatedSmoke==='PASS'&&e.negativeAcl==='PASS'&&e.integrity==='PASS','JOURNAL_TERMINAL_PROOF_MISSING');
  previous=e;
 }
 return previous?.receiptHash??null;
}
export function sealLocalGreenfieldJournalReceipt(context,entries,phase,at,fields={}){
 validateContext(context);
 const previousReceiptHash=validateChain(context,entries),sequence=entries.length+1;
 need(phases[sequence-1]===phase&&fields&&Object.keys(fields).length===extra[sequence-1].length&&extra[sequence-1].every(k=>Object.hasOwn(fields,k)),'JOURNAL_NEXT_PHASE_DRIFT');
 const receipt={...context,phase,sequence,at,previousReceiptHash,...fields};
 receipt.receiptHash=q1JournalReceiptDigest(receipt);
 validateChain(context,[...entries,receipt]);return receipt;
}
export function openLocalGreenfieldJournal(root,context){
 validateContext(context);
 const c=Object.freeze({...context}),base=resolve(root);
 need(lstatSync(base).isDirectory()&&realpathSync(base)===base,'JOURNAL_ROOT_NOT_CANONICAL');
 const dir=join(base,c.windowId);
 try{mkdirSync(dir);}catch(e){if(e?.code!=='EEXIST')throw e;}
 need(lstatSync(dir).isDirectory()&&realpathSync(dir)===dir,'JOURNAL_DIRECTORY_DRIFT');
 const file=n=>String(n).padStart(2,'0')+'.json';
 function read(){
  try{
   const names=readdirSync(dir).sort(),entries=[];
   for(const name of names){
    const p=join(dir,name),stat=lstatSync(p);
    need(stat.isFile()&&stat.size<=32768,'JOURNAL_FILE_INVALID');
    // Incomplete unpublished data is not a receipt. Never promote it on replay.
    if(/^\.pending-[a-f0-9-]{36}\.json$/.test(name))continue;
    need(name===file(entries.length+1)&&entries.length<phases.length,'JOURNAL_FILE_SEQUENCE_DRIFT');
    const bytes=readFileSync(p,'utf8'),entry=JSON.parse(bytes);
    need(bytes===canonical(entry),'JOURNAL_NONCANONICAL_BYTES');entries.push(entry);
   }
   const head=validateChain(c,entries),phase=entries.at(-1)?.phase??null;
   return {status:'LOCAL_JOURNAL_READBACK_ONLY',entries,head,phase,attemptOutcomeUnknown:['PROMOTION_ATTEMPTED','REOPEN_ATTEMPTED'].includes(phase),...noAuthority};
  }catch(e){return hold(e);}
 }
 function appendIfHead(expectedHead,receipt){
  let pending=null,fd=null;
  try{
   const before=read();
   need(before.status==='LOCAL_JOURNAL_READBACK_ONLY'&&before.head===expectedHead,'JOURNAL_COMPARE_HEAD_FAILED');
   validateChain(c,[...before.entries,receipt]);
   pending=join(dir,'.pending-'+randomUUID()+'.json');
   fd=openSync(pending,'wx',0o600);
   writeFileSync(fd,canonical(receipt),'utf8');fsyncSync(fd);closeSync(fd);fd=null;
   // Atomic no-overwrite at exact next sequence: a racing writer cannot
   // replace the winner. Unknown publication result requires readback.
   linkSync(pending,join(dir,file(receipt.sequence)));
   const after=read();
   need(after.status==='LOCAL_JOURNAL_READBACK_ONLY'&&after.head===receipt.receiptHash,'JOURNAL_POST_APPEND_READBACK_DRIFT');
   return {...after,status:'LOCAL_JOURNAL_APPENDED_ONLY'};
  }catch(e){return hold(e);}finally{
   if(fd!==null){try{closeSync(fd);}catch{/* no operation authority */}}
   if(pending!==null){try{unlinkSync(pending);}catch{/* orphan pending is never a receipt */}}
  }
 }
 return {read,appendIfHead};
}
