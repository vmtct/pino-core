import {assertMigrationOrder} from './core-cd-v2-migration-order.mjs';
// PAP-2697 WP-03: migration delta and tightly bounded synthetic rehearsal.
// The production adapter must independently authenticate ledger, history and
// recovery/compatibility proof. No remote SQL or live DB handle is accepted.
import {DatabaseSync} from 'node:sqlite';
import {check,sha,digest,uuid,positive,exactKeys,hashBytes,hashCanonical,same,unique,noAuthority} from './core-cd-v2-canonical.mjs';
import {validateCandidate} from './core-cd-v2-manifest.mjs';
import {BASELINE} from './core-cd-v2-baseline.mjs';
const nameOk=n=>typeof n==='string'&&/^\d{4}_[A-Za-z0-9_-]+\.sql$/.test(n);
const ident=n=>typeof n==='string'&&/^[a-z][a-z0-9_]{0,62}$/.test(n)&&!/^sqlite_|^d1_|^_cf_/.test(n);
const time=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?Date.parse(v):NaN;
const limit=10, rowLimit=10000;
const quoted=n=>{check(ident(n),'IDENTIFIER_NOT_ALLOWED');return '"'+n+'"';};
export function sourceMigrationIndex(files){
 check(Array.isArray(files)&&files.length>0,'MIGRATION_SOURCE_REQUIRED');
 const out=files.map(f=>{exactKeys(f,['name','bytes'],'MIGRATION_SOURCE_ROW');check(nameOk(f.name)&&Buffer.isBuffer(f.bytes)&&f.bytes.length>0&&f.bytes.length<=1024*1024,'MIGRATION_SOURCE_INVALID');return {name:f.name,sha256:hashBytes(f.bytes)};}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
 assertMigrationOrder(out,{historical:true});
 return out;
}
// Deliberately narrow regular-release grammar. Everything more complex needs
// separately reviewed R3/extended qualification; regex is not a SQL sandbox.
function additiveStatement(bytes){
 check(Buffer.isBuffer(bytes)&&bytes.length<=512,'ADDITIVE_SQL_SIZE');
 const sql=bytes.toString('utf8');check(Buffer.from(sql,'utf8').equals(bytes),'ADDITIVE_SQL_ENCODING');
 const m=/^ALTER TABLE ([a-z][a-z0-9_]{0,62}) ADD COLUMN ([a-z][a-z0-9_]{0,62}) (TEXT|INTEGER|REAL|BLOB);\r?\n?$/.exec(sql);
 check(m&&ident(m[1])&&ident(m[2])&&m[1]!==m[2],'ADDITIVE_SQL_UNSUPPORTED');
 return {kind:'ADD_NULLABLE_COLUMN',table:m[1],column:m[2],type:m[3],sql:'ALTER TABLE '+quoted(m[1])+' ADD COLUMN '+quoted(m[2])+' '+m[3]+';'};
}
function ledgerRows(rows){
 check(Array.isArray(rows)&&rows.length>0,'MIGRATION_LEDGER_REQUIRED');
 rows.forEach((r,i)=>{exactKeys(r,['id','name'],'LEDGER_ROW_SHAPE');check(positive(r.id)&&r.id===i+1&&nameOk(r.name),'LEDGER_SEQUENCE');});
 check(unique(rows.map(x=>x.name)),'LEDGER_DUPLICATE');
 return rows;
}
function qualification({manifest:m,sourceFiles,appliedHistoryIndex,ledger,sourceHistorySha256,proof,now}={}){
 const review=validateCandidate(m);
 check(ledger?.accountId===BASELINE.accountId&&ledger.databaseId===BASELINE.d1.id&&ledger.databaseName===BASELINE.d1.name,'MIGRATION_TARGET_DRIFT');
 exactKeys(ledger,['accountId','databaseId','databaseName','rows','observedAt'],'LEDGER_SHAPE');
 check(time(ledger.observedAt)<=time(now)&&time(now)-time(ledger.observedAt)<=300000,'LEDGER_STALE');
 const applied=ledgerRows(ledger.rows),index=sourceMigrationIndex(sourceFiles);
 check(same(index,[...m.migrations.before,...m.migrations.delta]),'SOURCE_MANIFEST_HASH_DRIFT');
 check(same(applied.map(x=>x.name),m.migrations.before.map(x=>x.name)),'APPLIED_LEDGER_NOT_EXACT_PREFIX');
 // Wrangler ledger has names, NOT SQL hashes. Historical digest must originate
 // from separately retained admitted source, not from current ledger alone.
 check(same(appliedHistoryIndex,m.migrations.before)&&digest(sourceHistorySha256)&&hashCanonical(appliedHistoryIndex)===sourceHistorySha256,'HISTORICAL_SOURCE_BYTES_UNPROVEN');
 if(m.risk.tier==='R1')return {status:'R1_NO_MIGRATION_DELTA_REVIEW_ONLY',candidateSha256:review.candidateSha256,steps:[],ledgerSha256:hashCanonical(ledger.rows),...noAuthority};
 check(m.risk.tier==='R2'&&m.migrations.delta.length<=limit,'R2_DELTA_LIMIT');
 exactKeys(proof,['kind','databaseId','beforeLedgerSha256','deltaSha256','historicalSourceSha256','recovery','integrity','compatibility','portabilitySha256','syntheticRehearsalSha256','backfill'],'MIGRATION_PROOF_SHAPE');
 check(proof.kind==='PINO_CORE_MIGRATION_QUALIFICATION_V1'&&proof.databaseId===BASELINE.d1.id&&proof.beforeLedgerSha256===hashCanonical(ledger.rows)&&proof.deltaSha256===hashCanonical(m.migrations.delta)&&proof.historicalSourceSha256===sourceHistorySha256,'MIGRATION_PROOF_IDENTITY');
 exactKeys(proof.recovery,['bookmarkSha256','observedAt','databaseId','verificationSha256'],'RECOVERY_POINT_SHAPE');
 check(proof.recovery.databaseId===BASELINE.d1.id&&digest(proof.recovery.bookmarkSha256)&&digest(proof.recovery.verificationSha256)&&time(proof.recovery.observedAt)<=time(now)&&time(now)-time(proof.recovery.observedAt)<=300000,'RECOVERY_POINT_UNQUALIFIED');
 exactKeys(proof.integrity,['quickCheck','foreignKeyViolations','temporaryRebuildTables','schemaSha256'],'MIGRATION_INTEGRITY_SHAPE');
 check(proof.integrity.quickCheck==='ok'&&proof.integrity.foreignKeyViolations===0&&proof.integrity.temporaryRebuildTables===0&&digest(proof.integrity.schemaSha256),'MIGRATION_PRE_INTEGRITY');
 exactKeys(proof.compatibility,['oldVersionId','newSourceSha','oldRuntimeEvidenceSha256','newRuntimeEvidenceSha256','concurrentWriterEvidenceSha256'],'MIGRATION_COMPATIBILITY_SHAPE');
 check(proof.compatibility.oldVersionId===m.target.predecessorVersionId&&proof.compatibility.newSourceSha===m.source.sha&&[proof.compatibility.oldRuntimeEvidenceSha256,proof.compatibility.newRuntimeEvidenceSha256,proof.compatibility.concurrentWriterEvidenceSha256,proof.portabilitySha256,proof.syntheticRehearsalSha256].every(digest),'MIGRATION_COMPATIBILITY_UNPROVEN');
 // Backfill is explicitly not authorized by this initial delta implementation.
 // A separate bounded backfill manifest/checkpoint will extend it.
 check(proof.backfill==='NONE','BACKFILL_REQUIRES_SEPARATE_QUALIFICATION');
 check(hashCanonical(proof)===m.migrations.qualificationSha256,'MIGRATION_PROOF_DIGEST_DRIFT');
 const by=new Map(sourceFiles.map(f=>[f.name,f.bytes]));
 const steps=m.migrations.delta.map((d,i)=>({...d,ledgerId:applied.length+i+1,...additiveStatement(by.get(d.name))}));
 check(unique(steps.map(s=>s.table+'.'+s.column)),'MIGRATION_TARGET_DUPLICATE');
 return {status:'R2_ADDITIVE_DELTA_REVIEW_ONLY',candidateSha256:review.candidateSha256,steps,ledgerSha256:hashCanonical(ledger.rows),qualificationSha256:hashCanonical(proof),...noAuthority};
}
export function reviewMigrationQualification(input){
 try{return qualification(input)}catch(e){return {status:'HOLD',reason:e.message,...noAuthority};}
}
// Synthetic harness constructs its own in-memory database; no external DB
// location, actual records, or provider connection is ever accepted.
export function rehearseSyntheticAdditive({rows,steps,failAt=null,loseResponseAt=null}={}){
 let db;
 try{
  check(Array.isArray(rows)&&rows.length<=rowLimit&&Array.isArray(steps)&&steps.length>0&&steps.length<=limit,'SYNTHETIC_FIXTURE_LIMIT');
  check(rows.every(r=>{exactKeys(r,['id','label'],'SYNTHETIC_ROW_SHAPE');return positive(r.id)&&typeof r.label==='string'&&r.label.length<=64;} )&&unique(rows.map(r=>r.id)),'SYNTHETIC_ROW_INVALID');
  const allowed=steps.map(s=>{
   exactKeys(s,['name','bytes'],'SYNTHETIC_STEP_SHAPE');
   check(nameOk(s.name),'SYNTHETIC_STEP_NAME');const a=additiveStatement(s.bytes);check(a.table==='fixture_items'&&!['id','label'].includes(a.column),'SYNTHETIC_ONLY_TABLE');
   return {...a,name:s.name,sha256:hashBytes(s.bytes)};
  });
  check(unique(allowed.map(s=>s.column))&&unique(allowed.map(s=>s.name))&&same(allowed.map(s=>s.name),allowed.map(s=>s.name).sort()),'SYNTHETIC_STEP_DUPLICATE');
  check([failAt,loseResponseAt].every(x=>x===null||(positive(x)&&x<=allowed.length))&&!(failAt!==null&&loseResponseAt!==null),'SYNTHETIC_FAULT_INVALID');
  db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON; CREATE TABLE fixture_items(id INTEGER PRIMARY KEY,label TEXT NOT NULL); CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL);');
  const put=db.prepare('INSERT INTO fixture_items(id,label) VALUES (?,?)');for(const r of rows)put.run(r.id,r.label);
  const baseline=()=>db.prepare('SELECT id,label FROM fixture_items ORDER BY id').all().map(r=>({id:r.id,label:r.label}));
  const initial=hashCanonical(baseline()),effects=[];
  const inspect=()=>({ledger:db.prepare('SELECT id,name FROM d1_migrations ORDER BY id').all().map(x=>({id:x.id,name:x.name})),columns:db.prepare('PRAGMA table_info(fixture_items)').all().map(x=>x.name),quickCheck:Object.values(db.prepare('PRAGMA quick_check').get())[0],foreignKeyViolations:db.prepare('PRAGMA foreign_key_check').all().length,oldRowsSha256:hashCanonical(baseline())});
  for(let i=0;i<allowed.length;i++){
   const step=allowed[i];db.exec('BEGIN IMMEDIATE');
   try{
    db.exec(step.sql);if(failAt===i+1)throw Error('SYNTHETIC_PRECOMMIT_FAILURE');
    db.prepare('INSERT INTO d1_migrations(id,name) VALUES (?,?)').run(i+1,step.name);db.exec('COMMIT');
   }catch(e){db.exec('ROLLBACK');const after=inspect();check(after.ledger.length===i&&!after.columns.includes(step.column),'SYNTHETIC_ROLLBACK_DRIFT');return {status:'SYNTHETIC_NOT_APPLIED_STOP',steps:effects,after,...noAuthority};}
   const after=inspect();check(after.ledger.length===i+1&&after.ledger[i].name===step.name&&after.columns.includes(step.column)&&after.quickCheck==='ok'&&after.foreignKeyViolations===0&&after.oldRowsSha256===initial,'SYNTHETIC_POSTCHECK_DRIFT');
   const values=db.prepare('SELECT count(*) AS n FROM fixture_items WHERE '+quoted(step.column)+' IS NOT NULL').get();check(values.n===0,'SYNTHETIC_NEW_COLUMN_NOT_NULL');
   effects.push({name:step.name,sha256:step.sha256,observed:'APPLIED',responseLost:loseResponseAt===i+1});
   if(loseResponseAt===i+1)return {status:'SYNTHETIC_APPLIED_RECONCILE_STOP',steps:effects,after,...noAuthority};
  }
  // Old projection and old explicit-column insert remain compatible; this is
  // a synthetic fixture check, not proof of actual old/new product runtime.
  db.prepare('INSERT INTO fixture_items(id,label) VALUES (?,?)').run(Math.max(0,...rows.map(r=>r.id))+1,'synthetic-new');
  check(db.prepare('SELECT count(*) AS n FROM fixture_items').get().n===rows.length+1,'SYNTHETIC_OLD_WRITER_DRIFT');
  return {status:'SYNTHETIC_ADDITIVE_REHEARSAL_PASS',steps:effects,after:inspect(),...noAuthority};
 }catch(e){return {status:'HOLD',reason:e.message,...noAuthority};}finally{db?.close();}
}

// Standalone synthetic backfill checkpoint: bounded exact IDs and NULL-only
// idempotence. Not admitted by the current regular migration manifest V1.
export function rehearseSyntheticBackfill({rows,ids,value,failBeforeCommit=false,loseResponse=false}={}){
 let db;
 try{
  check(Array.isArray(rows)&&rows.length<=rowLimit&&Array.isArray(ids)&&ids.length>0&&ids.length<=1000&&ids.every(positive)&&unique(ids)&&same(ids,[...ids].sort((a,b)=>a-b)),'BACKFILL_BOUND_OR_ORDER');
  check(typeof value==='string'&&value.length>0&&value.length<=64&&typeof failBeforeCommit==='boolean'&&typeof loseResponse==='boolean'&&!(failBeforeCommit&&loseResponse),'BACKFILL_FIXTURE_SCOPE');
  check(rows.every(r=>{exactKeys(r,['id','label','derived'],'BACKFILL_ROW_SHAPE');return positive(r.id)&&typeof r.label==='string'&&r.label.length<=64&&(r.derived===null||typeof r.derived==='string'&&r.derived.length<=64);})&&unique(rows.map(x=>x.id)),'BACKFILL_ROW_INVALID');
  check(ids.every(id=>rows.some(r=>r.id===id)),'BACKFILL_ID_MISSING');
  db=new DatabaseSync(':memory:');db.exec('CREATE TABLE fixture_items(id INTEGER PRIMARY KEY,label TEXT NOT NULL,derived TEXT);');
  const put=db.prepare('INSERT INTO fixture_items VALUES (?,?,?)');for(const r of rows)put.run(r.id,r.label,r.derived);
  const snapshot=()=>db.prepare('SELECT id,label,derived FROM fixture_items ORDER BY id').all().map(x=>({id:x.id,label:x.label,derived:x.derived}));
  const before=snapshot(),beforeHash=hashCanonical(before);
  const update=db.prepare('UPDATE fixture_items SET derived=? WHERE id=? AND derived IS NULL');
  function apply(fail){
   db.exec('BEGIN IMMEDIATE');let writes=0;
   try{for(const id of ids)writes+=update.run(value,id).changes;if(fail)throw Error('SYNTHETIC_BACKFILL_FAILURE');db.exec('COMMIT');return writes;}
   catch(e){db.exec('ROLLBACK');throw e;}
  }
  let writes;
  try{writes=apply(failBeforeCommit);}catch(e){check(hashCanonical(snapshot())===beforeHash,'BACKFILL_ROLLBACK_DRIFT');return {status:'SYNTHETIC_BACKFILL_NOT_APPLIED_STOP',writes:0,beforeSha256:beforeHash,afterSha256:beforeHash,...noAuthority};}
  const after=snapshot(),expected=before.map(r=>ids.includes(r.id)&&r.derived===null?{...r,derived:value}:r);
  check(same(after,expected)&&writes===before.filter(r=>ids.includes(r.id)&&r.derived===null).length,'BACKFILL_EFFECT_DRIFT');
  const out={writes,beforeSha256:beforeHash,afterSha256:hashCanonical(after),idsSha256:hashCanonical(ids)};
  if(loseResponse)return {status:'SYNTHETIC_BACKFILL_APPLIED_RECONCILE_STOP',...out,...noAuthority};
  // A deliberate second local rehearsal pass proves the operation is
  // idempotent; it is not a blind retry or production replay authorization.
  const replayWrites=apply(false);check(replayWrites===0&&same(snapshot(),after),'BACKFILL_IDEMPOTENCE_DRIFT');
  return {status:'SYNTHETIC_BACKFILL_REHEARSAL_PASS',...out,replayWrites,...noAuthority};
 }catch(e){return {status:'HOLD',reason:e.message,...noAuthority};}finally{db?.close();}
}
