// PAP-2697: atomic CAS and durable restart behavior on owned synthetic SQLite.
// Not a hosted distributed lock, operational receipt store or live DB adapter.
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {check,canonicalJson,hashCanonical,same,noAuthority} from './core-cd-v2-canonical.mjs';
import {initialWriterState,reviewWriterStateTransition} from './core-cd-v2-writer-state.mjs';
const MAX_EVENTS=8192,MAX_DETAIL_BYTES=1024*1024;
const flags={...noAuthority,globalLockAcquired:false,effectAuthorized:false,hostedPersistence:false};
export function createDisposableWriterJournal({verifyEventEvidence=null}={}){
 check(verifyEventEvidence===null||typeof verifyEventEvidence==='function','JOURNAL_EVIDENCE_VERIFIER');
 const dir=mkdtempSync(join(tmpdir(),'pino-cd-v2-synthetic-')),path=join(dir,'control.sqlite');
 let closed=false,connections=0;
 const initialize=new DatabaseSync(path);
 try{
  initialize.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; CREATE TABLE head(slot INTEGER PRIMARY KEY CHECK(slot=1),revision INTEGER NOT NULL,body TEXT NOT NULL,digest TEXT NOT NULL,chain TEXT NOT NULL); CREATE TABLE events(revision INTEGER PRIMARY KEY,event TEXT NOT NULL,evidence TEXT NOT NULL,prior_digest TEXT NOT NULL,next_digest TEXT NOT NULL,chain TEXT NOT NULL); CREATE TABLE operations(operation_id TEXT PRIMARY KEY, acquired_revision INTEGER NOT NULL UNIQUE); CREATE TABLE submission_claims(operation_id TEXT PRIMARY KEY REFERENCES operations(operation_id), claim_id TEXT NOT NULL UNIQUE, claim_revision INTEGER NOT NULL UNIQUE, native_request_digest TEXT NOT NULL);');
  const s=initialWriterState();initialize.prepare('INSERT INTO head VALUES (1,?,?,?,?)').run(s.revision,canonicalJson(s),hashCanonical(s),hashCanonical({genesis:s}));
 }finally{initialize.close();}
 function validateEvidence(state,event,details,history){
  const b=canonicalJson(details);check(Buffer.byteLength(b)<=MAX_DETAIL_BYTES,'JOURNAL_EVIDENCE_SIZE');
  if(verifyEventEvidence)check(verifyEventEvidence(state,event,details,history)===true,'JOURNAL_EVIDENCE_NOT_VERIFIED');
  else check(details===null,'JOURNAL_UNEXPECTED_EVIDENCE');
  return b;
 }
 const chainEntry=(previous,event,details,prior,next)=>hashCanonical({previous,event,details,prior,next});
 function open(){
  check(!closed,'JOURNAL_CLEANED');
  const db=new DatabaseSync(path);connections++;
  db.exec('PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000;');
  let ended=false;
  function replay(){
   check(!ended,'JOURNAL_CONNECTION_CLOSED');
   const h=db.prepare('SELECT revision,body,digest,chain FROM head WHERE slot=1').get();
   const count=db.prepare('SELECT count(*) AS n FROM events').get().n;
   check(h&&h.revision===count&&count<=MAX_EVENTS,'JOURNAL_COUNT_DRIFT');
   let s=initialWriterState(),chain=hashCanonical({genesis:s});const history=[],operations=[],claims=[];
   for(const row of db.prepare('SELECT revision,event,evidence,prior_digest,next_digest,chain FROM events ORDER BY revision').all()){
    check(row.revision===s.revision+1&&row.prior_digest===hashCanonical(s),'JOURNAL_CHAIN_DRIFT');
    const ev=JSON.parse(row.event),details=JSON.parse(row.evidence);
    check(canonicalJson(ev)===row.event&&validateEvidence(s,ev,details,history)===row.evidence,'JOURNAL_EVENT_ENCODING');
    const r=reviewWriterStateTransition(s,ev);
    check(r.status==='WRITER_STATE_TRANSITION_MODEL_ONLY'&&hashCanonical(r.next)===row.next_digest,'JOURNAL_EVENT_REPLAY_DRIFT');
    chain=chainEntry(chain,ev,details,row.prior_digest,row.next_digest);
    check(row.chain===chain,'JOURNAL_EVIDENCE_CHAIN_DRIFT');
    if(ev.kind==='ACQUIRE')operations.push({operation_id:ev.owner.operationId,acquired_revision:row.revision});
    if(ev.kind==='CLAIM_EXACT_UPLOAD')claims.push({operation_id:ev.operationId,claim_id:ev.claimId,claim_revision:row.revision,native_request_digest:ev.nativeRequestSha256});
    history.push({event:ev,details});s=r.next;
   }
   const observedOps=db.prepare('SELECT operation_id,acquired_revision FROM operations ORDER BY acquired_revision').all().map(x=>({...x}));
   const observedClaims=db.prepare('SELECT operation_id,claim_id,claim_revision,native_request_digest FROM submission_claims ORDER BY claim_revision').all().map(x=>({...x}));
   check(same(observedOps,operations)&&same(observedClaims,claims),'JOURNAL_OPERATION_OR_CLAIM_INDEX_DRIFT');
   check(h.body===canonicalJson(s)&&h.digest===hashCanonical(s)&&h.revision===s.revision&&h.chain===chain,'JOURNAL_HEAD_DRIFT');
   return {state:s,history,chain};
  }
  function read(){
   let active=false;
   try{check(!ended,'JOURNAL_CONNECTION_CLOSED');db.exec('BEGIN');active=true;const r=replay();db.exec('COMMIT');active=false;return {status:'LOCAL_DURABLE_STATE_VERIFIED',state:r.state,stateSha256:hashCanonical(r.state),history:r.history,chainSha256:r.chain,...flags};}
   catch(e){if(active)try{db.exec('ROLLBACK');}catch{}return {status:'HOLD',reason:e.message,...flags};}
  }
  function apply(event,details=null){
   let active=false;
   try{
    check(!ended,'JOURNAL_CONNECTION_CLOSED');
    db.exec('BEGIN IMMEDIATE');active=true;
    const previous=replay(),prior=previous.state;
    check(prior.revision<MAX_EVENTS,'JOURNAL_EVENT_LIMIT');
    const evidence=validateEvidence(prior,event,details,previous.history);
    const r=reviewWriterStateTransition(prior,event);
    if(r.status!=='WRITER_STATE_TRANSITION_MODEL_ONLY')throw Error(r.reason);
    const next=r.next,oldDigest=hashCanonical(prior),newDigest=hashCanonical(next),chain=chainEntry(previous.chain,event,details,oldDigest,newDigest);
    const u=db.prepare('UPDATE head SET revision=?,body=?,digest=?,chain=? WHERE slot=1 AND revision=? AND digest=? AND chain=?').run(next.revision,canonicalJson(next),newDigest,chain,prior.revision,oldDigest,previous.chain);
    check(u.changes===1,'JOURNAL_CAS_LOST');
    if(event.kind==='ACQUIRE')db.prepare('INSERT INTO operations VALUES (?,?)').run(event.owner.operationId,next.revision);
    if(event.kind==='CLAIM_EXACT_UPLOAD')db.prepare('INSERT INTO submission_claims VALUES (?,?,?,?)').run(event.operationId,event.claimId,next.revision,event.nativeRequestSha256);
    db.prepare('INSERT INTO events VALUES (?,?,?,?,?,?)').run(next.revision,canonicalJson(event),evidence,oldDigest,newDigest,chain);
    const observed=replay();check(same(observed.state,next)&&observed.chain===chain&&same(observed.history.at(-1),{event,details}),'JOURNAL_TRANSACTION_READBACK_DRIFT');
    db.exec('COMMIT');active=false;
    return {status:'LOCAL_ATOMIC_CAS_COMMITTED',state:next,stateSha256:newDigest,chainSha256:chain,...flags};
   }catch(e){
    if(active)try{db.exec('ROLLBACK');}catch{}
    return {status:'HOLD',reason:e.message,...flags};
   }
  }
  function close(){if(!ended){db.close();ended=true;connections--;}}
  return Object.freeze({read,apply,close});
 }
 function cleanup(){check(connections===0,'JOURNAL_CONNECTIONS_OPEN');if(!closed){rmSync(dir,{recursive:true,force:false});closed=true;}}
 return Object.freeze({open,cleanup});
}
