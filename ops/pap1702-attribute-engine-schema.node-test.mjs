import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const matches=fs.readdirSync(path.join(root,'migrations')).filter(n=>/^0\d{3}_attribute_engine_v1\.sql$/.test(n));
if(matches.length!==1||matches[0]!=='0174_attribute_engine_v1.sql')throw Error('PAP1702_JIT_MIGRATION_0174_REQUIRED');
const filepath=path.join(root,'migrations',matches[0]);
if(!filepath)throw Error('PAP1702_MIGRATION_FILE_NOT_FOUND');
const sql=fs.readFileSync(filepath,'utf8');
const uuid=n=>'019d1000-0001-7000-8000-'+String(n).padStart(12,'0');
const centerA=uuid(1),centerB=uuid(2),actor=uuid(3),at='2026-11-08T00:00:00Z';
function setup(){
 const db=new DatabaseSync(':memory:');
 db.exec('PRAGMA foreign_keys=ON; CREATE TABLE centers(id TEXT PRIMARY KEY); CREATE TABLE access_users(id TEXT PRIMARY KEY)');
 db.prepare('INSERT INTO centers(id) VALUES(?),(?)').run(centerA,centerB);
 db.prepare('INSERT INTO access_users(id) VALUES(?)').run(actor);
 db.exec(sql);return db;
}
function def(db,{id=uuid(10),key='referral_source',center=centerA,scope='CENTER',type='select',entity='Student',status='DRAFT'}={}){
 return db.prepare('INSERT INTO attribute_definitions(id,display_name,attribute_key,entity_type,value_type,scope,center_id,status,required,visibility_json,options_json,version,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
 .run(id,'Referral Source',key,entity,type,scope,scope==='GLOBAL'?null:center,status,0,'["BO"]',type==='select'||type==='multiselect'?'["Friend","Web"]':'[]',1,at,at,actor,actor);
}
function value(db,{id=uuid(20),defId=uuid(10),center=centerA,entity='Student',json='"Friend"'}={}){
 return db.prepare('INSERT INTO entity_attribute_values(id,definition_id,entity_type,entity_id,center_id,value_json,version,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
 .run(id,defId,entity,uuid(21),center,json,1,at,at,actor,actor);
}
test('PAP-1702 three generic sidecar tables are installed without native table changes',()=>{
 const d=setup();
 assert.deepEqual(d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%attribute%' ORDER BY name").all().map(x=>x.name),
 ['attribute_audit_events','attribute_definitions','entity_attribute_values']);
 assert.ok(d.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='trigger' AND name LIKE '%attribute%'").get().n>=9);
 d.close();
});
test('PAP-1702 cross-scope GLOBAL key exclusivity and CENTER isolation',()=>{
 const d=setup();
 def(d);def(d,{id:uuid(11),center:centerB});
 assert.throws(()=>def(d,{id:uuid(12),scope:'GLOBAL'}),/ATTRIBUTE_SCOPE_KEY_CONFLICT/);
 assert.throws(()=>def(d,{id:uuid(12)}),/ATTRIBUTE_SCOPE_KEY_CONFLICT/);
 def(d,{id:uuid(13),scope:'GLOBAL',key:'track'});
 assert.throws(()=>def(d,{id:uuid(14),key:'track'}),/ATTRIBUTE_SCOPE_KEY_CONFLICT/);
 def(d,{id:uuid(15),scope:'GLOBAL',entity:'Parent'});
 d.close();
});
test('PAP-1702 definition immutability and version guards',()=>{
 const d=setup();def(d);
 assert.throws(()=>d.prepare('UPDATE attribute_definitions SET attribute_key=?,version=2').run('new_key'),/IMMUTABLE/);
 assert.throws(()=>d.prepare('UPDATE attribute_definitions SET display_name=?').run('Good'),/VERSION/);
 d.prepare('UPDATE attribute_definitions SET display_name=?,version=2').run('Good');
 assert.throws(()=>d.exec('DELETE FROM attribute_definitions'),/DELETE_FORBIDDEN/);
 d.close();
});
test('PAP-1702 lifecycle, scope, type, CAS and unique values fail closed',()=>{
 const d=setup();def(d);
 assert.throws(()=>value(d),/ATTRIBUTE_VALUE_SCOPE_TYPE_OR_STATE_INVALID/);
 d.prepare('UPDATE attribute_definitions SET status=?,version=2').run('PILOT');
 assert.throws(()=>value(d,{center:centerB}),/ATTRIBUTE_VALUE_SCOPE_TYPE_OR_STATE_INVALID/);
 assert.throws(()=>value(d,{json:'"Unknown"'}),/ATTRIBUTE_VALUE_SCOPE_TYPE_OR_STATE_INVALID/);
 assert.throws(()=>value(d,{json:'3'}),/ATTRIBUTE_VALUE_SCOPE_TYPE_OR_STATE_INVALID/);
 value(d);
 assert.throws(()=>value(d,{id:uuid(22)}),/UNIQUE constraint/);
 assert.throws(()=>d.prepare('UPDATE entity_attribute_values SET value_json=?').run('"Web"'),/VERSION/);
 d.prepare('UPDATE entity_attribute_values SET value_json=?,version=2').run('"Web"');
 assert.throws(()=>d.exec('DELETE FROM entity_attribute_values'),/DELETE_FORBIDDEN/);
 d.close();
});
test('PAP-1702 FK and audit append-only',()=>{
 const d=setup();
 assert.throws(()=>def(d,{center:uuid(99)}),/FOREIGN KEY constraint/);
 def(d);
 assert.throws(()=>d.prepare('UPDATE attribute_definitions SET center_id=?,version=2').run(centerB),/IMMUTABLE/);
 d.prepare('INSERT INTO attribute_audit_events (id,definition_id,action,resulting_version,actor_user_id,payload_json,occurred_at) VALUES(?,?,?,?,?,?,?)')
 .run(uuid(30),uuid(10),'DEFINITION_CREATED',1,actor,'{}',at);
 assert.throws(()=>d.prepare('UPDATE attribute_audit_events SET payload_json=?').run('{}'),/AUDIT_IMMUTABLE/);
 assert.throws(()=>d.exec('DELETE FROM attribute_audit_events'),/AUDIT_DELETE_FORBIDDEN/);
 d.close();
});
test('PAP-1702 value type matrix protects scalar/select/multiselect',()=>{
 const d=setup();
 def(d,{id:uuid(41),key:'text_goal',type:'text',status:'ACTIVE'});
 assert.throws(()=>value(d,{id:uuid(51),defId:uuid(41),json:'12'}),/TYPE_OR_STATE/);
 value(d,{id:uuid(51),defId:uuid(41),json:'"Hello"'});
 def(d,{id:uuid(42),key:'number_goal',type:'number',status:'ACTIVE'});
 value(d,{id:uuid(52),defId:uuid(42),json:'12'});
 def(d,{id:uuid(43),key:'tag_select',type:'multiselect',status:'ACTIVE'});
 value(d,{id:uuid(53),defId:uuid(43),json:'["Friend","Web"]'});
 assert.throws(()=>d.prepare('UPDATE entity_attribute_values SET value_json=?,version=2 WHERE id=?').run('["Unknown"]',uuid(53)),/TYPE_OR_STATE/);
 def(d,{id:uuid(44),key:'json_goal',type:'json',status:'ACTIVE'});
 value(d,{id:uuid(54),defId:uuid(44),json:'{"some":"json"}'});
 d.close();
});

test('PAP-1702 CREATE replay key is unique per actor and survives atomic rollback',()=>{
 const d=setup();def(d);
 const insert=d.prepare('INSERT INTO attribute_audit_events (id,definition_id,action,resulting_version,actor_user_id,payload_json,occurred_at) VALUES(?,?,?,?,?,?,?)');
 const payload=JSON.stringify({idempotencyKeyHash:'x'.repeat(64),requestFingerprint:'y'.repeat(64)});
 insert.run(uuid(30),uuid(10),'DEFINITION_CREATED',1,actor,payload,at);
 assert.throws(()=>insert.run(uuid(31),uuid(10),'DEFINITION_CREATED',1,actor,payload,at),/UNIQUE constraint/);
 d.exec('BEGIN');
 def(d,{id:uuid(11),key:'second_key'});
 assert.throws(()=>insert.run(uuid(32),uuid(11),'DEFINITION_CREATED',1,actor,payload,at),/UNIQUE constraint/);
 d.exec('ROLLBACK');
 assert.equal(d.prepare('SELECT count(*) n FROM attribute_definitions WHERE id=?').get(uuid(11)).n,0);
 assert.equal(d.prepare('SELECT count(*) n FROM attribute_audit_events').get().n,1);
 d.close();
});
