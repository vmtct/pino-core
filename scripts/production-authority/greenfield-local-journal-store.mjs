// PAP-1017 local persistence rehearsal. Exact-context, append-only journal
// using atomic no-overwrite publication on one filesystem. NOT a hosted
// durable backend, trusted proof producer, or provider mutation authority.
import {closeSync,fsyncSync,linkSync,lstatSync,mkdirSync,openSync,readFileSync,readdirSync,realpathSync,unlinkSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join,resolve} from 'node:path';
import {canonical,validateContext,validateChain,JOURNAL_PHASE_COUNT} from './greenfield-journal-chain.mjs';
export {sealGreenfieldJournalReceipt as sealLocalGreenfieldJournalReceipt} from './greenfield-journal-chain.mjs';
const noAuthority={releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,providerEvidenceVerified:false,hostedDurabilityVerified:false};
const need=(x,r)=>{if(!x)throw Error(r);};
const hold=e=>({status:'HOLD',reason:/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'LOCAL_JOURNAL_IO_OR_CAS_FAILED',...noAuthority});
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
    need(name===file(entries.length+1)&&entries.length<JOURNAL_PHASE_COUNT,'JOURNAL_FILE_SEQUENCE_DRIFT');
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
