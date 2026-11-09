/** PAP-1668 / Epic PAP-1665 PLT-ATTR — synthetic D1 integration. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {AttributeDefinitionService} from '../src/modules/custom-attributes/application/attribute-definition-service.ts';
import {dispatchFounderAttributeDefinitions} from '../src/transport/founder/founder-attribute-definitions.ts';

const uuid=n=>'019d1000-0001-7000-8000-'+String(n).padStart(12,'0');
const actor=uuid(1),center=uuid(2),otherCenter=uuid(3);
const migration=readFileSync(process.env.PAP1702_MIGRATION_PATH??new URL('../migrations/0174_attribute_engine_v1.sql',import.meta.url),'utf8');

function setup() {
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT NOT NULL);
 CREATE TABLE access_users(id TEXT PRIMARY KEY,status TEXT NOT NULL);
 CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT,role_type TEXT,status TEXT);
 CREATE TABLE access_role_assignments(id TEXT PRIMARY KEY,user_id TEXT,role_id TEXT,status TEXT,scope_type TEXT,scope_id TEXT,effective_from TEXT,effective_until TEXT);`);
 sqlite.prepare("INSERT INTO centers VALUES (?,'active'),(?,'active')").run(center,otherCenter);
 sqlite.prepare("INSERT INTO access_users VALUES (?,'active')").run(actor);
 sqlite.prepare("INSERT INTO access_roles VALUES (?,'founder','system','active')").run(uuid(4));
 sqlite.prepare("INSERT INTO access_role_assignments VALUES (?,?,?,'active','GLOBAL',NULL,'2020-01-01T00:00:00Z',NULL)").run(uuid(5),actor,uuid(4));
 sqlite.exec(migration);
 const db={
  prepare(query) {
   const stmt=sqlite.prepare(query);
   return {bind(...params){return {
    first:async()=>stmt.get(...params)??null,
    all:async()=>({results:stmt.all(...params)}),
    run:async()=>stmt.run(...params)
   }}};
  },
  async batch(statements){
   sqlite.exec('BEGIN');
   try{const result=[];for(const statement of statements)result.push(await statement.run());sqlite.exec('COMMIT');return result;}
   catch(error){sqlite.exec('ROLLBACK');throw error;}
  }
 };
 return {db,sqlite,service:new AttributeDefinitionService(db)};
}
const draft=(key='referral_source',scope='CENTER',centerId=center)=>({
 displayName:'Referral Source',attributeKey:key,entityType:'Student',valueType:'select',
 scope,centerId:scope==='GLOBAL'?null:centerId,required:false,visibility:['HO','BO'],options:['Friend','Web']
});
const proof=(k='a',f='b')=>({idempotencyKeyHash:k.repeat(64),requestFingerprint:f.repeat(64)});
test('Create→readback→list persists DRAFT and one immutable audit',async()=>{
 const {service,sqlite}=setup();
 const {definition,replayed}=await service.create(draft(),actor,proof());
 assert.equal(replayed,false);
 assert.equal(definition.status,'DRAFT');assert.equal(definition.revision,1);
 assert.equal(definition.createdByUserId,actor);assert.equal(definition.centerId,center);
 assert.deepEqual(definition.options,['Friend','Web']);
 assert.equal((await service.get(definition.id)).attributeKey,'referral_source');
 assert.equal((await service.list()).items.length,1);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM attribute_audit_events').get().n,1);
 sqlite.close();
});
test('Same proof is exactly once; changed payload under reused key fails 409',async()=>{
 const {service,sqlite}=setup();
 const first=await service.create(draft(),actor,proof());
 const replay=await service.create(draft(),actor,proof());
 assert.equal(replay.replayed,true);assert.equal(replay.definition.id,first.definition.id);
 await assert.rejects(()=>service.create(draft('changed_key'),actor,proof('a','c')),e=>e.httpStatus===409);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM attribute_definitions').get().n,1);
 sqlite.close();
});
test('GLOBAL and CENTER key collision, inactive/missing Center denied',async()=>{
 const {service,sqlite}=setup();
 await service.create(draft('key_one','GLOBAL'),actor,proof('a','b'));
 await assert.rejects(()=>service.create(draft('key_one'),actor,proof('c','d')),e=>e.httpStatus===409);
 await assert.rejects(()=>service.create(draft('key_two','CENTER',uuid(99)),actor,proof('e','f')),e=>e.httpStatus===404);
 sqlite.close();
});
test('Audit failure rolls back definition insert completely',async()=>{
 const {service,sqlite}=setup();
 sqlite.exec("CREATE TRIGGER deny_attribute_audit BEFORE INSERT ON attribute_audit_events BEGIN SELECT RAISE(ABORT,'AUDIT_FAULT'); END;");
 await assert.rejects(()=>service.create(draft(),actor,proof()),/AUDIT_FAULT/);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM attribute_definitions').get().n,0);
 assert.equal(sqlite.prepare('SELECT count(*) n FROM attribute_audit_events').get().n,0);
 sqlite.close();
});
test('Private Founder dispatch positive read and authenticated non-Founder negative',async()=>{
 const {db,sqlite}=setup();
 const identity={actorType:'founder',subject:actor,email:'test@pino.invalid'};
 const ctx={requestId:'PAP1668',actor:identity};
 const req={method:'GET',path:'custom-attributes/definitions'};
 const positive=await dispatchFounderAttributeDefinitions({DB:db},req,identity,ctx);
 assert.equal(positive.status,200);
 sqlite.prepare("UPDATE access_roles SET role_key='manager'").run();
 await assert.rejects(()=>dispatchFounderAttributeDefinitions({DB:db},req,identity,ctx),e=>e.httpStatus===403);
 sqlite.close();
});
