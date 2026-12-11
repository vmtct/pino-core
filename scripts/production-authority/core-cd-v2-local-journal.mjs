// PAP-2697 WP-05: real atomic CAS and durable restart behavior on an owned
// disposable local SQLite database. This is NOT a hosted distributed lock.
// No live database path is accepted and no provider calls are possible.
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {check,canonicalJson,hashCanonical,same,noAuthority} from './core-cd-v2-canonical.mjs';
import {initialWriterState,reviewWriterStateTransition} from './core-cd-v2-writer-state.mjs';
const MAX_EVENTS=8192;
const flags={...noAuthority,globalLockAcquired:false,effectAuthorized:false,hostedPersistence:false};
export function createDisposableWriterJournal(){
 const dir=mkdtempSync(join(tmpdir(),'pino-cd-v2-synthetic-')),path=join(dir,'control.sqlite');
 let closed=false,connections=0;
 const initialize=new DatabaseSync(path);
 try{
  initialize.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; CREATE TABLE head(slot INTEGER PRIMARY KEY CHECK(slot=1),revision INTEGER NOT NULL,body TEXT NOT NULL,digest TEXT NOT NULL); CREATE TABLE events(revision INTEGER PRIMARY KEY,event TEXT NOT NULL,prior_digest TEXT NOT NULL,next_digest TEXT NOT NULL);');
  const s=initialWriterState();initialize.prepare('INSERT INTO head VALUES (1,?,?,?)').run(s.revision,canonicalJson(s),hashCanonical(s));
 }finally{initialize.close();}
 function open(){
  check(!closed,'JOURNAL_CLEANED');
  const db=new DatabaseSync(path);connections++;
  db.exec('PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000;');
  let ended=false;
  function replay(){
   check(!ended,'JOURNAL_CONNECTION_CLOSED');
   const h=db.prepare('SELECT revision,body,digest FROM head WHERE slot=1').get();
   const count=db.prepare('SELECT count(*) AS n FROM events').get().n;
   check(h&&h.revision===count&&count<=MAX_EVENTS,'JOURNAL_COUNT_DRIFT');
   let s=initialWriterState();
   for(const row of db.prepare('SELECT revision,event,prior_digest,next_digest FROM events ORDER BY revision').all()){
    check(row.revision===s.revision+1&&row.prior_digest===hashCanonical(s),'JOURNAL_CHAIN_DRIFT');
    const ev=JSON.parse(row.event);check(canonicalJson(ev)===row.event,'JOURNAL_EVENT_ENCODING');
    const r=reviewWriterStateTransition(s,ev);
    check(r.status==='WRITER_STATE_TRANSITION_MODEL_ONLY'&&hashCanonical(r.next)===row.next_digest,'JOURNAL_EVENT_REPLAY_DRIFT');s=r.next;
   }
   check(h.body===canonicalJson(s)&&h.digest===hashCanonical(s)&&h.revision===s.revision,'JOURNAL_HEAD_DRIFT');
   return s;
  }
  function read(){
   db.exec('BEGIN');
   try{const s=replay();db.exec('COMMIT');return {status:'LOCAL_DURABLE_STATE_VERIFIED',state:s,stateSha256:hashCanonical(s),...flags};}
   catch(e){db.exec('ROLLBACK');return {status:'HOLD',reason:e.message,...flags};}
  }
  function apply(event){
   let active=false;
   try{
    check(!ended,'JOURNAL_CONNECTION_CLOSED');
    db.exec('BEGIN IMMEDIATE');active=true;
    const prior=replay();
    check(prior.revision<MAX_EVENTS,'JOURNAL_EVENT_LIMIT');
    const r=reviewWriterStateTransition(prior,event);
    if(r.status!=='WRITER_STATE_TRANSITION_MODEL_ONLY')throw Error(r.reason);
    const next=r.next,oldDigest=hashCanonical(prior),newDigest=hashCanonical(next);
    const u=db.prepare('UPDATE head SET revision=?,body=?,digest=? WHERE slot=1 AND revision=? AND digest=?').run(next.revision,canonicalJson(next),newDigest,prior.revision,oldDigest);
    check(u.changes===1,'JOURNAL_CAS_LOST');
    db.prepare('INSERT INTO events VALUES (?,?,?,?)').run(next.revision,canonicalJson(event),oldDigest,newDigest);
    check(same(replay(),next),'JOURNAL_TRANSACTION_READBACK_DRIFT');
    db.exec('COMMIT');active=false;
    // A response lost after this commit must be resolved via independent read;
    // a caller must not repeat an effect just because this return is absent.
    return {status:'LOCAL_ATOMIC_CAS_COMMITTED',state:next,stateSha256:newDigest,...flags};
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
