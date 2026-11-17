import {wishMigrationSection} from './pap2029-wish-migration-sections.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
const migration = readFileSync(new URL('../migrations/0138_pinoria_quick_choice_shop.sql',import.meta.url),'utf8');
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE pinoria_wearable_items(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE pinoria_wearable_variants(id TEXT PRIMARY KEY,wearable_id TEXT,status TEXT);
 CREATE TABLE access_users(id TEXT PRIMARY KEY);
 CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE student_visits(id TEXT PRIMARY KEY,student_profile_id TEXT,checked_out_at TEXT);
 CREATE TABLE command_receipts(command_scope TEXT,subject_id TEXT,result_json TEXT);
 CREATE TABLE pinoria_student_wearable_variants(student_profile_id TEXT,variant_id TEXT);
 CREATE TABLE pinoria_manual_wearable_variant_grants(student_profile_id TEXT,variant_id TEXT);
 CREATE TABLE pinoria_wearable_variant_revocations(student_profile_id TEXT,variant_id TEXT);`);
 db.exec(migration);
 db.exec(`INSERT INTO pinoria_wearable_items VALUES('w1','ACTIVE'); INSERT INTO pinoria_wearable_variants VALUES('v1','w1','ACTIVE'),('v2','w1','ACTIVE'); INSERT INTO access_users VALUES('staff'); INSERT INTO student_profiles VALUES('learner','ACTIVE'); INSERT INTO student_visits VALUES('visit','learner',NULL); INSERT INTO command_receipts VALUES('pinoria.pls.toppi_practice.v1','learner','{"amount":100}'); INSERT INTO pinoria_shop_offers VALUES('o1','v1',80,1,'ACTIVE','now','staff'),('o2','v2',80,1,'ACTIVE','now','staff');`);
 return db;
}

// Synthetic schema-level composition rehearsal. NOT authenticated Core or deployed D1.
const sql=wishMigrationSection;
const ready=()=>{const db=fixture();db.exec(`PRAGMA foreign_keys=ON;
 ALTER TABLE student_visits ADD COLUMN center_id TEXT; ALTER TABLE student_visits ADD COLUMN checked_in_at TEXT; UPDATE student_visits SET center_id='C',checked_in_at='now';
 CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE person_student_profile_links(student_profile_id TEXT,person_id TEXT);
 CREATE TABLE pinoria_selfs(id TEXT PRIMARY KEY,person_id TEXT,status TEXT,version INTEGER,updated_at TEXT);
 CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);
 CREATE TABLE pinoria_items(id TEXT PRIMARY KEY,revision INTEGER,status TEXT,item_type TEXT);
 CREATE TABLE pinoria_item_revisions(item_id TEXT,revision INTEGER,PRIMARY KEY(item_id,revision));
 INSERT INTO centers VALUES('C','active'),('D','active');
 INSERT INTO person_student_profile_links VALUES('learner','person');
 INSERT INTO pinoria_selfs VALUES('self','person','ACTIVE',1,'now');
 INSERT INTO student_center_affiliations VALUES('learner','C');
 INSERT INTO pinoria_items VALUES('item',1,'PUBLISHED','WEARABLE');
 INSERT INTO pinoria_item_revisions VALUES('item',1);`);
 db.exec(readFileSync(new URL('../migrations/0162_pinoria_self_item_ownership.sql',import.meta.url),'utf8').replaceAll("'BO_MANUAL','STARTER_SET','SYSTEM'","'BO_MANUAL','STARTER_SET','SYSTEM','WISH_DRAW'"));
 db.exec(sql('pap2029-pls-balance-candidate.sql'));db.exec(sql('pap2029-wish-version-pity-candidate.sql'));db.exec(sql('pap2029-wish-settlement-candidate.sql'));
 db.exec(`INSERT INTO pinoria_pls_wish_policy_revisions VALUES('P','C',1,'Policy',10,'{}','staff','now');
 INSERT INTO pinoria_pls_wish_active_policy VALUES('C','P',1,1);
 INSERT INTO pinoria_pls_wish_banner_revisions VALUES('B','banner',NULL,'F',1,'Banner','2026-11-01','2026-12-01','[{"itemId":"item","revision":1,"rarity":3}]','staff','now');
 INSERT INTO pinoria_pls_wish_active_banner VALUES('banner','B',1,1);`);
 return db;};
const now='2026-11-17T00:00:00Z',event='019a0000-0000-7000-8000-000000000001';
const begin=(db,id='d',count=2,center='C')=>{db.prepare("INSERT INTO pinoria_wish_pls_debits VALUES(?,'learner','staff',10,?,?,?,?)").run(id,count,id.padEnd(64,'a'),id.padEnd(64,'b'),now);
db.prepare("INSERT INTO pinoria_pls_wish_settlements VALUES(?,'learner','self',?,'F','P','B',1,0,100,?,?,'visit')").run(id,center,100-10*count,now);};
const grant=db=>{db.prepare("INSERT INTO pinoria_self_item_ownership VALUES('self','item','ACTIVE',1,'WISH_DRAW','staff','wish',?,NULL,?)").run(now,now);
db.prepare("INSERT INTO pinoria_self_item_ownership_events VALUES(?,'self','item',1,'GRANT','WISH_DRAW','staff','wish','d',?)").run(event,now);};
const outcome=(db,n,dupe)=>db.prepare("INSERT INTO pinoria_pls_wish_outcomes VALUES('d',?,'item',1,3,?,?,?, ?,0,?, ?,0)").run(n,dupe,dupe?null:event,n-1,n-1,n,n);
const finish=db=>{db.exec("UPDATE pinoria_selfs SET version=2 WHERE id='self' AND version=1; INSERT INTO pinoria_pls_wish_pity_transitions VALUES('learner','C','F',1,'d','DRAW',0,0,0,2,2,0); INSERT INTO pinoria_pls_wish_settlement_commits VALUES('d');");};
const txn=(db,fn)=>{db.exec('BEGIN IMMEDIATE');try{fn();db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}};
const n=(db,table)=>db.prepare('SELECT count(*) n FROM '+table).get().n;

import { PlsWishAtomicDrawRepository } from '../src/modules/wish/application/pls-wish-atomic-draw-repository.ts';
const adapter=db=>({
 prepare(query){const bind=(...args)=>({query,args,async first(){return db.prepare(query).get(...args)??null;},async all(){return {results:db.prepare(query).all(...args)};}});return {bind};},
 async batch(statements){return txn(db,()=>statements.map(s=>{const r=db.prepare(s.query).run(...s.args);return {success:true,meta:{changes:r.changes}};}));}
});
function repoFixture(){
 const db=ready();
 db.exec(`CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER);
 CREATE TABLE pinoria_self_loadout_slots(self_id TEXT,item_id TEXT); CREATE TABLE pinoria_self_active_sets(self_id TEXT,members_json TEXT);
 INSERT INTO pinoria_items VALUES('rare',1,'PUBLISHED','WEARABLE'),('mythic',1,'PUBLISHED','WEARABLE');
 INSERT INTO pinoria_item_revisions VALUES('rare',1),('mythic',1);
 INSERT INTO pinoria_pls_wish_banner_revisions VALUES('B2','banner',NULL,'F',2,'Banner','2026-11-01','2026-12-01','[{"itemId":"item","revision":1,"rarity":3},{"itemId":"rare","revision":1,"rarity":4},{"itemId":"mythic","revision":1,"rarity":5}]','staff','now');
 UPDATE pinoria_pls_wish_active_banner SET revision_id='B2',version=2;`);
 db.exec(sql('pap2029-wish-reversal-candidate.sql'));
 const key={requestKeyHash:'a'.repeat(64),learnerId:'learner',centerId:'C',policyRevisionId:'P',bannerRevisionId:'B2',expectedCost:10,count:2};
 const context={requestId:'req',environment:'staging',actor:{actorType:'user',actorId:'staff',subject:'synthetic'}};
 const pool=[{itemId:'item',revisionId:'i1',rarity:3,weight:1,featured:false},{itemId:'rare',revisionId:'r1',rarity:4,weight:1,featured:false},{itemId:'mythic',revisionId:'m1',rarity:5,weight:1,featured:false}];
 const loaded={selfId:'self',visitId:'visit',selfVersion:1,pityRevision:0,itemRevisions:new Map(pool.map(i=>[i.itemId,{revisionId:i.revisionId,revision:1}])),owners:new Map(),
 input:{...key,balance:100,policy:{centerId:'C',revisionId:'P',cost:10,rates:[0.8036,0.1764,0.02],hard4:5,hard5:16,soft5:12,curve:[0.08,0.16,0.3,0.55,1].map((rate,i)=>({position:12+i,rate})),featuredGuarantee:false},banner:{revisionId:'B2',centerId:null,familyId:'F',pool},pity:{learnerId:'learner',centerId:'C',familyId:'F',since4:0,since5:0,guarantee:false},ownedItemIds:[]}};
 let entropyCalls=0;
 const repo=new PlsWishAtomicDrawRepository(adapter(db),()=>new Date(now),()=>({next(){entropyCalls++;return 0.99;}}));
 return {db,key,context,loaded,repo,entropyCalls:()=>entropyCalls};
}
test('real draw repository commits exact batch and replays without loader or entropy',async()=>{const f=repoFixture();try{const x=await f.repo.draw(f.context,f.key,async()=>f.loaded);assert.equal(x.balanceAfter,80);assert.equal(x.replayed,false);assert.deepEqual(x.outcomes.map(o=>[o.ordinal,o.duplicate]),[[1,0],[2,1]]);const calls=f.entropyCalls();const y=await f.repo.draw(f.context,f.key,async()=>{throw Error('must not load');});assert.deepEqual(y,{...x,replayed:true});assert.equal(f.entropyCalls(),calls);assert.equal(n(f.db,'audit_events'),1);assert.equal(n(f.db,'pinoria_wish_pls_debits'),1);await assert.rejects(()=>f.repo.draw(f.context,{...f.key,count:1},async()=>f.loaded),/REPLAY_CONFLICT/);}finally{f.db.close();}});
test('real repository aborts all writes on late audit failure and stale Self',async()=>{const f=repoFixture();try{f.db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'AUDIT_FAIL'); END;");await assert.rejects(()=>f.repo.draw(f.context,f.key,async()=>f.loaded),/AUDIT_FAIL/);for(const table of ['audit_events','pinoria_wish_pls_debits','pinoria_pls_wish_settlements','pinoria_self_item_ownership','pinoria_self_item_ownership_events','pinoria_pls_wish_outcomes','pinoria_pls_wish_pity_transitions'])assert.equal(n(f.db,table),0,table);assert.equal(f.db.prepare('SELECT version FROM pinoria_selfs').get().version,1);f.db.exec('DROP TRIGGER fail_audit; UPDATE pinoria_selfs SET version=2');await assert.rejects(()=>f.repo.draw(f.context,f.key,async()=>f.loaded),/SCOPE/);assert.equal(n(f.db,'pinoria_wish_pls_debits'),0);}finally{f.db.close();}});
test('two competing same-key calls converge and one debit is committed',async()=>{const f=repoFixture();try{const results=await Promise.all([f.repo.draw(f.context,f.key,async()=>f.loaded),f.repo.draw(f.context,f.key,async()=>f.loaded)]);assert.equal(results[0].eventId,results[1].eventId);assert.equal(results.filter(x=>!x.replayed).length,1);assert.equal(n(f.db,'pinoria_wish_pls_debits'),1);assert.equal(n(f.db,'audit_events'),1);}finally{f.db.close();}});
test('internal repository declines non-user and support actors before loading',async()=>{const f=repoFixture();try{await assert.rejects(()=>f.repo.draw({...f.context,actor:{actorType:'public_anonymous'}},f.key,async()=>{throw Error('must not load');}),/AUTHENTICATED_ACTOR/);await assert.rejects(()=>f.repo.draw({...f.context,actor:{...f.context.actor,support:{mode:'VIEW'}}},f.key,async()=>f.loaded),/AUTHENTICATED_ACTOR/);assert.equal(n(f.db,'pinoria_wish_pls_debits'),0);}finally{f.db.close();}});

import { PlsWishAtomicReversalRepository } from '../src/modules/wish/application/pls-wish-atomic-reversal-repository.ts';
async function reversalFixture(){
 const f=repoFixture(),draw=await f.repo.draw(f.context,f.key,async()=>f.loaded);
 const grant=draw.outcomes[0],p=f.loaded.input.pity,after={...p,since4:2,since5:2};
 const receipt={eventId:draw.eventId,selfId:'self',unitCost:10,count:2,pityBefore:p,pityAfter:after,pityRevision:1,outcomes:[{ordinal:1,itemId:'item',duplicate:false,grant:{itemId:'item',eventId:grant.grant_event_id,revision:1}},{ordinal:2,itemId:'item',duplicate:true,grant:null}]};
 const state={selfId:'self',selfVersion:2,pityHeadEventId:draw.eventId,pityRevision:1,pity:after,alreadyReversed:false,owners:[{itemId:'item',status:'ACTIVE',revision:1,provenance:'WISH_DRAW',grantEventId:grant.grant_event_id,dependent:false}]};
 return {...f,draw,reverse:new PlsWishAtomicReversalRepository(adapter(f.db),()=>new Date(now)),reverseKey:{eventId:draw.eventId,centerId:'C',requestKeyHash:'b'.repeat(64),reason:'QA reverse'},reverseLoaded:{receipt,state}};
}
test('real reversal repository refunds once, preserves outcomes and replays without reload',async()=>{const f=await reversalFixture();try{const x=await f.reverse.reverse(f.context,f.reverseKey,async()=>f.reverseLoaded);assert.equal(x.refund,20);assert.equal(x.replayed,false);assert.equal(f.db.prepare('SELECT balance FROM pinoria_pls_balances').get().balance,100);assert.equal(f.db.prepare('SELECT status FROM pinoria_self_item_ownership').get().status,'REVOKED');assert.equal(n(f.db,'audit_events'),2);assert.equal(n(f.db,'pinoria_pls_wish_outcomes'),2);assert.deepEqual(await f.reverse.reverse(f.context,f.reverseKey,async()=>{throw Error('must not load');}),{...x,replayed:true});await assert.rejects(()=>f.reverse.reverse(f.context,{...f.reverseKey,reason:'different'},async()=>f.reverseLoaded),/REPLAY_CONFLICT/);}finally{f.db.close();}});
test('real reversal repository rolls back on audit failure and rejects stale loadout evidence',async()=>{const f=await reversalFixture();try{f.db.exec("CREATE TRIGGER reverse_audit_failure BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'AUDIT_FAIL'); END;");await assert.rejects(()=>f.reverse.reverse(f.context,f.reverseKey,async()=>f.reverseLoaded),/AUDIT_FAIL/);assert.equal(n(f.db,'pinoria_wish_pls_refunds'),0);assert.equal(n(f.db,'pinoria_pls_wish_reversals'),0);assert.equal(f.db.prepare('SELECT status FROM pinoria_self_item_ownership').get().status,'ACTIVE');f.db.exec("DROP TRIGGER reverse_audit_failure; INSERT INTO pinoria_self_loadout_slots VALUES('self','item')");await assert.rejects(()=>f.reverse.reverse(f.context,f.reverseKey,async()=>f.reverseLoaded),/LOADOUT_DEPENDENCY/);assert.equal(n(f.db,'pinoria_wish_pls_refunds'),0);}finally{f.db.close();}});

import { PlsWishReversalSnapshotLoader } from '../src/modules/wish/application/pls-wish-reversal-snapshot-loader.ts';
test('authoritative reversal loader reconstructs exact committed snapshot and refuses foreign Center',async()=>{const f=await reversalFixture();try{const loader=new PlsWishReversalSnapshotLoader(adapter(f.db));const loaded=await loader.load(f.draw.eventId,'C');assert.deepEqual(loaded,f.reverseLoaded);await assert.rejects(()=>loader.load(f.draw.eventId,'D'),/REVERSE_SCOPE/);const reversed=await f.reverse.reverse(f.context,f.reverseKey,()=>loader.load(f.draw.eventId,'C'));assert.equal(reversed.refund,20);const after=await loader.load(f.draw.eventId,'C');assert.equal(after.state.alreadyReversed,true);assert.equal(after.state.owners[0].status,'REVOKED');}finally{f.db.close();}});
test('authoritative loader detects current dependent equipment and rejects moved affiliation',async()=>{const f=await reversalFixture();try{const loader=new PlsWishReversalSnapshotLoader(adapter(f.db));f.db.exec("INSERT INTO pinoria_self_loadout_slots VALUES('self','item')");const loaded=await loader.load(f.draw.eventId,'C');assert.equal(loaded.state.owners[0].dependent,true);await assert.rejects(()=>f.reverse.reverse(f.context,f.reverseKey,()=>loader.load(f.draw.eventId,'C')),/OWNERSHIP_DEPENDENCY/);f.db.exec("UPDATE student_center_affiliations SET center_id='D'");await assert.rejects(()=>loader.load(f.draw.eventId,'C'),/REVERSE_SCOPE/);}finally{f.db.close();}});

import { PlsWishDrawSnapshotLoader } from '../src/modules/wish/application/pls-wish-draw-snapshot-loader.ts';
function drawLoaderFixture(){
 const f=repoFixture(),selfId='019a0000-0000-7000-8000-000000000099';
 f.db.prepare("UPDATE pinoria_selfs SET id=?").run(selfId);
 f.db.exec("ALTER TABLE pinoria_item_revisions ADD COLUMN id TEXT; UPDATE pinoria_item_revisions SET id=item_id||'-rev1';");
 const policy=f.loaded.input.policy;
 f.db.prepare("INSERT INTO pinoria_pls_wish_policy_revisions VALUES('P2','C',2,'Policy',10,?,'staff','now')").run(JSON.stringify(policy));
 f.db.exec("UPDATE pinoria_pls_wish_active_policy SET revision_id='P2',version=2");
 const pool=f.loaded.input.banner.pool.map(i=>({itemId:i.itemId,revision:1,rarity:i.rarity,weight:i.weight,featured:i.featured}));
 f.db.prepare("INSERT INTO pinoria_pls_wish_banner_revisions VALUES('B3','banner',NULL,'F',3,'Banner','2026-11-01','2026-12-01',?,'staff','now')").run(JSON.stringify(pool));
 f.db.exec("UPDATE pinoria_pls_wish_active_banner SET revision_id='B3',version=3");
 const authority={async read(id,rev,revisionId){assert.equal(rev,1);assert.equal(revisionId,id+'-rev1');return pool.find(x=>x.itemId===id)?.rarity??null;}};
 const key={...f.key,policyRevisionId:'P2',bannerRevisionId:'B3'};
 const loader=new PlsWishDrawSnapshotLoader(adapter(f.db),authority,()=>new Date(now));
 return {...f,key,loader,authority,selfId};
}
test('actual draw loader resolves canonical IDs, balance, policy, pool, ownership and pity',async()=>{const f=drawLoaderFixture();try{const loaded=await f.loader.load(f.key);assert.equal(loaded.selfId,f.selfId);assert.equal(loaded.input.balance,100);assert.equal(loaded.input.banner.pool.length,3);assert.equal(loaded.pityRevision,0);const x=await f.repo.draw(f.context,f.key,()=>f.loader.load(f.key));assert.equal(x.balanceAfter,80);const next=await f.loader.load({...f.key,requestKeyHash:'c'.repeat(64)});assert.equal(next.selfVersion,2);assert.equal(next.pityRevision,1);assert.equal(next.input.balance,80);assert.deepEqual(next.input.ownedItemIds,['item']);assert.equal(next.input.pity.since5,2);}finally{f.db.close();}});
test('draw loader fails closed on absent rarity authority and mismatched rarity',async()=>{const f=drawLoaderFixture();try{const absent=new PlsWishDrawSnapshotLoader(adapter(f.db),undefined,()=>new Date(now));await assert.rejects(()=>absent.load(f.key),/CANONICAL_RARITY_UNAVAILABLE/);const mismatch=new PlsWishDrawSnapshotLoader(adapter(f.db),{async read(){return 5;}},()=>new Date(now));await assert.rejects(()=>mismatch.load(f.key),/RARITY_MISMATCH/);assert.equal(n(f.db,'pinoria_wish_pls_debits'),0);}finally{f.db.close();}});
test('draw loader rejects stale pool revision, wrong Center, cost or time before debit',async()=>{const f=drawLoaderFixture();try{await assert.rejects(()=>f.loader.load({...f.key,centerId:'D'}),/DRAW_SCOPE/);await assert.rejects(()=>f.loader.load({...f.key,expectedCost:11}),/STALE_CONFIG/);const expired=new PlsWishDrawSnapshotLoader(adapter(f.db),f.authority,()=>new Date('2026-12-02T00:00:00Z'));await assert.rejects(()=>expired.load(f.key),/STALE_CONFIG/);f.db.exec("UPDATE pinoria_items SET revision=2 WHERE id='rare'");await assert.rejects(()=>f.repo.draw(f.context,f.key,()=>f.loader.load(f.key)),/ITEM_STALE/);assert.equal(n(f.db,'pinoria_wish_pls_debits'),0);}finally{f.db.close();}});

test('atomic visit fence rejects checkout and replacement visit after snapshot',async()=>{const f=drawLoaderFixture();try{const loaded=await f.loader.load(f.key);assert.equal(loaded.visitId,'visit');f.db.exec("UPDATE student_visits SET checked_out_at='now' WHERE id='visit'; INSERT INTO student_visits(id,student_profile_id,checked_out_at,center_id,checked_in_at) VALUES('new-visit','learner',NULL,'C','later')");await assert.rejects(()=>f.repo.draw(f.context,f.key,async()=>loaded),/VISIT_STALE/);assert.equal(n(f.db,'pinoria_wish_pls_debits'),0);const next=await f.repo.draw(f.context,f.key,()=>f.loader.load(f.key));assert.equal(next.balanceAfter,80);assert.equal(f.db.prepare('SELECT visit_id FROM pinoria_pls_wish_settlements').get().visit_id,'new-visit');}finally{f.db.close();}});

import { AccessService } from '../src/modules/access-control/application/access-service.ts';
import { PlsWishTosDrawAdmission } from '../src/modules/wish/application/pls-wish-tos-draw-admission.ts';
function admissionFixture(){
 const db=new DatabaseSync(':memory:'),id=x=>'019a0000-0000-7000-8000-'+String(x).padStart(12,'0'),center=id(1),other=id(2),learner=id(3),user=id(4),staff=id(5),role=id(6);
 db.exec(`CREATE TABLE access_role_assignments(id TEXT,role_id TEXT,user_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT,effective_from TEXT,effective_until TEXT);
 CREATE TABLE access_roles(id TEXT,role_key TEXT,role_type TEXT,status TEXT);
 CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);
 CREATE TABLE access_permissions(id TEXT,permission_key TEXT);
 CREATE TABLE student_profiles(id TEXT,status TEXT);
 CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);
 CREATE TABLE centers(id TEXT,status TEXT);`);
 db.prepare("INSERT INTO access_roles VALUES(?,'staff','custom','active')").run(role);
 db.prepare("INSERT INTO access_role_assignments VALUES('assignment',?,?,'CENTER',?,'active','2000-01-01',NULL)").run(role,user,center);
 db.exec("INSERT INTO access_permissions VALUES('draw','pinoria.wish.draw'),('view','pinoria.wish.view')");
 db.prepare("INSERT INTO access_role_permissions VALUES(?,'draw'),(?,'view')").run(role,role);
 db.prepare("INSERT INTO centers VALUES(?,'active'),(?,'active')").run(center,other);
 db.prepare("INSERT INTO student_profiles VALUES(?,'ACTIVE')").run(learner);
 db.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(learner,center);
 let calls=0;
 const repo={async draw(){calls++;return {replayed:true};}},loader={async load(){throw Error('not needed');}};
 const service=new PlsWishTosDrawAdmission(adapter(db),new AccessService(adapter(db)),repo,loader);
 const principal={userId:user,staffMemberId:staff,externalProvider:'staff_pin',externalSubject:'qa',email:'qa@example.invalid'};
 const context={requestId:id(7),environment:'staging',actor:{actorType:'user',actorId:user,subject:'qa'}};
 const key={learnerId:learner,centerId:center,requestKeyHash:'a'.repeat(64),count:1,expectedCost:10,policyRevisionId:'P',bannerRevisionId:'B'};
 return {db,service,principal,context,key,proof:{staffMemberId:staff,active:true},other,calls:()=>calls};
}
test('actual AccessService TOS admission gates even committed replay by feature, Center and staff proof',async()=>{const f=admissionFixture();try{assert.deepEqual(await f.service.draw(f.context,f.principal,f.proof,f.key),{replayed:true});assert.equal(f.calls(),1);await assert.rejects(()=>f.service.draw(f.context,f.principal,{...f.proof,active:false},f.key));await assert.rejects(()=>f.service.draw(f.context,f.principal,f.proof,{...f.key,centerId:f.other}));f.db.exec("DELETE FROM access_role_permissions WHERE permission_id='draw'");await assert.rejects(()=>f.service.draw(f.context,f.principal,f.proof,f.key));assert.equal(f.calls(),1);}finally{f.db.close();}});
test('actual admission rejects foreign learner affiliation and actor mismatch before persistence',async()=>{const f=admissionFixture();try{await assert.rejects(()=>f.service.draw({...f.context,actor:{...f.context.actor,actorId:'different'}},f.principal,f.proof,f.key));f.db.prepare("UPDATE student_center_affiliations SET center_id=?").run(f.other);await assert.rejects(()=>f.service.draw(f.context,f.principal,f.proof,f.key));assert.equal(f.calls(),0);}finally{f.db.close();}});

test('unchosen pool member changing after snapshot aborts entire draw',async()=>{const f=drawLoaderFixture();try{const loaded=await f.loader.load(f.key);f.db.exec("UPDATE pinoria_items SET revision=2 WHERE id='rare'");await assert.rejects(()=>f.repo.draw(f.context,f.key,async()=>loaded),/POOL_STALE/);assert.equal(n(f.db,'pinoria_wish_pls_debits'),0);}finally{f.db.close();}});
test('per-draw pity evidence is ordered and retained in replay',async()=>{const f=drawLoaderFixture();try{const x=await f.repo.draw(f.context,f.key,()=>f.loader.load(f.key));assert.deepEqual(x.outcomes.map(o=>[o.before4,o.before5,o.after4,o.after5]),[[0,0,1,1],[1,1,2,2]]);const again=await f.repo.draw(f.context,f.key,()=>{throw Error('must not load');});assert.deepEqual(again.outcomes,x.outcomes);}finally{f.db.close();}});

import { PlsWishPolicyConfigurationRepository } from '../src/modules/wish/application/pls-wish-policy-configuration-repository.ts';
function policyFixture(){
 const f=repoFixture(),centerId='019a0000-0000-7000-8000-000000000123';
 f.db.prepare("INSERT INTO centers VALUES(?,'active')").run(centerId);
 f.db.exec(sql('pap2029-wish-config-candidate.sql'));
 const service=new PlsWishPolicyConfigurationRepository(adapter(f.db),()=>new Date(now));
 const draft={centerId,expectedDraftVersion:0,expectedPointerVersion:0,name:'Center Policy',cost:100,definition:f.loaded.input.policy};
 return {...f,centerId,service,draft};
}
test('policy lifecycle draft, publish, retire and new revision reactivation; banner independent',async()=>{const f=policyFixture();try{const d=await f.service.saveDraft(f.context,f.draft);assert.equal(d.draftVersion,1);assert.equal(n(f.db,'pinoria_pls_wish_policy_revisions'),1);const p=await f.service.publish(f.context,{centerId:f.centerId,draftVersion:1,expectedPointerVersion:0});assert.equal(p.version,1);assert.equal(n(f.db,'pinoria_pls_wish_policy_publications'),1);const r=await f.service.retire(f.context,{centerId:f.centerId,revisionId:p.revisionId,expectedPointerVersion:1,reason:'Retire policy'});assert.equal(r.active,false);assert.equal(r.version,2);await assert.rejects(()=>f.service.retire(f.context,{centerId:f.centerId,revisionId:p.revisionId,expectedPointerVersion:1,reason:'again'}));await f.service.saveDraft(f.context,{...f.draft,expectedDraftVersion:1,expectedPointerVersion:2,cost:110});const p2=await f.service.publish(f.context,{centerId:f.centerId,draftVersion:2,expectedPointerVersion:2});assert.equal(p2.version,3);assert.notEqual(p2.revisionId,p.revisionId);assert.equal(f.db.prepare("SELECT unit_cost FROM pinoria_pls_wish_policy_revisions WHERE id=?").get(p.revisionId).unit_cost,100);assert.equal(f.db.prepare("SELECT revision_id FROM pinoria_pls_wish_active_banner WHERE banner_id='banner'").get().revision_id,'B2');assert.equal(n(f.db,'audit_events'),5);}finally{f.db.close();}});
test('stale policy draft or publication and late audit failure rollback exact live pointer',async()=>{const f=policyFixture();try{await f.service.saveDraft(f.context,f.draft);await assert.rejects(()=>f.service.saveDraft(f.context,f.draft),/DRAFT_STALE/);await f.service.saveDraft(f.context,{...f.draft,expectedDraftVersion:1,cost:120});await assert.rejects(()=>f.service.publish(f.context,{centerId:f.centerId,draftVersion:1,expectedPointerVersion:0}),/PUBLICATION_INCOMPLETE/);assert.equal(n(f.db,'pinoria_pls_wish_policy_revisions'),1);f.db.exec("CREATE TRIGGER policy_audit_failure BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'AUDIT_FAIL'); END;");await assert.rejects(()=>f.service.publish(f.context,{centerId:f.centerId,draftVersion:2,expectedPointerVersion:0}),/AUDIT_FAIL/);assert.equal(n(f.db,'pinoria_pls_wish_policy_publications'),0);assert.equal(n(f.db,'pinoria_pls_wish_policy_revisions'),1);assert.equal(n(f.db,'pinoria_pls_wish_active_policy'),1);}finally{f.db.close();}});
test('invalid policy probabilities never create a draft',async()=>{const f=policyFixture();try{await assert.rejects(()=>f.service.saveDraft(f.context,{...f.draft,definition:{...f.draft.definition,rates:[0.8,0.3,0.1]}}),/INVALID_RATES/);assert.equal(n(f.db,'pinoria_pls_wish_policy_drafts'),0);}finally{f.db.close();}});

import { PlsWishBannerConfigurationRepository } from '../src/modules/wish/application/pls-wish-banner-configuration-repository.ts';
function bannerFixture(){
 const f=policyFixture(),ids=[1,2,3].map(n=>'019a0000-0000-7000-8000-'+String(n+300).padStart(12,'0')),bannerId='019a0000-0000-7000-8000-000000000400';
 f.db.exec("ALTER TABLE pinoria_item_revisions ADD COLUMN id TEXT");
 for(const id of ids){f.db.prepare("INSERT INTO pinoria_items VALUES(?,1,'PUBLISHED','WEARABLE')").run(id);f.db.prepare("INSERT INTO pinoria_item_revisions(item_id,revision,id) VALUES(?,1,?)").run(id,id+'-rev');}
 const authority={async read(id,rev,rid){assert.equal(rev,1);assert.equal(rid,id+'-rev');return ids.indexOf(id)+3;}};
 const service=new PlsWishBannerConfigurationRepository(adapter(f.db),authority,()=>new Date(now));
 const draft={bannerId,expectedDraftVersion:0,expectedPointerVersion:0,centerId:null,familyId:'F',name:'Global banner',startsAt:'2026-11-01T00:00:00.000Z',endsAt:'2026-12-01T00:00:00.000Z',pool:ids.map((itemId,i)=>({itemId,revision:1,weight:i+1,featured:false,rarity:5}))};
 return {...f,ids,bannerId,service,draft,authority};
}
test('banner lifecycle derives canonical rarity, preserves snapshots, can change Global to Center independently of policy',async()=>{const f=bannerFixture();try{await f.service.saveDraft(f.context,f.draft);const p=await f.service.publish(f.context,{bannerId:f.bannerId,draftVersion:1,expectedPointerVersion:0});const pool=JSON.parse(f.db.prepare("SELECT pool_json FROM pinoria_pls_wish_banner_revisions WHERE id=?").get(p.revisionId).pool_json);assert.deepEqual(pool.map(i=>i.rarity),[3,4,5]);assert.equal(f.db.prepare("SELECT center_id FROM pinoria_pls_wish_banner_revisions WHERE id=?").get(p.revisionId).center_id,null);await f.service.retire(f.context,{bannerId:f.bannerId,revisionId:p.revisionId,expectedPointerVersion:1,reason:'retire'});await f.service.saveDraft(f.context,{...f.draft,expectedDraftVersion:1,expectedPointerVersion:2,centerId:f.centerId});const p2=await f.service.publish(f.context,{bannerId:f.bannerId,draftVersion:2,expectedPointerVersion:2});assert.equal(p2.version,3);assert.equal(f.db.prepare("SELECT center_id FROM pinoria_pls_wish_banner_revisions WHERE id=?").get(p2.revisionId).center_id,f.centerId);assert.equal(n(f.db,'pinoria_pls_wish_policy_revisions'),1);assert.equal(n(f.db,'audit_events'),5);}finally{f.db.close();}});
test('banner rejects missing canonical rarity, family change, stale Item and duplicate pool',async()=>{const f=bannerFixture();try{await assert.rejects(()=>f.service.saveDraft(f.context,{...f.draft,pool:[f.draft.pool[0],f.draft.pool[0]]}),/INVALID_POOL/);await f.service.saveDraft(f.context,f.draft);const key={bannerId:f.bannerId,draftVersion:1,expectedPointerVersion:0};const absent=new PlsWishBannerConfigurationRepository(adapter(f.db),undefined,()=>new Date(now));await assert.rejects(()=>absent.publish(f.context,key),/CANONICAL_RARITY_UNAVAILABLE/);await assert.rejects(()=>f.service.saveDraft(f.context,{...f.draft,expectedDraftVersion:1,familyId:'OTHER'}),/FAMILY_IMMUTABLE/);f.db.prepare("UPDATE pinoria_items SET revision=2 WHERE id=?").run(f.ids[0]);await assert.rejects(()=>f.service.publish(f.context,key),/ITEM_STALE/);assert.equal(n(f.db,'pinoria_pls_wish_banner_publications'),0);}finally{f.db.close();}});
test('banner publish prevents stale draft and rolls back late audit failure and pool race',async()=>{const f=bannerFixture();try{await f.service.saveDraft(f.context,f.draft);await f.service.saveDraft(f.context,{...f.draft,expectedDraftVersion:1,name:'next'});await assert.rejects(()=>f.service.publish(f.context,{bannerId:f.bannerId,draftVersion:1,expectedPointerVersion:0}),/PUBLICATION_INCOMPLETE/);f.db.exec("CREATE TRIGGER banner_audit_failure BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'AUDIT_FAIL'); END;");const key={bannerId:f.bannerId,draftVersion:2,expectedPointerVersion:0};await assert.rejects(()=>f.service.publish(f.context,key),/AUDIT_FAIL/);f.db.exec("DROP TRIGGER banner_audit_failure");const race=new PlsWishBannerConfigurationRepository(adapter(f.db),{async read(id,rev,rid){const value=await f.authority.read(id,rev,rid);if(id===f.ids[2])f.db.prepare("UPDATE pinoria_items SET revision=2 WHERE id=?").run(f.ids[0]);return value;}},()=>new Date(now));await assert.rejects(()=>race.publish(f.context,key),/PUBLICATION_INCOMPLETE/);assert.equal(n(f.db,'pinoria_pls_wish_banner_publications'),0);assert.equal(n(f.db,'pinoria_pls_wish_active_banner'),1);}finally{f.db.close();}});

import { PlsWishEventReadRepository } from '../src/modules/wish/application/pls-wish-event-read-repository.ts';
test('Wish event read model exposes ordered immutable outcomes and exact reversal metadata only in event Center',async()=>{const f=await reversalFixture();try{const read=new PlsWishEventReadRepository(adapter(f.db));const e=await read.detail('C',f.draw.eventId);assert.equal(e.status,'COMMITTED');assert.equal(e.highestRarity,3);assert.equal(e.spent,20);assert.equal(e.visitId,'visit');assert.equal(e.outcomes.length,2);assert.equal(await read.detail('D',f.draw.eventId),null);assert.equal((await read.list('D',{limit:10})).length,0);assert.equal((await read.list('C',{learnerId:'learner',limit:10})).length,1);assert.equal((await read.list('C',{limit:10,before:{createdAt:e.createdAt,eventId:e.eventId}})).length,0);await f.reverse.reverse(f.context,f.reverseKey,async()=>f.reverseLoaded);const r=await read.detail('C',f.draw.eventId);assert.equal(r.status,'INVALIDATED');assert.equal(r.reversalReason,'QA reverse');assert.equal(r.reversedBy,'staff');assert.deepEqual(r.outcomes,e.outcomes);assert.equal(r.spent,e.spent);}finally{f.db.close();}});

test('reversal rejects unrelated revoke carrying its request id and rolls back refund',async()=>{const f=await reversalFixture();try{
 f.db.exec("INSERT INTO pinoria_items VALUES('extra',1,'PUBLISHED','WEARABLE'); INSERT INTO pinoria_item_revisions VALUES('extra',1)");
 const real=f.db.prepare("SELECT * FROM pinoria_self_item_ownership WHERE self_id='self'").get();
 const cols=Object.keys(real),vals=cols.map(c=>c==='item_id'?'extra':real[c]);
 f.db.prepare("INSERT INTO pinoria_self_item_ownership("+cols.join(',')+") VALUES("+cols.map(()=>'?').join(',')+")").run(...vals);
 const grant=f.db.prepare("SELECT * FROM pinoria_self_item_ownership_events WHERE item_id='item'").get(),gcols=Object.keys(grant);
 f.db.prepare("INSERT INTO pinoria_self_item_ownership_events("+gcols.join(',')+") VALUES("+gcols.map(()=>'?').join(',')+")").run(...gcols.map(c=>c==='id'?'019a0000-0000-7000-8000-000000000701':c==='item_id'?'extra':c==='request_id'?'other-grant':grant[c]));
 // Inject an extra mutation in the same synthetic persistence batch, with the exact reversal request id.
 const db=adapter(f.db),original=db.batch.bind(db);
 db.batch=async statements=>{const marker=statements.pop(); const reason=f.reverseKey.reason;return original([...statements,
 db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=revision+1,revoked_at=?,updated_at=?,last_reason=? WHERE self_id='self' AND item_id='extra'").bind(now,now,reason),
 db.prepare("INSERT INTO pinoria_self_item_ownership_events("+gcols.join(',')+") VALUES("+gcols.map(()=>'?').join(',')+")").bind(...gcols.map(c=>c==='id'?'019a0000-0000-7000-8000-000000000702':c==='item_id'?'extra':c==='request_id'?'reverse:'+f.draw.eventId:c==='action'?'REVOKE':c==='revision'?2:c==='reason'?reason:grant[c])),marker]);};
 const reverse=new PlsWishAtomicReversalRepository(db,()=>new Date(now));
 await assert.rejects(()=>reverse.reverse(f.context,f.reverseKey,async()=>f.reverseLoaded),/EXTRA_REVOKE/);
 assert.equal(n(f.db,'pinoria_wish_pls_refunds'),0);assert.equal(f.db.prepare("SELECT status FROM pinoria_self_item_ownership WHERE item_id='extra'").get().status,'ACTIVE');
 }finally{f.db.close();}});
