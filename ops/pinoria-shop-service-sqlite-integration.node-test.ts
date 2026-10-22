/* eslint-disable @typescript-eslint/no-floating-promises, @typescript-eslint/require-await, @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- local SQLite/D1 adapter and Node test harness */
import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {PinoriaShopService} from '../src/modules/pinoria/application/pinoria-shop-service';

test('PinoriaShopService commits real SQLite purchase and canonical audit atomically',async()=>{
 const sql=new DatabaseSync(':memory:');
 sql.exec(`CREATE TABLE pinoria_wearable_items(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE pinoria_wearable_variants(id TEXT PRIMARY KEY,wearable_id TEXT,status TEXT);
 CREATE TABLE access_users(id TEXT PRIMARY KEY);
 CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE student_visits(id TEXT PRIMARY KEY,student_profile_id TEXT,checked_out_at TEXT);
 CREATE TABLE command_receipts(command_scope TEXT,subject_id TEXT,result_json TEXT);
 CREATE TABLE pinoria_student_wearable_variants(student_profile_id TEXT,variant_id TEXT);
 CREATE TABLE pinoria_manual_wearable_variant_grants(student_profile_id TEXT,variant_id TEXT);
 CREATE TABLE pinoria_wearable_variant_revocations(student_profile_id TEXT,variant_id TEXT);
 CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT,schema_version INTEGER);`);
 sql.exec(readFileSync(new URL('../migrations/0138_pinoria_quick_choice_shop.sql',import.meta.url),'utf8'));
 sql.exec(`INSERT INTO pinoria_wearable_items VALUES('w1','ACTIVE'); INSERT INTO pinoria_wearable_variants VALUES('v1','w1','ACTIVE'); INSERT INTO access_users VALUES('user'); INSERT INTO student_profiles VALUES('learner','ACTIVE'); INSERT INTO student_visits VALUES('visit','learner',NULL); INSERT INTO command_receipts VALUES('pinoria.pls.toppi_practice.v1','learner','{"amount":100}'); INSERT INTO pinoria_shop_offers VALUES('offer','v1',80,1,'ACTIVE','now','user');`);
 type Stmt={sql:string;values:unknown[]};
 const prepare=(query:string)=>({bind:(...values:unknown[])=>({sql:query,values,
  first:async()=>sql.prepare(query).get(...values as (string|number|null)[])??null,
 })});
 const db={prepare,batch:async(statements:Stmt[])=>{
  sql.exec('BEGIN IMMEDIATE');
  try {const results=statements.map(stmt=>{const info=sql.prepare(stmt.sql).run(...stmt.values as (string|number|null)[]);return {success:true,meta:{changes:Number(info.changes)}};});sql.exec('COMMIT');return results;}
  catch(error){sql.exec('ROLLBACK');throw error;}
 }} as unknown as D1Database;
 const svc=new PinoriaShopService(db,async()=>true);
 const ctx={requestId:'request' as never,environment:'development' as const,actor:{actorType:'user' as const,actorId:'user' as never,subject:'test'}};
 const input={studentProfileId:'learner' as never,offerId:'offer',expectedOfferVersion:1,expectedPricePls:80,idempotencyKeyHash:'a'.repeat(64),requestFingerprint:'b'.repeat(64)};
 try {
  sql.exec("CREATE TRIGGER fail_shop_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'AUDIT_REJECTED'); END;");
  await assert.rejects(svc.purchase(ctx,input),/AUDIT_REJECTED/);
  assert.equal(sql.prepare('SELECT count(*) n FROM pinoria_shop_purchases').get()!.n,0);
  assert.equal(sql.prepare('SELECT count(*) n FROM audit_events').get()!.n,0);
  sql.exec('DROP TRIGGER fail_shop_audit');
  const contenders=await Promise.allSettled([svc.purchase(ctx,input),svc.purchase(ctx,input)]);
  assert.equal(contenders.filter(result=>result.status==='fulfilled').length,2);
  const purchases=contenders.map(result=>result.status==='fulfilled'?result.value:null).filter(result=>result!==null);
  assert.equal(purchases.filter(result=>!result.replayed).length,1);
  assert.equal(purchases.filter(result=>result.replayed).length,1);
  assert.equal(purchases[0]!.purchaseId,purchases[1]!.purchaseId);
  const purchased=purchases.find(result=>!result.replayed)!;
  assert.equal(purchased.replayed,false);
  assert.equal(sql.prepare('SELECT id FROM pinoria_shop_purchases').get()!.id,purchased.purchaseId);
  const audit=sql.prepare('SELECT subject_id,payload_json FROM audit_events').get()!;
  assert.equal(audit.subject_id,'learner');
  assert.equal(JSON.parse(audit.payload_json as string).purchaseId,purchased.purchaseId);
  const [racedA,racedB]=await Promise.all([svc.purchase(ctx,input),svc.purchase(ctx,input)]);
  assert.equal(racedA.replayed,true);
  assert.equal(racedB.replayed,true);
  assert.equal(racedA.purchaseId,purchased.purchaseId);
  assert.equal(racedB.purchaseId,purchased.purchaseId);
  const replay=await svc.purchase(ctx,input);
  assert.equal(replay.replayed,true);
  assert.equal(sql.prepare('SELECT count(*) n FROM pinoria_shop_purchases').get()!.n,1);
  assert.equal(sql.prepare('SELECT count(*) n FROM audit_events').get()!.n,1);
 } finally{sql.close();}
});
