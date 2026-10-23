import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const verifier=fileURLToPath(new URL('./tr41-verify-sql-backup.py', import.meta.url));
const fixture=(head='0136_pinoria_tv_replay_commands.sql',extra='')=>`
CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
INSERT INTO d1_migrations (id,name) VALUES (134,'${head}');
CREATE TABLE sentinel (id INTEGER PRIMARY KEY);
${extra}
`;
function verify(sql){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tr41-backup-'));
 try{
  const file=path.join(dir,'source.sql');fs.writeFileSync(file,sql);
  return spawnSync('python3',[verifier,file],{encoding:'utf8'});
 } finally {fs.rmSync(dir,{force:true,recursive:true});}
}
test('restored SQL with exact 0136 ledger passes',()=>{
 const r=verify(fixture());assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/TR41_BACKUP_RESTORE_REHEARSAL_PASS/);
});
test('restored SQL with 0135 ledger is rejected',()=>{
 const r=verify(fixture('0135_pinoria_tv_config_authority.sql'));assert.notEqual(r.status,0);assert.match(r.stderr,/expected migration 0136/);
});
test('restored SQL containing new 0139 schema is rejected',()=>{
 const r=verify(fixture('0136_pinoria_tv_replay_commands.sql','CREATE TABLE bo_shared_public_views (id TEXT);'));
 assert.notEqual(r.status,0);assert.match(r.stderr,/unadmitted 0137-0139 objects/);
});
test('SQL backup lacking migration ledger is rejected',()=>{
 const r=verify('CREATE TABLE sentinel (id INTEGER PRIMARY KEY);');assert.notEqual(r.status,0);
});