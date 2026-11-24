/* eslint-disable @typescript-eslint/no-floating-promises, @typescript-eslint/require-await, @typescript-eslint/no-unsafe-member-access -- SQLite integration harness */
import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {PinoriaShopService} from '../src/modules/pinoria/application/pinoria-shop-service';

test('purchase + equip commits, replay stays single-debit, Ward failure rolls back all writes',async()=>{
 const sql=new DatabaseSync(':memory:');
 const variant='019a0000-0000-7000-8000-000000000001',character='019a0000-0000-7000-8000-000000000002',user='019a0000-0000-7000-8000-000000000003',student='019a0000-0000-7000-8000-000000000004',person='019a0000-0000-7000-8000-000000000005';
 sql.exec(`CREATE TABLE pinoria_wearable_items(id TEXT PRIMARY KEY,status TEXT,slot TEXT,rarity TEXT);
 CREATE TABLE pinoria_wearable_variants(id TEXT PRIMARY KEY,wearable_id TEXT,status TEXT,metadata_json TEXT);
 CREATE TABLE access_users(id TEXT PRIMARY KEY);
 CREATE TABLE persons(id TEXT PRIMARY KEY,full_name TEXT,gender TEXT,mobile TEXT,birth_year INTEGER,birth_month INTEGER,birth_day INTEGER,birth_precision TEXT,created_at TEXT,updated_at TEXT,version INTEGER);
 CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT,source_registration_id TEXT,created_at TEXT,updated_at TEXT,version INTEGER);
 CREATE TABLE person_student_profile_links(student_profile_id TEXT,person_id TEXT,link_source TEXT,created_at TEXT);
 CREATE VIEW student_profile_identity_view AS SELECT s.id,p.id AS person_id,p.version AS person_version,p.full_name AS display_name,p.gender,p.mobile,p.birth_year,p.birth_month,p.birth_day,p.birth_precision,s.status,s.source_registration_id,s.created_at,s.updated_at,s.version FROM student_profiles s JOIN person_student_profile_links link ON link.student_profile_id=s.id JOIN persons p ON p.id=link.person_id;
 CREATE TABLE student_visits(id TEXT PRIMARY KEY,student_profile_id TEXT,center_id TEXT,checked_out_at TEXT);
 CREATE TABLE pinoria_characters(id TEXT PRIMARY KEY,student_profile_id TEXT,pinoria_self_id TEXT);
 CREATE TABLE pinoria_character_loadouts(character_id TEXT PRIMARY KEY,student_profile_id TEXT,pinoria_self_id TEXT,last_command_key_hash TEXT,version INTEGER,created_at TEXT,updated_at TEXT);
 CREATE TABLE pinoria_character_loadout_slots(character_id TEXT,slot TEXT,variant_id TEXT,loadout_version INTEGER);
 CREATE TABLE pinoria_house_projection_stream(center_id TEXT,stream_kind TEXT,house_event_id TEXT,student_profile_id TEXT,visit_id TEXT,character_id TEXT,occurred_at TEXT,payload_json TEXT,created_at TEXT);
 CREATE TABLE command_receipts(id TEXT,command_scope TEXT,idempotency_key_hash TEXT,request_fingerprint TEXT,subject_id TEXT,result_json TEXT,completed_at TEXT);
 CREATE TABLE pinoria_student_wearable_variants(student_profile_id TEXT,variant_id TEXT);
 CREATE TABLE pinoria_manual_wearable_variant_grants(student_profile_id TEXT,variant_id TEXT);
 CREATE TABLE pinoria_wearable_variant_revocations(student_profile_id TEXT,variant_id TEXT);
 CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT,schema_version INTEGER);`);
 sql.exec(readFileSync(new URL('../migrations/0138_pinoria_quick_choice_shop.sql',import.meta.url),'utf8'));
 sql.prepare("INSERT INTO pinoria_wearable_items VALUES(?,'ACTIVE','FACE','COMMON')").run('wearable');
 sql.prepare("INSERT INTO pinoria_wearable_variants VALUES(?,'wearable','ACTIVE','{}')").run(variant);
 sql.prepare('INSERT INTO access_users VALUES(?)').run(user);
 sql.prepare("INSERT INTO persons(id,full_name,birth_precision,created_at,updated_at,version) VALUES(?,'Shop Test Learner','UNKNOWN','now','now',1)").run(person);
 sql.prepare("INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES(?,'ACTIVE',NULL,'now','now',1)").run(student);
 sql.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING','now')").run(student,person);
 sql.prepare('INSERT INTO student_visits VALUES(?,?,?,NULL)').run('visit',student,'center');
 sql.prepare('INSERT INTO pinoria_characters VALUES(?,?,NULL)').run(character,student);
 sql.prepare('INSERT INTO command_receipts VALUES(?,?,?,?,?,?,?)').run('toppi','pinoria.pls.toppi_practice.v1','t','f',student,'{"amount":100}','now');
 sql.prepare("INSERT INTO pinoria_shop_offers VALUES('offer',?,80,1,'ACTIVE','now',?)").run(variant,user);
 type Stmt={sql:string;values:unknown[]};
 const db={prepare:(query:string)=>({bind:(...values:unknown[])=>({sql:query,values,first:async()=>sql.prepare(query).get(...values as (string|number|null)[])??null,all:async()=>({results:sql.prepare(query).all(...values as (string|number|null)[])})})}),batch:async(statements:Stmt[])=>{
 sql.exec('BEGIN IMMEDIATE');try{const out=statements.map(s=>{const r=sql.prepare(s.sql).run(...s.values as (string|number|null)[]);return {success:true,meta:{changes:Number(r.changes)}};});sql.exec('COMMIT');return out;}catch(e){sql.exec('ROLLBACK');throw e;}
 }} as unknown as D1Database;
 const svc=new PinoriaShopService(db,async()=>true);
 const ctx={requestId:'request' as never,environment:'development' as const,actor:{actorType:'user' as const,actorId:user as never,subject:'test'}};
 const slots={'HEAD/HAIR':null,FACE:variant,HEADWEAR:null,OUTFIT:null,BACK:null,AURA_BACK:null,AURA_GROUND:null,PATH_MARK:null} as never;
 const input={studentProfileId:student as never,offerId:'offer',expectedOfferVersion:1,expectedPricePls:80,idempotencyKeyHash:'a'.repeat(64),requestFingerprint:'b'.repeat(64),equip:{expectedVersion:0,slots}};
 try{
  sql.exec("CREATE TRIGGER reject_equip BEFORE INSERT ON pinoria_character_loadout_slots BEGIN SELECT RAISE(ABORT, 'WARD_EQUIP_REJECTED'); END;");
  await assert.rejects(svc.purchase(ctx,input),/WARD_EQUIP_REJECTED/);
  assert.equal(sql.prepare('SELECT count(*) n FROM pinoria_shop_purchases').get()!.n,0);
  assert.equal(sql.prepare('SELECT count(*) n FROM pinoria_character_loadouts').get()!.n,0);
  assert.equal(sql.prepare('SELECT count(*) n FROM audit_events').get()!.n,0);
  sql.exec('DROP TRIGGER reject_equip');
  const purchased=await svc.purchase(ctx,input);
  assert.equal(purchased.replayed,false);
  assert.equal(sql.prepare('SELECT count(*) n FROM pinoria_shop_purchases').get()!.n,1);
  assert.equal(sql.prepare('SELECT version FROM pinoria_character_loadouts').get()!.version,1);
  assert.equal(sql.prepare('SELECT variant_id FROM pinoria_character_loadout_slots').get()!.variant_id,variant);
  assert.equal(sql.prepare('SELECT count(*) n FROM pinoria_house_projection_stream').get()!.n,1);
  const replay=await svc.purchase(ctx,input);assert.equal(replay.replayed,true);assert.equal(replay.purchaseId,purchased.purchaseId);
  assert.equal(sql.prepare('SELECT count(*) n FROM pinoria_shop_purchases').get()!.n,1);
  assert.equal(sql.prepare('SELECT count(*) n FROM audit_events').get()!.n,2);
 }finally{sql.close();}
});
