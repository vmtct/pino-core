/** PAP-1238 harness tests use SYNTHETIC schema only; never Staging PII. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,mkdirSync,rmSync,readdirSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {rehearseDiaryOnPrivateExport} from './pap1238-diary-clone-rehearsal.mjs';
const source=resolve(import.meta.dirname,'../migrations');
const protectedTables=['centers','access_users','parent_users','student_profiles',
 'subscriptions','bills','payment_transactions','audit_events'];
function synthetic(lastApplied){
 const temp=mkdtempSync(join(tmpdir(),'pap1238-synthetic-'));
 const file=join(temp,'synthetic-not-real-staging.sql');
 const filenames=readdirSync(source).filter(x=>/^\d{4}_[a-z0-9_]+\.sql$/.test(x)).sort();
 const parent=filenames.findIndex(x=>x.endsWith('_learning_path_diaries_v18b.sql'));
 const prior=filenames.slice(0,lastApplied??parent);
 let sql='PRAGMA foreign_keys=OFF; BEGIN TRANSACTION;\n'
  +'CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY,name TEXT NOT NULL);\n';
 for(const t of protectedTables)sql+='CREATE TABLE '+t+"(id TEXT PRIMARY KEY,amount INTEGER); INSERT INTO "+t+" VALUES('synthetic',190000);\n";
 for(const name of prior)sql+="INSERT INTO d1_migrations(name) VALUES('"+name+"');" + String.fromCharCode(10);
 sql+='COMMIT;\n';
 writeFileSync(file,sql);
 return {file,temp,files:filenames,parent};
}
test('PAP-1238 synthetic predecessor prefix applies Diary pair and proves negative D1 guards',()=>{
 const s=synthetic();
 try{
  const v=rehearseDiaryOnPrivateExport({exportFile:s.file});
  assert.equal(v.result,'PASS');
  assert.equal(v.migrations.length,2);
  assert.equal(v.protectedRowContentPreserved,true);
  assert.equal(v.remoteStagingMutations,false);
  assert.equal(v.negativeScenarios.length,6);
  assert.ok(v.migrations[0].endsWith('_learning_path_diaries_v18b.sql'));
 }finally{rmSync(s.temp,{recursive:true,force:true})}
});
test('PAP-1238 refuses private export before required predecessor ledger applied',()=>{
 const s=synthetic(undefined);
 try{
  // Remove one predecessor D1 migration from synthetic ledger; no remote mutation.
  const x=synthetic(s.parent-1);
  try{assert.throws(()=>rehearseDiaryOnPrivateExport({exportFile:x.file}),
   /Staging ledger must be exact prefix/);}
  finally{rmSync(x.temp,{recursive:true,force:true})}
 }finally{rmSync(s.temp,{recursive:true,force:true})}
});
test('PAP-1238 rejects clashing migration ordinal before any clone schema application',()=>{
 const s=synthetic();
 const dir=join(s.temp,'clash');mkdirSync(dir);
 for(const name of ['0150_predecessor.sql','0151_learning_path_diaries_v18b.sql',
                     '0151_other_epic.sql','0152_learning_path_diary_private_evidence.sql']){
  writeFileSync(join(dir,name),'CREATE TABLE test(id TEXT);');
 }
 try{assert.throws(()=>rehearseDiaryOnPrivateExport({exportFile:s.file,sourceDir:dir}),
  /duplicate migration ordinals/);}
 finally{rmSync(s.temp,{recursive:true,force:true})}
});

test('PAP-1238 rejects absent private Staging export without touching any remote database',()=>{
 const s=synthetic();
 try{
  assert.throws(()=>rehearseDiaryOnPrivateExport({exportFile:join(s.temp,'missing.sql')}),
   /private export is missing/);
 }finally{rmSync(s.temp,{recursive:true,force:true})}
});

test('PAP-1238 detects a migration changing existing billing content even if row counts match',()=>{
 const s=synthetic();
 const dir=join(s.temp,'changed-financial-content');
 mkdirSync(dir);
 for(const name of s.files){
  let sql='';
  if(name.endsWith('_learning_path_diaries_v18b.sql'))
   sql=readFileSync(join(source,name),'utf8')+"\nUPDATE bills SET amount=0 WHERE id='synthetic';\n";
  if(name.endsWith('_learning_path_diary_private_evidence.sql'))
   sql=readFileSync(join(source,name),'utf8');
  writeFileSync(join(dir,name),sql);
 }
 try{
  assert.throws(()=>rehearseDiaryOnPrivateExport({exportFile:s.file,sourceDir:dir}),
   /migration altered protected rows or financial totals/);
 }finally{rmSync(s.temp,{recursive:true,force:true})}
});

test('PAP-1238 refuses Staging clone with pre-existing FK violations',()=>{
 const s=synthetic();
 try{
  // Deliberately create an orphan while the imported SQL has foreign_keys OFF.
  // Harness must enable FKs and stop before applying either Diary migration.
  const old=readFileSync(s.file,'utf8');
  writeFileSync(s.file,old+
   "CREATE TABLE synthetic_orphans(id TEXT PRIMARY KEY, center_id TEXT REFERENCES centers(id));\n"+
   "INSERT INTO synthetic_orphans VALUES('orphan','MISSING_CENTER');\n");
  assert.throws(()=>rehearseDiaryOnPrivateExport({exportFile:s.file}),
    /pre-existing FK violation/);
 }finally{rmSync(s.temp,{recursive:true,force:true})}
});
