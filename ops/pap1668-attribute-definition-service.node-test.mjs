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
 let batchQueue=Promise.resolve();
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
   // PAP-1904: one SQLite connection must serialize D1 batch transactions.
   // Multiple asynchronous simulated requests cannot issue nested BEGIN.
   const task=async()=>{
    sqlite.exec('BEGIN');
    try{const result=[];for(const statement of statements)result.push(await statement.run());sqlite.exec('COMMIT');return result;}
    catch(error){sqlite.exec('ROLLBACK');throw error;}
   };
   const done=batchQueue.then(task,task);
   batchQueue=done.catch(()=>{});
   return done;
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


/** PAP-1840 / Epic PAP-1665 PLT-ATTR FSG3: server-owned directory paging/query contract. */
test('PAP-1840 FSG3: stable server paging, truthful filtered total and sort',async()=>{
 const {service,sqlite}=setup();
 for(const [i,key] of ['apple_first','banana_second','carrot_third','delta_fourth','echo_fifth'].entries())
  await service.create(draft(key,'GLOBAL'),actor,proof(String.fromCharCode(97+i),'b'));
 const first=await service.list(2,0,{sort:'attributeKey',order:'asc'});
 assert.equal(first.total,5);
 assert.deepEqual(first.items.map(x=>x.attributeKey),['apple_first','banana_second']);
 const second=await service.list(2,2,{sort:'attributeKey',order:'asc'});
 assert.equal(second.total,5);
 assert.deepEqual(second.items.map(x=>x.attributeKey),['carrot_third','delta_fourth']);
 const tail=await service.list(2,20,{sort:'attributeKey',order:'asc'});
 assert.equal(tail.total,5);
 assert.equal(tail.items.length,0);
 assert.deepEqual((await service.list(5,0,{sort:'attributeKey',order:'desc'})).items.map(x=>x.attributeKey),
  ['echo_fifth','delta_fourth','carrot_third','banana_second','apple_first']);
 assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM attribute_audit_events').get().n,5);
 sqlite.close();
});
test('PAP-1840 FSG3: Center selection includes GLOBAL or same active Center only; type/status/scope filters use identical total',async()=>{
 const {service,sqlite}=setup();
 await service.create(draft('global_one','GLOBAL'),actor,proof('a','b'));
 await service.create(draft('center_one','CENTER',center),actor,proof('c','d'));
 await service.create(draft('center_two','CENTER',otherCenter),actor,proof('e','f'));
 const a=await service.list(50,0,{centerId:center,sort:'attributeKey',order:'asc'});
 assert.equal(a.total,2);assert.deepEqual(a.items.map(x=>x.attributeKey),['center_one','global_one']);
 const scoped=await service.list(50,0,{centerId:center,scope:'CENTER'});
 assert.equal(scoped.total,1);assert.equal(scoped.items[0]?.attributeKey,'center_one');
 const other=await service.list(50,0,{centerId:otherCenter,scope:'CENTER'});
 assert.equal(other.total,1);assert.equal(other.items[0]?.attributeKey,'center_two');
 const globals=await service.list(50,0,{centerId:center,scope:'GLOBAL'});
 assert.equal(globals.total,1);assert.equal(globals.items[0]?.attributeKey,'global_one');
 assert.equal((await service.list(50,0,{centerId:center,status:'ACTIVE'})).total,0);
 assert.equal((await service.list(50,0,{centerId:center,entityType:'Parent'})).total,0);
 await assert.rejects(()=>service.list(50,0,{centerId:uuid(999)}),e=>e.httpStatus===404);
 sqlite.close();
});
test('PAP-1840 FSG3: literal search is bound, not SQL wildcard or injection, total matches same filter',async()=>{
 const {service,sqlite}=setup();
 await service.create(draft('first_keyword','GLOBAL'),actor,proof('a','b'));
 await service.create(draft('second_other','GLOBAL'),actor,proof('c','d'));
 const matching=await service.list(20,0,{search:'KEYWORD'});
 assert.equal(matching.total,1);assert.equal(matching.items[0]?.attributeKey,'first_keyword');
 const injected=await service.list(20,0,{search:"%' OR 1=1 --"});
 assert.equal(injected.total,0);assert.equal(injected.items.length,0);
 const underscore=await service.list(20,0,{search:'first_'});
 assert.equal(underscore.total,1);
 sqlite.close();
});
test('PAP-1840 FSG3: Founder transport accepts bounded filters; denies unsupported or duplicate query, invalid sort, foreign Center',async()=>{
 const {db,sqlite,service}=setup();
 await service.create(draft('first_keyword','GLOBAL'),actor,proof('a','b'));
 const identity={actorType:'founder',subject:actor,email:'synthetic@pino.invalid'};
 const ctx={requestId:'PAP1840',actor:identity};
 const get=path=>dispatchFounderAttributeDefinitions({DB:db},{method:'GET',path},identity,ctx);
 const response=await get('custom-attributes/definitions?limit=1&offset=0&search=first&sort=attributeKey&order=asc&scope=GLOBAL&entityType=Student&status=DRAFT');
 assert.equal(response.status,200);assert.equal(response.body.data.total,1);
 assert.equal(response.body.data.items[0].attributeKey,'first_keyword');
 for(const path of [
  'custom-attributes/definitions?limit=10&limit=20',
  'custom-attributes/definitions?sort=id%3BDROP%20TABLE',
  'custom-attributes/definitions?status=SECURE',
  'custom-attributes/definitions?search=%00',
  'custom-attributes/definitions?evil=true'
 ]) await assert.rejects(()=>get(path),e=>e.httpStatus===400);
 await assert.rejects(()=>get('custom-attributes/definitions?centerId='+uuid(99)),e=>e.httpStatus===404);
 sqlite.prepare("UPDATE access_roles SET role_key='manager'").run();
 await assert.rejects(()=>get('custom-attributes/definitions?search=first'),e=>e.httpStatus===403);
 sqlite.close();
});

/** PAP-1873 / PLT-ATTR FSG4: immutable Definition history read must redact replay evidence. */
test('PAP-1873 FSG4: Founder History is bounded, ordered, read-only, no PII/replay payload',async()=>{
 const {service,sqlite}=setup();
 const a=await service.create(draft('history_one','GLOBAL'),actor,proof('a','b'));
 const b=await service.create(draft('history_two','CENTER',center),actor,proof('c','d'));
 const result=await service.history(a.definition.id,10,0);
 assert.equal(result.total,1);assert.equal(result.items.length,1);
 assert.deepEqual(Object.keys(result.items[0]).sort(),['action','actorName','occurredAt','revision'].sort());
 assert.equal(result.items[0].action,'DEFINITION_CREATED');
 assert.equal(result.items[0].revision,1);assert.equal(result.items[0].actorName,null);
 assert.equal(JSON.stringify(result).includes('idempotencyKeyHash'),false);
 assert.equal(JSON.stringify(result).includes(actor),false);
 const page=await service.history(a.definition.id,1,1);
 assert.equal(page.total,1);assert.equal(page.items.length,0);
 assert.equal((await service.history(b.definition.id)).total,1);
 for(const invalid of [[0,0],[51,0],[1,-1],[1,10001],[1,1.1]])
  await assert.rejects(()=>service.history(a.definition.id,...invalid),e=>e.httpStatus===400);
 await assert.rejects(()=>service.history(uuid(8999)),e=>e.httpStatus===404);
 assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM attribute_audit_events').get().n,2);
 sqlite.close();
});
test('PAP-1873 FSG4: real Founder transport History strict query, GET only, Manager denied',async()=>{
 const {db,sqlite,service}=setup();
 const {definition}=await service.create(draft('history_one','GLOBAL'),actor,proof());
 const identity={actorType:'founder',subject:actor,email:'synthetic@pino.invalid'};
 const ctx={requestId:'PAP1873',actor:identity};
 const path='custom-attributes/definitions/'+definition.id+'/history';
 const send=(route,method='GET')=>dispatchFounderAttributeDefinitions({DB:db},{method,path:route},identity,ctx);
 const ok=await send(path+'?limit=1&offset=0');
 assert.equal(ok.status,200);assert.equal(ok.body.data.total,1);
 for(const suffix of ['?limit=1&limit=2','?page=1','?offset=-1','?limit=51'])
  await assert.rejects(()=>send(path+suffix),e=>e.httpStatus===400);
 await assert.rejects(()=>send(path,'POST'),e=>e.httpStatus===405);
 await assert.rejects(()=>send('custom-attributes/definitions/'+uuid(8999)+'/history'),e=>e.httpStatus===404);
 sqlite.prepare("UPDATE access_roles SET role_key='manager'").run();
 await assert.rejects(()=>send(path),e=>e.httpStatus===403);
 sqlite.close();
});

// PAP-1904 / PAP-1665 PLT-ATTR FSG5-A — Founder metadata-only PATCH under CAS/audit.
test('PAP-1904 Founder PATCH one metadata field persists exactly one immutable event',async()=>{
 const {db,sqlite,service}=setup();
 const first=(await service.create(draft(),actor,proof())).definition;
 const identity={actorType:'founder',subject:actor,email:'founder@pino.invalid'};
 const ctx={requestId:'PAP1904',actor:identity};
 const body={selectedCenterId:center,expectedRevision:1,displayName:'Referral Channel'};
 const updated=await dispatchFounderAttributeDefinitions({DB:db},{
  method:'PATCH',path:'custom-attributes/definitions/'+first.id,body
 },identity,ctx);
 assert.equal(updated.status,200);
 assert.equal(updated.body.data.displayName,'Referral Channel');
 assert.equal(updated.body.data.revision,2);
 assert.equal(updated.body.data.updatedByUserId,actor);
 const readback=await service.get(first.id);
 assert.equal(readback.displayName,'Referral Channel');
 assert.equal(readback.attributeKey,first.attributeKey);
 assert.equal(readback.status,'DRAFT');
 const history=await service.history(first.id);
 assert.deepEqual(history.items.map(x=>x.action),['DEFINITION_UPDATED','DEFINITION_CREATED']);
 assert.deepEqual(history.items.map(x=>x.revision),[2,1]);
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM attribute_audit_events WHERE action='DEFINITION_UPDATED'").get().n,1);
 sqlite.close();
});
test('PAP-1904 CAS stale replay returns 409, audit and version remain unchanged',async()=>{
 const {db,sqlite,service}=setup();const first=(await service.create(draft(),actor,proof())).definition;
 const identity={actorType:'founder',subject:actor};const ctx={requestId:'PAP1904',actor:identity};
 const patch=body=>dispatchFounderAttributeDefinitions({DB:db},{
  method:'PATCH',path:'custom-attributes/definitions/'+first.id,body
 },identity,ctx);
 await patch({selectedCenterId:center,expectedRevision:1,required:true});
 await assert.rejects(()=>patch({selectedCenterId:center,expectedRevision:1,required:false}),e=>e.httpStatus===409);
 assert.equal((await service.get(first.id)).required,true);
 assert.equal((await service.get(first.id)).revision,2);
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM attribute_audit_events WHERE action='DEFINITION_UPDATED'").get().n,1);
 sqlite.close();
});
test('PAP-1904 reject immutable identity, lifecycle, mass fields and invalid values',async()=>{
 const {db,sqlite,service}=setup();const first=(await service.create(draft(),actor,proof())).definition;
 const identity={actorType:'founder',subject:actor};const ctx={requestId:'PAP1904',actor:identity};
 const patch=body=>dispatchFounderAttributeDefinitions({DB:db},{
  method:'PATCH',path:'custom-attributes/definitions/'+first.id,body
 },identity,ctx);
 for(const changes of [
  {attributeKey:'corrupted'}, {status:'ACTIVE'}, {lifecycleState:'ACTIVE'},
  {options:['Friend'],required:true}, {required:'true'},
  {visibility:['BO','BO']}, {options:[]}, {displayName:''}
 ]) await assert.rejects(()=>patch({selectedCenterId:center,expectedRevision:1,...changes}),e=>[400,422].includes(e.httpStatus));
 assert.equal((await service.get(first.id)).revision,1);
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM attribute_audit_events").get().n,1);
 sqlite.close();
});
test('PAP-1904 selected Center and Founder role effective ACL fail closed',async()=>{
 const {db,sqlite,service}=setup();const first=(await service.create(draft(),actor,proof())).definition;
 const identity={actorType:'founder',subject:actor};const ctx={requestId:'PAP1904',actor:identity};
 const patch=body=>dispatchFounderAttributeDefinitions({DB:db},{
  method:'PATCH',path:'custom-attributes/definitions/'+first.id,body
 },identity,ctx);
 await assert.rejects(()=>patch({selectedCenterId:otherCenter,expectedRevision:1,displayName:'Bad Center'}),e=>e.httpStatus===403);
 await assert.rejects(()=>patch({selectedCenterId:uuid(999),expectedRevision:1,displayName:'Missing Center'}),e=>e.httpStatus===404);
 sqlite.prepare("UPDATE access_roles SET role_key='manager'").run();
 await assert.rejects(()=>patch({selectedCenterId:center,expectedRevision:1,displayName:'Bad Role'}),e=>e.httpStatus===403);
 assert.equal((await service.get(first.id)).revision,1);
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM attribute_audit_events").get().n,1);
 sqlite.close();
});
test('PAP-1904 audit fault rolls back PATCH with no partial write',async()=>{
 const {db,sqlite,service}=setup();const first=(await service.create(draft(),actor,proof())).definition;
 sqlite.exec("CREATE TRIGGER deny_attribute_update_audit BEFORE INSERT ON attribute_audit_events WHEN NEW.action='DEFINITION_UPDATED' BEGIN SELECT RAISE(ABORT,'AUDIT_FAULT'); END;");
 const identity={actorType:'founder',subject:actor};const ctx={requestId:'PAP1904',actor:identity};
 await assert.rejects(()=>dispatchFounderAttributeDefinitions({DB:db},{
  method:'PATCH',path:'custom-attributes/definitions/'+first.id,
  body:{selectedCenterId:center,expectedRevision:1,displayName:'Bad Commit'}
 },identity,ctx),/AUDIT_FAULT/);
 assert.equal((await service.get(first.id)).revision,1);
 assert.equal((await service.get(first.id)).displayName,'Referral Source');
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM attribute_audit_events").get().n,1);
 sqlite.close();
});test('PAP-1904 concurrent same revision: exactly one update and one immutable audit',async()=>{
 const {db,sqlite,service}=setup();
 const {definition}=await service.create(draft(),actor,proof());
 const identity={actorType:'founder',subject:actor};
 const ctx={requestId:'PAP1904',actor:identity};
 const patch=displayName=>dispatchFounderAttributeDefinitions({DB:db},{
  method:'PATCH',path:'custom-attributes/definitions/'+definition.id,
  body:{selectedCenterId:center,expectedRevision:1,displayName}
 },identity,ctx);
 const outcomes=await Promise.allSettled([patch('Concurrent A'),patch('Concurrent B')]);
 assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(outcomes.filter(x=>x.status==='rejected'&&x.reason.httpStatus===409).length,1);
 assert.equal((await service.get(definition.id)).revision,2);
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM attribute_audit_events WHERE action='DEFINITION_UPDATED'").get().n,1);
 sqlite.close();
});
test('PAP-1904 DRAFT-only protection refuses ACTIVE metadata and keeps history unchanged',async()=>{
 const {db,sqlite,service}=setup();
 const {definition}=await service.create(draft(),actor,proof());
 sqlite.prepare("UPDATE attribute_definitions SET status='ACTIVE',version=2 WHERE id=?").run(definition.id);
 const identity={actorType:'founder',subject:actor};
 await assert.rejects(()=>dispatchFounderAttributeDefinitions({DB:db},{
  method:'PATCH',path:'custom-attributes/definitions/'+definition.id,
  body:{selectedCenterId:center,expectedRevision:2,required:true}
 },identity,{requestId:'PAP1904',actor:identity}),e=>e.httpStatus===409);
 assert.equal((await service.get(definition.id)).status,'ACTIVE');
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM attribute_audit_events").get().n,1);
 sqlite.close();
});
test('PAP-1904 select options, GLOBAL null Center, history write and PUT denied',async()=>{
 const {db,sqlite,service}=setup();
 const {definition}=await service.create(draft('global_select','GLOBAL'),actor,proof());
 const identity={actorType:'founder',subject:actor};const ctx={requestId:'PAP1904',actor:identity};
 const at=method=>dispatchFounderAttributeDefinitions({DB:db},{method,
  path:'custom-attributes/definitions/'+definition.id,
  body:{selectedCenterId:null,expectedRevision:1,options:['School','Community']}
 },identity,ctx);
 const response=await at('PATCH');
 assert.deepEqual(response.body.data.options,['School','Community']);
 assert.equal(response.body.data.revision,2);
 for(const path of [
  'custom-attributes/definitions/'+definition.id+'/history',
  'custom-attributes/definitions/'+definition.id+'?oops=1'
 ]) await assert.rejects(()=>dispatchFounderAttributeDefinitions({DB:db},{
  method:'PATCH',path,body:{selectedCenterId:center,expectedRevision:2,displayName:'Wrong'}
 },identity,ctx),e=>[400,405].includes(e.httpStatus));
 await assert.rejects(()=>at('PUT'),e=>e.httpStatus===405);
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM attribute_audit_events WHERE action='DEFINITION_UPDATED'").get().n,1);
 sqlite.close();
});
test('PAP-1911 equal-millisecond Definition events sort by authoritative revision, not random event ID',async()=>{
 const {service,sqlite}=setup();
 const {definition}=await service.create(draft('history_revision_order'),actor,proof('y','z'));
 const existing=sqlite.prepare("SELECT id,occurred_at FROM attribute_audit_events WHERE definition_id=?").get(definition.id);
 const newerId='00000000-0000-7000-8000-000000000001';
 assert.ok(newerId<existing.id,'deterministic negative control requires UPDATE event ID lexically smaller');
 sqlite.prepare("INSERT INTO attribute_audit_events (id,definition_id,action,resulting_version,actor_user_id,center_id,payload_json,occurred_at) VALUES (?,?,'DEFINITION_UPDATED',2,?,?,?,?)")
  .run(newerId,definition.id,actor,center,JSON.stringify({changedField:'displayName'}),existing.occurred_at);
 const list=await service.history(definition.id,10,0);
 assert.deepEqual(list.items.map(e=>e.revision),[2,1]);
 assert.deepEqual(list.items.map(e=>e.action),['DEFINITION_UPDATED','DEFINITION_CREATED']);
 assert.deepEqual((await service.history(definition.id,1,1)).items.map(e=>e.revision),[1]);
 assert.deepEqual(Object.keys(list.items[0]).sort(),['action','actorName','occurredAt','revision'].sort());
 sqlite.close();
});

test('PAP-1906 CENTER lifecycle is ordered, scoped, auditable and preserves stored values',async()=>{
 const {db,sqlite,service}=setup();
 const {definition}=await service.create(draft('lifecycle_center'),actor,proof('l','m'));
 const path='custom-attributes/definitions/'+definition.id+'/lifecycle';
 const identity={actorType:'founder',subject:actor};
 const ctx={requestId:'PAP1906',actor:identity};
 const change=(targetStatus,expectedRevision,selectedCenterId=center,extra={})=>dispatchFounderAttributeDefinitions({DB:db},{method:'POST',path,body:{targetStatus,expectedRevision,selectedCenterId,...extra}},identity,ctx);
 await assert.rejects(()=>change('ACTIVE',1),e=>e.httpStatus===409);
 await assert.rejects(()=>change('PILOT',1,otherCenter),e=>e.httpStatus===403);
 const pilot=await change('PILOT',1);assert.equal(pilot.body.data.status,'PILOT');
 sqlite.prepare("INSERT INTO entity_attribute_values (id,definition_id,entity_id,entity_type,center_id,value_json,version,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES (?,?,?,?,?,?,1,?,?,?,?)").run(uuid(91),definition.id,uuid(92),'Student',center,JSON.stringify('Friend'),'2026-11-14T00:00:00Z','2026-11-14T00:00:00Z',actor,actor);
 await assert.rejects(()=>change('ACTIVE',1),e=>e.httpStatus===409);
 await assert.rejects(()=>change('PILOT',2),e=>e.httpStatus===409);
 await change('ACTIVE',2); await change('DEPRECATED',3); await change('ARCHIVED',4);
 await assert.rejects(()=>change('ACTIVE',5),e=>e.httpStatus===409);
 assert.equal((await service.get(definition.id)).status,'ARCHIVED');
 assert.equal(sqlite.prepare('SELECT value_json FROM entity_attribute_values WHERE id=?').get(uuid(91)).value_json,JSON.stringify('Friend'));
 assert.deepEqual((await service.history(definition.id)).items.map(x=>x.revision),[5,4,3,2,1]);
 assert.equal(sqlite.prepare("SELECT count(*) n FROM attribute_audit_events WHERE action='DEFINITION_LIFECYCLE'").get().n,4);
 sqlite.close();
});
test('PAP-1906 GLOBAL requires explicit activation confirmation and denies pilot; actor and CAS are enforced',async()=>{
 const {db,sqlite,service}=setup();
 const {definition}=await service.create(draft('lifecycle_global','GLOBAL'),actor,proof('n','o'));
 const path='custom-attributes/definitions/'+definition.id+'/lifecycle';
 const identity={actorType:'founder',subject:actor};
 const ctx={requestId:'PAP1906',actor:identity};
 const send=(body,method='POST')=>dispatchFounderAttributeDefinitions({DB:db},{method,path,body},identity,ctx);
 const body={targetStatus:'ACTIVE',expectedRevision:1,selectedCenterId:null};
 await assert.rejects(()=>send({...body,targetStatus:'PILOT'}),e=>e.httpStatus===409);
 await assert.rejects(()=>send(body),e=>e.httpStatus===422);
 await assert.rejects(()=>send({...body,confirmGlobalActivation:true},'PATCH'),e=>e.httpStatus===405);
 const confirmed={...body,confirmGlobalActivation:true};
 sqlite.prepare("UPDATE access_roles SET role_key='manager'").run();
 await assert.rejects(()=>send(confirmed),e=>e.httpStatus===403);
 sqlite.prepare("UPDATE access_roles SET role_key='founder'").run();
 const results=await Promise.allSettled([send(confirmed),send(confirmed)]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(results.filter(x=>x.status==='rejected'&&x.reason.httpStatus===409).length,1);
 assert.equal((await service.get(definition.id)).revision,2);
 assert.equal(sqlite.prepare("SELECT count(*) n FROM attribute_audit_events WHERE action='DEFINITION_LIFECYCLE'").get().n,1);
 sqlite.close();
});
test('PAP-1906 lifecycle audit failure rolls back transition',async()=>{
 const {db,sqlite,service}=setup();
 const {definition}=await service.create(draft('lifecycle_rollback'),actor,proof('p','q'));
 sqlite.exec("CREATE TRIGGER deny_lifecycle_audit BEFORE INSERT ON attribute_audit_events WHEN NEW.action='DEFINITION_LIFECYCLE' BEGIN SELECT RAISE(ABORT,'AUDIT_FAULT'); END;");
 const identity={actorType:'founder',subject:actor};
 await assert.rejects(()=>dispatchFounderAttributeDefinitions({DB:db},{method:'POST',path:'custom-attributes/definitions/'+definition.id+'/lifecycle',body:{targetStatus:'PILOT',selectedCenterId:center,expectedRevision:1}},identity,{requestId:'PAP1906',actor:identity}),/AUDIT_FAULT/);
 assert.equal((await service.get(definition.id)).status,'DRAFT');
 assert.equal((await service.get(definition.id)).revision,1);
 sqlite.close();
});

test('PAP-1906 GLOBAL commands have null scope and audit, no fake Center; CENTER null denied',async()=>{
 const {db,sqlite,service}=setup();
 const g=(await service.create(draft('global_scope_null','GLOBAL'),actor,proof('g','h'))).definition;
 const c=(await service.create(draft('center_scope_null'),actor,proof('i','j'))).definition;
 const identity={actorType:'founder',subject:actor};const ctx={requestId:'PAP1906',actor:identity};
 const send=(id,method,body)=>dispatchFounderAttributeDefinitions({DB:db},{method,path:'custom-attributes/definitions/'+id+(method==='POST'?'/lifecycle':''),body},identity,ctx);
 await assert.rejects(()=>send(c.id,'PATCH',{selectedCenterId:null,expectedRevision:1,displayName:'bad'}),e=>e.httpStatus===403);
 await assert.rejects(()=>send(c.id,'POST',{selectedCenterId:null,expectedRevision:1,targetStatus:'PILOT'}),e=>e.httpStatus===403);
 // Accept existing clients during Core-first rollout, but never record their selected Center as GLOBAL audit scope.
 await send(g.id,'PATCH',{selectedCenterId:center,expectedRevision:1,displayName:'Legacy GLOBAL'});
 await send(g.id,'PATCH',{selectedCenterId:null,expectedRevision:2,displayName:'New GLOBAL'});
 await send(g.id,'POST',{selectedCenterId:null,expectedRevision:3,targetStatus:'ACTIVE',confirmGlobalActivation:true});
 await send(g.id,'POST',{selectedCenterId:null,expectedRevision:4,targetStatus:'DEPRECATED'});
 await send(g.id,'POST',{selectedCenterId:null,expectedRevision:5,targetStatus:'ARCHIVED'});
 const rows=sqlite.prepare("SELECT center_id,actor_user_id,resulting_version FROM attribute_audit_events WHERE definition_id=? ORDER BY resulting_version").all(g.id);
 assert.equal(rows.length,6);assert.ok(rows.every(x=>x.center_id===null&&x.actor_user_id===actor));
 assert.equal((await service.get(c.id)).revision,1);
 sqlite.close();
});
