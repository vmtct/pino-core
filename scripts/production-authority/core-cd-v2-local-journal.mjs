// PAP-2697: atomic CAS and durable restart behavior on owned synthetic SQLite.
// Not a hosted distributed lock, operational receipt store or live DB adapter.
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,realpathSync,lstatSync,existsSync} from 'node:fs';
import {createHmac,createCipheriv,createDecipheriv,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join,dirname,basename,isAbsolute} from 'node:path';
import {check,plain,digest,uuid,exactKeys,canonicalJson,hashCanonical,same,noAuthority} from './core-cd-v2-canonical.mjs';
import {initialWriterState,reviewWriterStateTransition} from './core-cd-v2-writer-state.mjs';
const MAX_EVENTS=8192,MAX_DETAIL_BYTES=1024*1024;
const flags={...noAuthority,globalLockAcquired:false,effectAuthorized:false,hostedPersistence:false};
const RESTART_KIND='PINO_SYNTHETIC_RESTART_CUSTODY_V1',MAX_RAW=96*1024*1024,MAX_SNAPSHOTS=128;
const CREATION_KIND='PINO_SYNTHETIC_CREATION_CUSTODY_V2',AUDIT_KIND='PINO_SYNTHETIC_AUDIT_CUSTODY_V3';
const roles=['before','predecessor','candidate','modules','settings','subdomain','schedules','inventory','after','audit','responseReceipt'];
const mac=(key,value)=>createHmac('sha256',key).update(canonicalJson(value),'utf8').digest('hex');
const secureEqual=(a,b)=>digest(a)&&digest(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
function ownedFixtureDirectory(dir){
 check(typeof dir==='string'&&isAbsolute(dir)&&basename(dir).startsWith('pino-cd-v2-restart-'),'SYNTHETIC_RESTART_DIRECTORY');
 const root=realpathSync(dir),st=lstatSync(dir);
 check(root===dir&&st.isDirectory()&&!st.isSymbolicLink()&&dirname(root)===realpathSync(tmpdir())&&/^pino-cd-v2-restart-[a-zA-Z0-9]{6}$/.test(basename(root)),'SYNTHETIC_RESTART_DIRECTORY');
 return root;
}
function rawRows(records,audit=false){
 check(plain(records),'SYNTHETIC_RAW_RECORD_SET');
 const names=Object.keys(records),receipt=names.length===1&&names[0]==='responseReceipt';
 check(receipt?audit:(names.length>=6&&names.length<=(audit?10:9)&&!names.includes('responseReceipt')&&(!names.includes('audit')||audit)),'SYNTHETIC_RAW_RECORD_SET');
 let size=0;
 const rows=Object.keys(records).sort().map(role=>{
  const r=records[role];check(roles.includes(role),'SYNTHETIC_RAW_ROLE');
  exactKeys(r,['request','bytes','observedAt'],'SYNTHETIC_RAW_RECORD');
  exactKeys(r.request,['method','path','query'],'SYNTHETIC_RAW_REQUEST');
  check(r.request.method===(receipt?'POST':'GET')&&typeof r.request.path==='string'&&r.request.path.length<=1024&&plain(r.request.query)&&typeof r.observedAt==='string'&&r.observedAt.length<=64,'SYNTHETIC_RAW_PROVENANCE');
  check(Buffer.isBuffer(r.bytes)&&r.bytes.length>0&&r.bytes.length<=(role==='modules'?64*1024*1024:2*1024*1024),'SYNTHETIC_RAW_SIZE');
  size+=r.bytes.length;check(size<=MAX_RAW,'SYNTHETIC_RAW_LIMIT');
  return {role,request:r.request,observedAt:r.observedAt,base64:r.bytes.toString('base64')};
 });
 return {rows,size};
}
export function createDisposableWriterJournal({verifyEventEvidence=null}={}){
 return writerJournal({verifyEventEvidence});
}
// Explicitly synthetic local fixture only. The caller supplies the same
// synthetic key and immutable artifact pins on restart; no credential lookup,
// live data, hosted storage or general-purpose arbitrary-path opening.
export function createSyntheticRestartableWriterJournal({verifyEventEvidence=null,fixtureKey,descriptor=null,packSha256,configSha256,profile='metadata',brokerSha256=null,checkpointId=null}={}){
 check(Buffer.isBuffer(fixtureKey)&&fixtureKey.length===32&&digest(packSha256)&&digest(configSha256)&&['metadata','creation','audit'].includes(profile)&&(profile==='audit'?digest(brokerSha256)&&uuid(checkpointId):brokerSha256===null&&checkpointId===null),'SYNTHETIC_RESTART_INPUT');
 return writerJournal({verifyEventEvidence,restart:{fixtureKey,descriptor,packSha256,configSha256,kind:profile==='audit'?AUDIT_KIND:profile==='creation'?CREATION_KIND:RESTART_KIND,brokerSha256,checkpointId}});
}
function writerJournal({verifyEventEvidence,restart=null}){
 check(verifyEventEvidence===null||typeof verifyEventEvidence==='function','JOURNAL_EVIDENCE_VERIFIER');
 const persistent=restart!==null,creating=!persistent||restart.descriptor===null,audit=restart?.kind===AUDIT_KIND;
 let descriptor=null,context=null,chainKey=null,rawKey=null,dir;
 if(persistent){
  if(creating){
   dir=realpathSync(mkdtempSync(join(realpathSync(tmpdir()),'pino-cd-v2-restart-')));
   descriptor={kind:restart.kind,directory:dir,fixtureId:randomUUID(),packSha256:restart.packSha256,configSha256:restart.configSha256,...(audit?{brokerSha256:restart.brokerSha256,checkpointId:restart.checkpointId}:{})};
  }else{
   const d=restart.descriptor;exactKeys(d,['kind','directory','fixtureId','packSha256','configSha256',...(audit?['brokerSha256','checkpointId']:[])],'SYNTHETIC_RESTART_DESCRIPTOR');
   check(d.kind===restart.kind&&uuid(d.fixtureId)&&d.packSha256===restart.packSha256&&d.configSha256===restart.configSha256&&(!audit||d.brokerSha256===restart.brokerSha256&&d.checkpointId===restart.checkpointId),'SYNTHETIC_RESTART_ARTIFACT_DRIFT');
   dir=ownedFixtureDirectory(d.directory);descriptor={...d};
  }
  ownedFixtureDirectory(dir);
  context={kind:descriptor.kind,fixtureId:descriptor.fixtureId,packSha256:descriptor.packSha256,configSha256:descriptor.configSha256,...(audit?{brokerSha256:descriptor.brokerSha256,checkpointId:descriptor.checkpointId}:{})};
  chainKey=Buffer.from(mac(restart.fixtureKey,{context,purpose:'journal-chain'}),'hex');
  rawKey=Buffer.from(mac(restart.fixtureKey,{context,purpose:'raw-evidence'}),'hex');
 }else dir=mkdtempSync(join(tmpdir(),'pino-cd-v2-synthetic-'));
 const path=join(dir,'control.sqlite');
 const chainDigest=value=>persistent?mac(chainKey,{context,value}):hashCanonical(value);
 let closed=false,connections=0,removed=false;
 function verifyIdentity(db){
  if(!persistent)return;
  const row=db.prepare('SELECT body,mac FROM fixture_identity WHERE slot=1').get();
  check(row&&row.body===canonicalJson(context)&&secureEqual(row.mac,chainDigest({identity:context})),'SYNTHETIC_RESTART_IDENTITY_OR_KEY_DRIFT');
 }
 function existingJournal(){
  if(persistent){
   ownedFixtureDirectory(dir);
   check(existsSync(path),'SYNTHETIC_RESTART_JOURNAL_MISSING');
   const st=lstatSync(path);check(st.isFile()&&!st.isSymbolicLink(),'SYNTHETIC_RESTART_JOURNAL_PATH');
  }
 }
 if(!creating){
  existingJournal();
  const db=new DatabaseSync(path,{readOnly:true});
  try{verifyIdentity(db);}finally{db.close();}
 }else{
 check(!existsSync(path),'SYNTHETIC_CREATE_ONLY_JOURNAL');
 const initialize=new DatabaseSync(path);
 try{
  initialize.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; CREATE TABLE head(slot INTEGER PRIMARY KEY CHECK(slot=1),revision INTEGER NOT NULL,body TEXT NOT NULL,digest TEXT NOT NULL,chain TEXT NOT NULL); CREATE TABLE events(revision INTEGER PRIMARY KEY,event TEXT NOT NULL,evidence TEXT NOT NULL,prior_digest TEXT NOT NULL,next_digest TEXT NOT NULL,chain TEXT NOT NULL); CREATE TABLE operations(operation_id TEXT PRIMARY KEY, acquired_revision INTEGER NOT NULL UNIQUE); CREATE TABLE submission_claims(operation_id TEXT PRIMARY KEY REFERENCES operations(operation_id), claim_id TEXT NOT NULL UNIQUE, claim_revision INTEGER NOT NULL UNIQUE, native_request_digest TEXT NOT NULL);');
  if(persistent){
   initialize.exec('CREATE TABLE fixture_identity(slot INTEGER PRIMARY KEY CHECK(slot=1),body TEXT NOT NULL,mac TEXT NOT NULL); CREATE TABLE raw_evidence(id TEXT PRIMARY KEY,nonce BLOB NOT NULL UNIQUE,tag BLOB NOT NULL,ciphertext BLOB NOT NULL,raw_size INTEGER NOT NULL CHECK(raw_size>0));');
   initialize.prepare('INSERT INTO fixture_identity VALUES (1,?,?)').run(canonicalJson(context),chainDigest({identity:context}));
  }
  const s=initialWriterState();initialize.prepare('INSERT INTO head VALUES (1,?,?,?,?)').run(s.revision,canonicalJson(s),hashCanonical(s),chainDigest({genesis:s}));
 }finally{initialize.close();}
 }
 function validateEvidence(state,event,details,history){
  const b=canonicalJson(details);check(Buffer.byteLength(b)<=MAX_DETAIL_BYTES,'JOURNAL_EVIDENCE_SIZE');
  if(verifyEventEvidence)check(verifyEventEvidence(state,event,details,history)===true,'JOURNAL_EVIDENCE_NOT_VERIFIED');
  else check(details===null,'JOURNAL_UNEXPECTED_EVIDENCE');
  return b;
 }
 const chainEntry=(previous,event,details,prior,next)=>chainDigest({previous,event,details,prior,next});
 function open(){
  check(!closed,'JOURNAL_CLEANED');existingJournal();
  const db=new DatabaseSync(path);connections++;
  try{db.exec('PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000;');verifyIdentity(db);}
  catch(e){db.close();connections--;throw e;}
  let ended=false;
  function replay(){
   check(!ended,'JOURNAL_CONNECTION_CLOSED');
   const h=db.prepare('SELECT revision,body,digest,chain FROM head WHERE slot=1').get();
   const count=db.prepare('SELECT count(*) AS n FROM events').get().n;
   check(h&&h.revision===count&&count<=MAX_EVENTS,'JOURNAL_COUNT_DRIFT');
   verifyIdentity(db);
   let s=initialWriterState(),chain=chainDigest({genesis:s});const history=[],operations=[],claims=[];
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
 function aad(id,size){return Buffer.from(canonicalJson({context,id,rawSize:size}),'utf8');}
 function decodeRaw(row,id){
  check(row&&uuid(id)&&Number.isSafeInteger(row.raw_size)&&row.raw_size>0&&row.raw_size<=MAX_RAW&&row.nonce?.length===12&&row.tag?.length===16&&row.ciphertext?.length>0&&row.ciphertext.length<=Math.ceil(MAX_RAW/3)*4+65536,'SYNTHETIC_RAW_MISSING_OR_BOUNDS');
  const d=createDecipheriv('aes-256-gcm',rawKey,row.nonce);d.setAAD(aad(id,row.raw_size));d.setAuthTag(row.tag);
  const bytes=Buffer.concat([d.update(row.ciphertext),d.final()]);
  try{
   const text=bytes.toString('utf8');check(Buffer.from(text,'utf8').equals(bytes),'SYNTHETIC_RAW_ENCODING');
   const rows=JSON.parse(text);check(Array.isArray(rows)&&canonicalJson(rows)===text,'SYNTHETIC_RAW_CANONICAL');
   const records={};
   for(const r of rows){
    exactKeys(r,['role','request','observedAt','base64'],'SYNTHETIC_RAW_ROW');
    check(roles.includes(r.role)&&!Object.hasOwn(records,r.role)&&typeof r.base64==='string','SYNTHETIC_RAW_ROW_ROLE');
    const raw=Buffer.from(r.base64,'base64');check(raw.toString('base64')===r.base64,'SYNTHETIC_RAW_BASE64');
    records[r.role]={request:r.request,observedAt:r.observedAt,bytes:raw};
   }
   const checked=rawRows(records,audit);
   check(checked.size===row.raw_size&&same(checked.rows,rows),'SYNTHETIC_RAW_PAYLOAD_DRIFT');
   return records;
  }finally{bytes.fill(0);}
 }
 function readRaw(id){
  check(persistent&&!closed&&uuid(id),'SYNTHETIC_RAW_READ_ADMISSION');existingJournal();
  const db=new DatabaseSync(path,{readOnly:true});
  try{verifyIdentity(db);return decodeRaw(db.prepare('SELECT nonce,tag,ciphertext,raw_size FROM raw_evidence WHERE id=?').get(id),id);}
  catch{throw Error('SYNTHETIC_RAW_CUSTODY_MISSING_OR_DRIFT');}
  finally{db.close();}
 }
 function captureRaw(records){
  check(persistent&&!closed,'SYNTHETIC_RAW_CAPTURE_ADMISSION');existingJournal();
  const {rows,size}=rawRows(records,audit),id=randomUUID(),nonce=randomBytes(12);
  const payload=Buffer.from(canonicalJson(rows),'utf8');
  check(payload.length<=Math.ceil(MAX_RAW/3)*4+65536,'SYNTHETIC_RAW_ENVELOPE_LIMIT');
  const c=createCipheriv('aes-256-gcm',rawKey,nonce);c.setAAD(aad(id,size));
  let ciphertext,tag;
  try{ciphertext=Buffer.concat([c.update(payload),c.final()]);tag=c.getAuthTag();}finally{payload.fill(0);}
  const db=new DatabaseSync(path);let tx=false;
  try{
   db.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000; BEGIN IMMEDIATE');tx=true;verifyIdentity(db);
   const totals=db.prepare('SELECT count(*) AS n,coalesce(sum(raw_size),0) AS bytes FROM raw_evidence').get();
   check(totals.n<MAX_SNAPSHOTS&&totals.bytes+size<=MAX_RAW,'SYNTHETIC_RAW_VAULT_LIMIT');
   db.prepare('INSERT INTO raw_evidence VALUES (?,?,?,?,?)').run(id,nonce,tag,ciphertext,size);
   const observed=decodeRaw(db.prepare('SELECT nonce,tag,ciphertext,raw_size FROM raw_evidence WHERE id=?').get(id),id);
   check(same(rawRows(observed,audit).rows,rows),'SYNTHETIC_RAW_WRITE_READBACK');
   db.exec('COMMIT');tx=false;
  }catch(e){if(tx)try{db.exec('ROLLBACK');}catch{}throw e;}
  finally{db.close();}
  // A committed orphan snapshot is safe if the later journal CAS loses;
  // never erase or reuse its identity to make a failed event look committed.
  check(same(rawRows(readRaw(id),audit).rows,rows),'SYNTHETIC_RAW_COMMIT_READBACK');
  return id;
 }
 function detach(){
  check(connections===0,'JOURNAL_CONNECTIONS_OPEN');
  if(!closed){closed=true;chainKey?.fill(0);rawKey?.fill(0);}
 }
 function cleanup(){
  check(!persistent||creating,'SYNTHETIC_RESTART_CLEANUP_NOT_CREATOR');
  check(connections===0,'JOURNAL_CONNECTIONS_OPEN');
  if(!removed){if(persistent)ownedFixtureDirectory(dir);detach();rmSync(dir,{recursive:true,force:false});removed=true;}
 }
 return Object.freeze(persistent?{open,cleanup,detach,descriptor:Object.freeze({...descriptor}),captureRaw,readRaw}:{open,cleanup});
}


// Separate synthetic control store. Never initialize a checkpoint from a
// reattached journal, never accept a backward revision, never clear STOP.
// The local fixture is not an independently protected hosted authority.
const CHECKPOINT_KIND='PINO_SYNTHETIC_MONOTONIC_CHECKPOINT_V1';
export function createSyntheticMonotonicCheckpoint({fixtureKey,descriptor=null}={}){
 check(Buffer.isBuffer(fixtureKey)&&fixtureKey.length===32,'SYNTHETIC_CHECKPOINT_KEY');
 const creating=descriptor===null;
 let d;
 if(creating)d={kind:CHECKPOINT_KIND,directory:realpathSync(mkdtempSync(join(realpathSync(tmpdir()),'pino-cd-v2-restart-'))),anchorId:randomUUID()};
 else{
  exactKeys(descriptor,['kind','directory','anchorId'],'SYNTHETIC_CHECKPOINT_DESCRIPTOR');
  check(descriptor.kind===CHECKPOINT_KIND&&uuid(descriptor.anchorId),'SYNTHETIC_CHECKPOINT_ID');
  d={...descriptor};ownedFixtureDirectory(d.directory);
 }
 const context={kind:d.kind,anchorId:d.anchorId},key=Buffer.from(mac(fixtureKey,{context,purpose:'monotonic-checkpoint'}),'hex'),path=join(d.directory,'checkpoint.sqlite');
 const sign=body=>mac(key,{context,body}),identity=canonicalJson(context);
 let closed=false;
 function verifyIdentity(db){
  const x=db.prepare('SELECT body,mac FROM identity WHERE slot=1').get();
  check(x&&x.body===identity&&secureEqual(x.mac,sign(context)),'SYNTHETIC_CHECKPOINT_IDENTITY');
 }
 function validateHead(h){
  exactKeys(h,['journalIdentitySha256','revision','stateSha256','chainSha256'],'SYNTHETIC_CHECKPOINT_HEAD');
  check([h.journalIdentitySha256,h.stateSha256,h.chainSha256].every(digest)&&Number.isSafeInteger(h.revision)&&h.revision>=0,'SYNTHETIC_CHECKPOINT_HEAD_VALUE');
 }
 function existing(){
  check(!closed,'SYNTHETIC_CHECKPOINT_CLOSED');ownedFixtureDirectory(d.directory);
  check(existsSync(path)&&lstatSync(path).isFile()&&!lstatSync(path).isSymbolicLink(),'SYNTHETIC_CHECKPOINT_MISSING');
 }
 if(creating){
  check(!existsSync(path),'SYNTHETIC_CHECKPOINT_CREATE_ONLY');
  const db=new DatabaseSync(path);
  try{
   db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE identity(slot INTEGER PRIMARY KEY CHECK(slot=1),body TEXT NOT NULL,mac TEXT NOT NULL); CREATE TABLE checkpoint(slot INTEGER PRIMARY KEY CHECK(slot=1),body TEXT NOT NULL,mac TEXT NOT NULL);');
   db.prepare('INSERT INTO identity VALUES(1,?,?)').run(identity,sign(context));
  }finally{db.close();}
 }else{
  existing();const db=new DatabaseSync(path,{readOnly:true});try{verifyIdentity(db);}finally{db.close();}
 }
 function current(db){
  const x=db.prepare('SELECT body,mac FROM checkpoint WHERE slot=1').get();
  if(!x)return null;
  const body=JSON.parse(x.body);exactKeys(body,['head','providerStop'],'SYNTHETIC_CHECKPOINT_BODY');validateHead(body.head);
  check(typeof body.providerStop==='boolean'&&canonicalJson(body)===x.body&&secureEqual(x.mac,sign(body)),'SYNTHETIC_CHECKPOINT_MAC');
  return body;
 }
 const result=body=>({status:'SYNTHETIC_CHECKPOINT_VERIFIED',...body,...flags,externalCheckpointVerified:false});
 function read(){
  try{existing();const db=new DatabaseSync(path,{readOnly:true});
   try{verifyIdentity(db);const body=current(db);check(body,'SYNTHETIC_CHECKPOINT_UNINITIALIZED');return result(body);}finally{db.close();}
  }catch(e){return {status:'HOLD',reason:e.message,...flags,externalCheckpointVerified:false};}
 }
 function change(kind,input){
  let db,tx=false;
  try{
   existing();db=new DatabaseSync(path);db.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000; BEGIN IMMEDIATE');tx=true;verifyIdentity(db);
   const before=current(db);let next;
   if(kind==='initialize'){
    validateHead(input);check(creating&&before===null&&input.revision===0,'SYNTHETIC_CHECKPOINT_INITIALIZATION');
    next={head:input,providerStop:false};db.prepare('INSERT INTO checkpoint VALUES(1,?,?)').run(canonicalJson(next),sign(next));
   }else{
    check(before,'SYNTHETIC_CHECKPOINT_UNINITIALIZED');
    if(kind==='advance'){
     exactKeys(input,['previous','next'],'SYNTHETIC_CHECKPOINT_CAS_SHAPE');
     validateHead(input.previous);validateHead(input.next);
     check(same(before.head,input.previous)&&input.next.journalIdentitySha256===before.head.journalIdentitySha256&&input.next.revision===before.head.revision+1&&input.next.stateSha256!==before.head.stateSha256&&input.next.chainSha256!==before.head.chainSha256,'SYNTHETIC_CHECKPOINT_CAS_OR_ROLLBACK');
     next={head:input.next,providerStop:before.providerStop};
    }else{
     exactKeys(input,['journalIdentitySha256'],'SYNTHETIC_CHECKPOINT_STOP_SHAPE');
     check(input.journalIdentitySha256===before.head.journalIdentitySha256,'SYNTHETIC_CHECKPOINT_STOP_IDENTITY');
     next={head:before.head,providerStop:true};
    }
    const u=db.prepare('UPDATE checkpoint SET body=?,mac=? WHERE slot=1 AND body=? AND mac=?').run(canonicalJson(next),sign(next),canonicalJson(before),sign(before));check(u.changes===1,'SYNTHETIC_CHECKPOINT_CAS_LOST');
   }
   check(same(current(db),next),'SYNTHETIC_CHECKPOINT_TRANSACTION_READBACK');db.exec('COMMIT');tx=false;
   const observed=read();check(observed.status==='SYNTHETIC_CHECKPOINT_VERIFIED'&&same(observed.head,next.head)&&observed.providerStop===next.providerStop,'SYNTHETIC_CHECKPOINT_COMMIT_READBACK');
   return observed;
  }catch(e){if(tx)try{db.exec('ROLLBACK');}catch{}return {status:'HOLD',reason:e.message,...flags,externalCheckpointVerified:false};}
  finally{db?.close();}
 }
 function detach(){if(!closed){closed=true;key.fill(0);}}
 function cleanup(){check(creating,'SYNTHETIC_CHECKPOINT_CLEANUP_NOT_CREATOR');ownedFixtureDirectory(d.directory);detach();rmSync(d.directory,{recursive:true,force:false});}
 return Object.freeze({descriptor:Object.freeze({...d}),read,initialize:h=>change('initialize',h),advance:i=>change('advance',i),latchStop:i=>change('stop',i),detach,cleanup});
}
