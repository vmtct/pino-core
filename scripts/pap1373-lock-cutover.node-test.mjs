import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const sql=readFileSync(new URL('../migrations/0163_operating_cycle_global_week_lock.sql',import.meta.url),'utf8');
function before(){const db=new DatabaseSync(':memory:');db.exec(`
 PRAGMA foreign_keys=ON;
 CREATE TABLE access_users(id TEXT PRIMARY KEY);INSERT INTO access_users VALUES('founder');
 CREATE TABLE terms(id TEXT PRIMARY KEY,scope_type TEXT);INSERT INTO terms VALUES('term','GLOBAL');
 CREATE TABLE term_weeks(id TEXT PRIMARY KEY,term_id TEXT REFERENCES terms(id));
 INSERT INTO term_weeks VALUES('on','term'),('off','term'),('new','term');
 CREATE TABLE workforce_global_week_controls(term_week_id TEXT PRIMARY KEY REFERENCES term_weeks(id),registration_locked INTEGER,version INTEGER,updated_at TEXT,updated_by_user_id TEXT,last_mutation_id TEXT);
 INSERT INTO workforce_global_week_controls VALUES('on',1,9,'time-on','founder','mutation-on'),('off',0,10,'time-off','founder','mutation-off');
 CREATE TABLE workforce_week_controls(center_id TEXT,term_week_id TEXT,availability_override TEXT,planning_override TEXT,version INTEGER);
 INSERT INTO workforce_week_controls VALUES('a','on','FORCE_LOCKED','DRAFT',4),('b','on','FORCE_OPEN','LOCKED',8);
 `);return db;}
function migrate(db){db.exec('BEGIN IMMEDIATE');try{db.exec(sql);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}
test('PAP-1373 atomic cutover preserves ON/OFF, version and provenance; untouched/new weeks default OFF',()=>{
 const db=before();const local=db.prepare('SELECT * FROM workforce_week_controls').all();migrate(db);
 assert.deepEqual(db.prepare('SELECT id,global_week_registration_locked locked,global_week_registration_version version FROM term_weeks ORDER BY id').all().map(x=>({...x})),[{id:'new',locked:0,version:0},{id:'off',locked:0,version:10},{id:'on',locked:1,version:9}]);
 assert.deepEqual(db.prepare('SELECT * FROM workforce_week_controls').all(),local);
 assert.equal(db.prepare("SELECT global_week_registration_actor_id actor FROM term_weeks WHERE id='on'").get().actor,'founder');
 assert.equal(db.prepare("SELECT global_week_registration_mutation_id mutation FROM term_weeks WHERE id='on'").get().mutation,'mutation-on');db.close();
});
test('PAP-1373 old reader sees the sole canonical truth; old writers fail closed without dual-write',()=>{
 const db=before();migrate(db);
 const old=()=>db.prepare("SELECT NOT EXISTS(SELECT 1 FROM workforce_global_week_controls WHERE term_week_id='on' AND registration_locked=1) permitted").get().permitted;
 assert.equal(old(),0);
 db.exec("UPDATE term_weeks SET global_week_registration_locked=0,global_week_registration_version=10 WHERE id='on'");assert.equal(old(),1);
 assert.equal(db.prepare("SELECT registration_locked FROM workforce_global_week_controls_pre_cutover WHERE term_week_id='on'").get().registration_locked,1);
 assert.throws(()=>db.exec("UPDATE workforce_global_week_controls SET registration_locked=0 WHERE term_week_id='on'"),/view/);
 assert.throws(()=>db.exec("INSERT INTO workforce_global_week_controls(term_week_id,registration_locked) VALUES('new',0)"),/view/);db.close();
});
test('PAP-1373 legacy evidence is immutable and canonical identity cannot move',()=>{
 const db=before();migrate(db);
 for(const statement of ["UPDATE workforce_global_week_controls_pre_cutover SET registration_locked=0","DELETE FROM workforce_global_week_controls_pre_cutover","INSERT INTO workforce_global_week_controls_pre_cutover(term_week_id) VALUES('new')"])
  assert.throws(()=>db.exec(statement),/GLOBAL_WEEK_LEGACY_STORAGE_FROZEN/);
 assert.throws(()=>db.exec("UPDATE term_weeks SET id='moved' WHERE id='on'"),/TERM_WEEK_IDENTITY_IMMUTABLE/);db.close();
});
test('PAP-1373 failed migration rolls back without a lock-open interval',()=>{
 const db=before();db.exec('BEGIN IMMEDIATE');assert.throws(()=>db.exec(sql+" SELECT missing_column FROM term_weeks;"));db.exec('ROLLBACK');
 assert.equal(db.prepare("SELECT registration_locked FROM workforce_global_week_controls WHERE term_week_id='on'").get().registration_locked,1);
 assert.equal(db.prepare("SELECT count(*) n FROM pragma_table_info('term_weeks') WHERE name='global_week_registration_locked'").get().n,0);db.close();
});
