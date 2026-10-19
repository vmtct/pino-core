const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync(':memory:');
db.exec(fs.readFileSync(path.join(__dirname,'../migrations/0122_workforce_duty_target_identity.sql'),'utf8'));
const sql=`INSERT INTO workforce_duty_target_identities
(id,definition_key,assignee_key,target_type,target_key,effective_basis,target_ref,center_ref,work_date,context_json,reconciliation_state,diagnostic,created_by_user_id,updated_by_user_id,created_at,updated_at)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(definition_key,assignee_key,target_type,target_key,effective_basis) DO UPDATE SET
 target_ref=excluded.target_ref,center_ref=excluded.center_ref,work_date=excluded.work_date,
 context_json=excluded.context_json,reconciliation_state=excluded.reconciliation_state,
 diagnostic=excluded.diagnostic,updated_by_user_id=excluded.updated_by_user_id,
 updated_at=excluded.updated_at,version=workforce_duty_target_identities.version+1
WHERE workforce_duty_target_identities.target_ref IS NOT excluded.target_ref
 OR workforce_duty_target_identities.center_ref IS NOT excluded.center_ref
 OR workforce_duty_target_identities.work_date IS NOT excluded.work_date
 OR workforce_duty_target_identities.context_json IS NOT excluded.context_json
 OR workforce_duty_target_identities.reconciliation_state IS NOT excluded.reconciliation_state
 OR workforce_duty_target_identities.diagnostic IS NOT excluded.diagnostic`;
const stmt=db.prepare(sql);
const args=(id,ref,state,context='{"sourceEvent":"OPEN","inactive":false}')=>[id,'DIARY','staff','SESSION','soft-1','2026-10-19',ref,null,'2026-10-19',context,state,state==='PENDING'?'TARGET_UNRESOLVED':'TARGET_RESOLVED','operator','operator','now','now'];
stmt.run(...args('id-1',null,'PENDING'));
stmt.run(...args('id-2',null,'PENDING'));
let row=db.prepare('SELECT * FROM workforce_duty_target_identities').get();
assert.equal(row.id,'id-1'); assert.equal(row.version,1); assert.equal(db.prepare('SELECT count(*) AS n FROM workforce_duty_target_identities').get().n,1);
stmt.run(...args('id-3','session-1','RESOLVED'));
row=db.prepare('SELECT * FROM workforce_duty_target_identities').get();
assert.equal(row.id,'id-1'); assert.equal(row.version,2); assert.equal(row.target_ref,'session-1');
stmt.run(...args('id-4','session-1','RESOLVED'));
assert.equal(db.prepare('SELECT version FROM workforce_duty_target_identities').get().version,2);
stmt.run(...args('id-5',null,'PENDING','{"sourceEvent":"CANCELLED","inactive":true}'));
row=db.prepare('SELECT * FROM workforce_duty_target_identities').get();
assert.equal(row.id,'id-1'); assert.equal(row.version,3);
console.log('PAP-674 SQLite smoke PASS: duplicate retry, late resolution, immutable identity, no-op version, lifecycle update');
