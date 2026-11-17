import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
const m = new URL('../migrations/',import.meta.url);
const sql = readFileSync(new URL('../migrations/0184_staff_registration_selected_center.sql',import.meta.url),'utf8');
const id = n => '019d1000-0001-7000-8000-'+String(n).padStart(12,'0');
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for(const f of readdirSync(m).filter(f=>f.endsWith('.sql') && f < '0184_').sort()){
 try{db.exec('BEGIN');db.exec(readFileSync(new URL(f,m),'utf8'));db.exec('COMMIT')}catch(e){throw new Error(f+': '+e.message)}
}
const center = (n,status)=>db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh',?,'2026-01-01','2026-01-01')").run(id(n),'pap2007-test-'+n,'QA '+n,status);
center(8001,'active');center(8002,'active');center(8003,'inactive');
const baseInsert = db.prepare("INSERT INTO workforce_staff_registration_requests(id,status,display_label,email_normalized,pending_email_key,submitted_at) VALUES(?,'PENDING','QA',?,?,'2026-01-01')");
baseInsert.run(id(8100),'legacy@pino.invalid','legacy@pino.invalid');
db.exec(sql);
const insert = (n,c)=>db.prepare("INSERT INTO workforce_staff_registration_requests(id,status,display_label,email_normalized,pending_email_key,submitted_at,selected_center_id) VALUES(?,'PENDING','QA',?,?,'2026-01-01',?)").run(id(n),'qa'+n+'@pino.invalid','qa'+n+'@pino.invalid',c);
const reserve = (n,c)=>db.prepare("INSERT INTO workforce_staff_registration_upload_reservations(registration_request_id,status,intake_settings_version,front_object_key,back_object_key,created_at,updated_at,selected_center_id) VALUES(?,'UPLOADING',1,?,?,'2026-01-01','2026-01-01',?)").run(id(n),'front'+n,'back'+n,c);
test('existing pending application untouched and legacy NULL preserved',()=>assert.equal(db.prepare("SELECT selected_center_id FROM workforce_staff_registration_requests WHERE id=?").get(id(8100)).selected_center_id,null));
test('active Center accepted, other Center isolated by exact filter',()=>{insert(8101,id(8001));insert(8102,id(8002));assert.equal(db.prepare("SELECT count(*) n FROM workforce_staff_registration_requests WHERE selected_center_id=? AND status='PENDING'").get(id(8001)).n,1)});
test('unknown and inactive Centers rejected',()=>{assert.throws(()=>insert(8103,id(8003)),/INACTIVE_OR_UNKNOWN/);assert.throws(()=>insert(8104,id(8999)),/INACTIVE_OR_UNKNOWN/)});
test('selected Center immutable including legacy null',()=>{for(const n of [8100,8101])assert.throws(()=>db.prepare('UPDATE workforce_staff_registration_requests SET selected_center_id=? WHERE id=?').run(id(8002),id(n)),/IMMUTABLE/)});
test('upload reservation bound to same Center, mismatch denied',()=>{reserve(8105,id(8001));assert.throws(()=>insert(8105,id(8002)),/MISMATCH/);assert.throws(()=>db.prepare('UPDATE workforce_staff_registration_upload_reservations SET selected_center_id=? WHERE registration_request_id=?').run(id(8002),id(8105)),/IMMUTABLE/);insert(8105,id(8001))});
test('center inactive between reservation and finalization denies insert',()=>{reserve(8106,id(8002));db.prepare("UPDATE centers SET status='inactive' WHERE id=?").run(id(8002));assert.throws(()=>insert(8106,id(8002)),/INACTIVE_OR_UNKNOWN/)});
test('foreign key check clean',()=>assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0));