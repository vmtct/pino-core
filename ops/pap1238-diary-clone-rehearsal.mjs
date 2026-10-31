/** PAP-1238: offline Diary D1 rehearsal against a PRIVATE read-only export.
 * Never downloads remote data, touches Staging, prints rows or persists clone.
 * Actual Staging ledger must match, or one separately SHA-admitted predecessor
 * can be rehearsed in memory (never remote) before the unmerged Diary pair.
 */
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {dirname,resolve,join} from 'node:path';
import {verifyStagingMigrationLedger} from '../scripts/staging-cd-guard.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const protectedTables=['centers','access_users','parent_users','student_profiles',
 'subscriptions','bills','payment_transactions','audit_events'];
const hold=(message)=>{throw new Error('PAP1238_REHEARSAL_HOLD: '+message)};
const sha=(input)=>createHash('sha256').update(input).digest('hex');
function assert(condition,message){if(!condition)hold(message)}
function denied(fn,code,scenarios){
 try{fn()}catch(e){assert(String(e).includes(code),'unexpected rejection for '+code);scenarios.push(code);return}
 hold('missing trigger '+code);
}
function protectedSnapshot(db){
 const present=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name));
 assert(protectedTables.every(x=>present.has(x)),'incomplete protected Staging schema');
 return Object.fromEntries(protectedTables.map(t=>{
  const rows=db.prepare('SELECT * FROM "'+t+'"').all().map(r=>JSON.stringify(r)).sort();
  return [t,{count:rows.length,sha256:sha(JSON.stringify(rows))}];
 }));
}
export function rehearseDiaryOnPrivateExport({exportFile,sourceDir=join(root,'migrations'),rehearseAdmittedPredecessor=false}){
 assert(exportFile && typeof exportFile==='string','private SQL export path required');
 assert(existsSync(exportFile),'private export is missing');
 const files=readdirSync(sourceDir).filter(x=>/^\d{4}_[a-z0-9_]+\.sql$/.test(x)).sort();
 const ordinals=files.map(x=>Number(x.slice(0,4)));
 // Historical migration 0095 has two different, already-applied filenames.
 // Do NOT rewrite old ledger history; enforce unique ordinals in the live 0149+
 // structural migration window where unmerged cross-epic collisions arise.
 const newOrdinals=ordinals.filter(n=>n>=149);
 assert(newOrdinals.length===new Set(newOrdinals).size,
  'duplicate migration ordinals at/after 0149; reconcile main first');
 const parent=files.filter(x=>x.endsWith('_learning_path_diaries_v18b.sql'));
 const evidence=files.filter(x=>x.endsWith('_learning_path_diary_private_evidence.sql'));
 assert(parent.length===1&&evidence.length===1,'unique Diary migration pair required');
 const start=files.indexOf(parent[0]);
 assert(start>0&&files[start+1]===evidence[0],'Diary migrations must be adjacent');
 assert(ordinals[start+1]===ordinals[start]+1,'Diary numbering not consecutive');
 const exportBytes=readFileSync(exportFile);
 const sql=[parent[0],evidence[0]].map(name=>({name,bytes:readFileSync(join(sourceDir,name))}));
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('PRAGMA foreign_keys=OFF');
  db.exec(exportBytes.toString('utf8').replace(/^\uFEFF/,''));
  db.exec('PRAGMA foreign_keys=ON');
  const ledger=db.prepare('SELECT name FROM d1_migrations ORDER BY id').all().map(x=>x.name);
  assert(ledger.length<=start && ledger.every((x,i)=>x===files[i]),
   'Staging ledger must be exact prefix ending at Diary predecessor');
  const missingPredecessors=files.slice(ledger.length,start);
  if(missingPredecessors.length){
   assert(rehearseAdmittedPredecessor && missingPredecessors.length===1 &&
    missingPredecessors[0]==='0151_open_studio_walkin_billing.sql' &&
    ledger.at(-1)==='0150_open_studio_parent_center_proofs.sql',
    'Staging ledger must be exact prefix ending at Diary predecessor');
   // The merged Open Studio 0151 has an independently vetted exact-hash
   // admission. Verify exact SQL bytes before simulating it on a clone.
   const sources=Object.fromEntries(files.slice(0,start).map(name=>
    [name,readFileSync(join(sourceDir,name),'utf8')]));
   verifyStagingMigrationLedger({mode:'before',appliedNames:ledger,migrationSources:sources});
  }
  assert(db.prepare('PRAGMA foreign_key_check').all().length===0,'pre-existing FK violation');
  const before=protectedSnapshot(db);
  for(const name of missingPredecessors){
   db.exec(readFileSync(join(sourceDir,name),'utf8'));
   assert(db.prepare('PRAGMA foreign_key_check').all().length===0,'predecessor introduced FK violation');
   assert(JSON.stringify(protectedSnapshot(db))===JSON.stringify(before),
    'admitted predecessor altered protected rows or financial totals');
  }
  for(const migration of sql)db.exec(migration.bytes.toString('utf8'));
  assert(db.prepare('PRAGMA foreign_key_check').all().length===0,'migration introduced FK violation');
  assert(JSON.stringify(protectedSnapshot(db))===JSON.stringify(before),
   'migration altered protected rows or financial totals');
  for(const table of ['learning_path_diaries','learning_path_diary_missions',
                      'learning_path_diary_private_evidence']){
   assert(db.prepare('SELECT count(*) AS n FROM "'+table+'"').get().n===0,
    'migration fabricated '+table);
  }
  const a='2026-10-31T00:00:00Z',diary='PAP1238_CLONE_DIARY',center='PAP1238_CLONE_CENTER',actor='PAP1238_CLONE_ACTOR';
  const scenarios=[];
  db.prepare('INSERT INTO learning_path_diaries(id,center_id,student_id,teaching_context_key,path_key,registered_at,registered_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
   .run(diary,center,'PAP1238_STUDENT','class:2026-10-31','art',a,actor,a,a);
  denied(()=>db.prepare('UPDATE learning_path_diaries SET center_id=? WHERE id=?').run('WRONG_CENTER',diary),
    'PATH_DIARY_IDENTITY_IMMUTABLE',scenarios);
  denied(()=>db.prepare('DELETE FROM learning_path_diaries WHERE id=?').run(diary),
    'PATH_DIARY_DELETE_DENIED',scenarios);
  const insert=db.prepare('INSERT INTO learning_path_diary_private_evidence(id,diary_id,center_id,object_key,bucket_identity,mime_type,byte_size,object_etag,object_version,checksum_sha256,confirmed_at,confirmed_by_user_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const args=(id,c,key)=>[id,diary,c,'learning/path-diaries/'+diary+'/'+key,
    'clone-bucket','image/png',1,'etag','version','a'.repeat(64),a,actor,a];
  denied(()=>insert.run(...args('PAP1238_MEDIA_WRONG','WRONG_CENTER','wrong')),
    'PATH_DIARY_EVIDENCE_SCOPE',scenarios);
  insert.run(...args('PAP1238_MEDIA',center,'proof'));
  denied(()=>db.prepare('UPDATE learning_path_diary_private_evidence SET byte_size=2 WHERE id=?').run('PAP1238_MEDIA'),
    'PATH_DIARY_EVIDENCE_IMMUTABLE',scenarios);
  denied(()=>db.prepare('DELETE FROM learning_path_diary_private_evidence WHERE id=?').run('PAP1238_MEDIA'),
    'PATH_DIARY_EVIDENCE_DELETE_DENIED',scenarios);
  db.prepare("UPDATE learning_path_diaries SET status='CLOSED',interest=3,notes='Clone only',closed_at=?,closed_by_user_id=? WHERE id=?")
   .run(a,actor,diary);
  denied(()=>insert.run(...args('PAP1238_MEDIA_CLOSED',center,'after-close')),
    'PATH_DIARY_EVIDENCE_SCOPE',scenarios);
  assert(db.prepare('PRAGMA foreign_key_check').all().length===0,'fixture introduced FK violation');
  return {kind:'PAP1238_DIARY_PRIVATE_CLONE_REHEARSAL',result:'PASS',
   stagingLedgerHead:ledger.at(-1),predecessor:files[start-1],
   rehearsedPredecessors:missingPredecessors,migrations:sql.map(x=>x.name),
   migrationSha256:Object.fromEntries(sql.map(x=>[x.name,sha(x.bytes)])),
   exportSha256:sha(exportBytes),protectedRowContentPreserved:true,
   fkViolationsBefore:0,fkViolationsAfter:0,negativeScenarios:scenarios,
   remoteStagingMutations:false,cloneOnly:true};
 } finally{db.close()}
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const i=process.argv.indexOf('--export');assert(i>=0&&process.argv[i+1],'expected --export PRIVATE_PATH');console.log(JSON.stringify(rehearseDiaryOnPrivateExport({exportFile:process.argv[i+1],rehearseAdmittedPredecessor:process.argv.includes('--rehearse-admitted-predecessor')})));}
 catch(error){console.error(String(error).replace(/(?:[A-Z]:\\|\/)\S+\.sql/g,'[PRIVATE_SQL]'));process.exitCode=1}
}
