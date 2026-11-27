import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const id = n => '019abf00-1111-7000-8000-' + String(n).padStart(12, '0');
const at = '2026-11-27T06:00:00.000Z';
const after = { schemaVersion: 1, contactName: 'Synthetic QA', consent: { version: 'synthetic-test-v1', acceptedAt: at }, interest: { program: 'AFTERSCHOOL', path: 'little-piner', planSessions: 24 } };
const mytime = { ...after, interest: { program: 'MYTIME', activity: 'piano', favoriteRef: 'qa-piano' } };
const json = JSON.stringify;
function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  for (const file of ['0068_shared_acquisition_lead.sql', '0205_lead_household_acquisition.sql']) {
    db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  }
  db.prepare("INSERT INTO acquisition_leads(id,contact_type,normalized_contact_value,status,created_at,updated_at) VALUES(?,'PHONE','0901234567','ACTIVE',?,?)").run(id(1),at,at);
  db.prepare("INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,status,created_at,updated_at) VALUES(?,?,'PINO_HOUSE','PINO_HOUSE_WEB','OPEN_STUDIO','SUBMITTED',?,?)").run(id(2),id(1),at,at);
  db.exec(readFileSync(new URL('../migrations/0213_acquisition_website_interest.sql', import.meta.url),'utf8'));
  return db;
}
function insert(db,n,metadata,brand='PINO_HOUSE',surface='PINO_HOUSE_WEB',kind='PROGRAM_INTEREST',age=null,provenance='{}') {
  db.prepare("INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,child_age,provenance_json,status,created_at,updated_at,website_interest_json) VALUES(?,?,?,?,?,?,?,'SUBMITTED',?,?,?)").run(id(n),id(1),brand,surface,kind,age,provenance,at,at,metadata);
}
test('PAP2424 additive draft retains legacy and accepts both programs',()=>{
  const db=setup();
  assert.equal(db.prepare('SELECT website_interest_json FROM acquisition_intents WHERE id=?').get(id(2)).website_interest_json,null);
  insert(db,3,json(after)); insert(db,4,json(mytime));
  assert.equal(db.prepare('SELECT count(*) n FROM acquisition_leads').get().n,1);
  assert.equal(db.prepare('SELECT count(*) n FROM acquisition_intents').get().n,3);
  assert.equal(db.prepare('SELECT contact_display_name FROM acquisition_leads').get().contact_display_name,null);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  db.close();
});
test('PAP2424 invalid or cross-source metadata fails closed',()=>{
  const db=setup();
  for (const invalid of ['not json','{}',json({...after,consent:null}),json({...after,contactName:' '}),json({...after,interest:{program:'AFTERSCHOOL',path:'little-piner'}}),json({...after,interest:{...after.interest,planSessions:12}}),json({...mytime,interest:{...mytime.interest,activity:'advice'}}),json({...after,interest:{program:'OPEN_STUDIO'}}),json({...after,contactName:'x'.repeat(2049)}),json({...after,personId:'forbidden'}),json({...after,consent:{...after.consent,actor:'forbidden'}}),json({...after,interest:{...after.interest,centerId:'forbidden'}}),json(after).replace('"schemaVersion":1','"schemaVersion":1,"schemaVersion":1')]) {
    assert.throws(()=>insert(db,3,invalid),/constraint/i);
  }
  assert.throws(()=>insert(db,3,json(after),'PINO_HOUSE','STAFF'),/constraint/i);
  assert.throws(()=>insert(db,3,json(after),'TOPPI','TOPPI_WEB'),/constraint/i);
  assert.throws(()=>insert(db,3,json(after),'PINO_HOUSE','PINO_HOUSE_WEB','OPEN_STUDIO'),/constraint/i);
  assert.throws(()=>insert(db,3,json(after),'PINO_HOUSE','PINO_HOUSE_WEB','PROGRAM_INTEREST',5),/constraint/i);
  assert.throws(()=>insert(db,3,json(after),'PINO_HOUSE','PINO_HOUSE_WEB','PROGRAM_INTEREST',null,'{"centerId":"synthetic"}'),/constraint/i);
  assert.equal(db.prepare('SELECT count(*) n FROM acquisition_intents').get().n,1);
  db.close();
});
test('PAP2424 normal lifecycle preserves metadata and rejected batch rolls back',()=>{
  const db=setup(); insert(db,3,json(after));
  db.prepare("UPDATE acquisition_intents SET status='CONTACTED',contacted_at=?,version=2 WHERE id=?").run(at,id(3));
  assert.equal(db.prepare('SELECT website_interest_json FROM acquisition_intents WHERE id=?').get(id(3)).website_interest_json,json(after));
  assert.throws(()=>db.prepare('UPDATE acquisition_intents SET website_interest_json=? WHERE id=?').run(json(mytime),id(3)),/immutable/i);
  assert.throws(()=>db.prepare('UPDATE acquisition_intents SET website_interest_json=NULL WHERE id=?').run(id(3)),/immutable/i);
  assert.throws(()=>db.prepare('UPDATE acquisition_intents SET website_interest_json=? WHERE id=?').run(json(after),id(2)),/immutable/i);
  db.exec('BEGIN');
  insert(db,4,json(mytime));
  assert.throws(()=>insert(db,5,'{}'),/constraint/i);
  db.exec('ROLLBACK');
  assert.equal(db.prepare('SELECT count(*) n FROM acquisition_intents').get().n,2);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  db.close();
});
