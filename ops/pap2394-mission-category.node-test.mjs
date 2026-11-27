import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { MISSION_CATEGORIES, isMissionCategory, decideMissionCategory } from '../src/modules/learning-mission/domain/mission-category.ts';

const base = readFileSync(new URL('../migrations/0117_learning_mission_catalog_greenfield.sql', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../migrations/0212_learning_mission_category_metadata.sql', import.meta.url), 'utf8');
function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  db.exec(base);
  return db;
}
function insert(db, id, code, category) {
  const cols = 'id,code,name,level,status,pls_value,path_program_id,path_key_snapshot,description,guideline,paper_size,prerequisite_code_snapshot,created_at,updated_at,created_by_user_id,updated_by_user_id,version';
  const vals = [id,code,'Historical drawing',2,'ACTIVE',30,'prior-path','artchitect','description','guideline','A4','OLD-M','2026-10-01','2026-10-03','creator','editor',3];
  if (category !== undefined) {
    return db.prepare('INSERT INTO learning_missions('+cols+',category) VALUES('+Array(18).fill('?').join(',')+')').run(...vals,category);
  }
  return db.prepare('INSERT INTO learning_missions('+cols+') VALUES('+Array(17).fill('?').join(',')+')').run(...vals);
}
test('exact three categories; strict create; compatible preserving update', () => {
  assert.deepEqual(MISSION_CATEGORIES,['Staff Training','PINO Afterschool','MyTime']);
  for(const category of MISSION_CATEGORIES) {
    assert.equal(isMissionCategory(category),true);
    assert.deepEqual(decideMissionCategory(category,{kind:'create'}),{ok:true,category});
    assert.deepEqual(decideMissionCategory(undefined,{kind:'update',existing:category}),{ok:true,category});
    assert.deepEqual(decideMissionCategory(category,{kind:'update',existing:null}),{ok:true,category});
  }
  assert.deepEqual(decideMissionCategory(undefined,{kind:'create'}),{ok:false,code:'MISSION_CATEGORY_REQUIRED'});
  assert.deepEqual(decideMissionCategory(undefined,{kind:'update',existing:null}),{ok:true,category:null});
  for(const value of [null,'','staff training',' Staff Training','Afterschool','OTHER',[],{},1]) {
    assert.equal(isMissionCategory(value),false);
    assert.deepEqual(decideMissionCategory(value,{kind:'create'}),{ok:false,code:'MISSION_CATEGORY_INVALID'});
    assert.deepEqual(decideMissionCategory(value,{kind:'update',existing:'Staff Training'}),{ok:false,code:'MISSION_CATEGORY_INVALID'});
  }
});
test('populated upgrade preserves every historical field, identity and linked references; no automatic backfill', () => {
  const db=setup();
  try {
    insert(db,'historical','HIST-01');
    db.exec('CREATE TABLE rehearsal_reference(id TEXT PRIMARY KEY, mission_id TEXT NOT NULL REFERENCES learning_missions(id)); INSERT INTO rehearsal_reference VALUES (\'existing-assignment\',\'historical\')');
    const before={...db.prepare('SELECT * FROM learning_missions').get()};
    db.exec(migration);
    assert.deepEqual({...db.prepare('SELECT * FROM learning_missions').get()},{...before,category:null,supplemental_url:null});
    assert.equal(db.prepare('SELECT mission_id FROM rehearsal_reference').get().mission_id,'historical');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.throws(()=>db.prepare('DELETE FROM learning_missions WHERE id=?').run('historical'),/MISSION_DELETE_NOT_ALLOWED/);
    db.prepare('UPDATE learning_missions SET category=? WHERE id=?').run('MyTime','historical');
    assert.deepEqual({...db.prepare('SELECT * FROM learning_missions').get()},{...before,category:'MyTime',supplemental_url:null});
    assert.throws(()=>db.prepare('UPDATE learning_missions SET category=NULL WHERE id=?').run('historical'),/MISSION_CATEGORY_CLEAR_NOT_ALLOWED/);
    assert.equal(db.prepare('SELECT category FROM learning_missions WHERE id=?').get('historical').category,'MyTime');
    db.prepare('UPDATE learning_missions SET supplemental_url=? WHERE id=?').run('https://example.test/guide','historical');
    assert.equal(db.prepare('SELECT supplemental_url FROM learning_missions WHERE id=?').get('historical').supplemental_url,'https://example.test/guide');
    assert.throws(()=>db.prepare('UPDATE learning_missions SET supplemental_url=? WHERE id=?').run('ftp://example.test/guide','historical'),/CHECK constraint failed/);
    db.prepare('UPDATE learning_missions SET supplemental_url=NULL WHERE id=?').run('historical');
    assert.equal(db.prepare('SELECT supplemental_url FROM learning_missions WHERE id=?').get('historical').supplemental_url,null);
  } finally {db.close()}
});
test('fresh schema permits all exact categories, preserves legacy null, rejects invalid values and supports filtered read',()=>{
  const db=setup();
  try{
    db.exec(migration);
    for(let i=0;i<MISSION_CATEGORIES.length;i++) insert(db,'new-'+i,'NEW-'+i,MISSION_CATEGORIES[i]);
    insert(db,'legacy','LEGACY-01');
    assert.throws(()=>insert(db,'bad','BAD-01','Other'),/CHECK constraint failed/);
    assert.throws(()=>db.prepare('UPDATE learning_missions SET category=? WHERE id=?').run('mytime','new-2'),/CHECK constraint failed/);
    assert.deepEqual(db.prepare('SELECT code FROM learning_missions WHERE category=? AND status=? ORDER BY code').all('Staff Training','ACTIVE').map(r=>r.code),['NEW-0']);
    db.prepare('UPDATE learning_missions SET category=? WHERE id=?').run('PINO Afterschool','new-0');
    assert.equal(db.prepare('SELECT category FROM learning_missions WHERE id=?').get('new-0').category,'PINO Afterschool');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM learning_missions WHERE pls_value=30').get().n,4);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM learning_missions WHERE category IS NULL').get().n,1);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{db.close()}
});
