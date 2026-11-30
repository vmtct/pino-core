import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext,type RequestContext} from "../src/app/request-context";
import {GuestHouseVisitStoreCandidate,type GuestVisitCommand} from "../src/modules/pinoria/infrastructure/guest-house-visit-store-candidate";
void test("PAP-1574 actual unmounted storage adapter on populated migrated SQLite: atomic receipt, replay, CAS and rollback",async()=>{
 const sql=new DatabaseSync(":memory:");
 try{
 sql.exec("PRAGMA foreign_keys=ON");
 const dir=new URL("../migrations/",import.meta.url);
 for(const f of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())sql.exec(readFileSync(new URL(f,dir),"utf8"));
 sql.exec(readFileSync(new URL("./pap1574-guest-house-visit.rehearsal.sql",import.meta.url),"utf8"));
 const actor=createCanonicalId<"access_user">(),center=createCanonicalId(),person=createCanonicalId(),guest=createCanonicalId(),other=createCanonicalId();
 const at="2026-11-30T08:00:00.000Z",out="2026-11-30T09:00:00.000Z";let now=at;
 sql.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(actor,at,at);
 for(const c of [center,other])sql.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'QA','Asia/Ho_Chi_Minh','active',?,?)").run(c,c,at,at);
 sql.prepare("INSERT INTO persons(id,full_name,gender,mobile,created_at,updated_at,version) VALUES(?,'Synthetic Guest','FEMALE','+84900000091',?,?,1)").run(person,at,at);
 sql.prepare("INSERT INTO mytime_guest_profiles(id,person_id,center_id,category,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,'ADULT',?,?,?,?,?)").run(guest,person,center,at,actor,at,actor,createCanonicalId());
 class Stmt{constructor(readonly query:string,readonly args:unknown[]=[]){}
  bind(...args:unknown[]){return new Stmt(this.query,args)}
  first<T>():Promise<T|null>{return Promise.resolve((sql.prepare(this.query).get(...this.args as never[])??null) as T|null)}
 }
 let loseResponse=false;
 const db={prepare:(q:string)=>new Stmt(q),batch:(stmts:Stmt[])=>{
  sql.exec("BEGIN IMMEDIATE");
  try{for(const s of stmts)sql.prepare(s.query).run(...s.args as never[]);sql.exec("COMMIT")}catch(e){sql.exec("ROLLBACK");throw e}
  if(loseResponse){loseResponse=false;throw new Error("synthetic response lost after commit")}
  return Promise.resolve([]);
 }} as unknown as D1Database;
 const store=new GuestHouseVisitStoreCandidate(db,()=>new Date(now));
 const ctx:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:actor,subject:"synthetic"}};
 const entry={action:"CHECK_IN",centerId:center,personId:person,guestId:guest,idempotencyKey:"qa-entry",expectedGuestVersion:1,expectedPersonVersion:1} as const;
 const count=(t:string)=>sql.prepare("SELECT count(*) n FROM "+t).get()!.n;
 const deny=(e:unknown)=>(e as {httpStatus:number}).httpStatus>=400;
 await assert.rejects(store.transition({...ctx,environment:"staging"},entry),deny);
 await assert.rejects(store.transition(ctx,{...entry,centerId:other}),deny);
 await assert.rejects(store.transition(ctx,{...entry,expectedPersonVersion:2}),deny);
 assert.equal(count("pinoria_guest_house_visits"),0);assert.equal(count("audit_events"),0);
 sql.exec("CREATE TRIGGER fail_guest_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END;");
 await assert.rejects(store.transition(ctx,entry),/synthetic audit failure/);
 assert.equal(count("pinoria_guest_house_visits"),0);assert.equal(count("pinoria_guest_house_visit_receipts"),0);
 sql.exec("DROP TRIGGER fail_guest_audit");
 loseResponse=true;const arrival=await store.transition(ctx,entry);
 assert.equal(arrival.replayed,true);assert.equal(arrival.version,1);assert.equal(arrival.occurredAt,at);
 assert.equal(count("pinoria_guest_house_visits"),1);assert.equal(count("audit_events"),1);
 now=out;assert.deepEqual(await store.transition(ctx,entry),arrival);
 await assert.rejects(store.transition(ctx,{...entry,expectedGuestVersion:2}),deny);
 await assert.rejects(store.transition(ctx,{...entry,idempotencyKey:"new-key"}),deny);
 const exit:GuestVisitCommand={action:"CHECK_OUT",centerId:center,personId:person,guestId:guest,idempotencyKey:"qa-exit",expectedVisitId:arrival.visitId,expectedVersion:1,reason:"Guest departed"};
 await assert.rejects(store.transition(ctx,{...exit,expectedVisitId:createCanonicalId()}),deny);
 const departure=await store.transition(ctx,exit);assert.equal(departure.version,2);assert.equal(departure.replayed,false);assert.equal(departure.visitId,arrival.visitId);
 assert.deepEqual(await store.transition(ctx,entry),arrival);
 assert.deepEqual(await store.transition(ctx,exit),{...departure,replayed:true});
 await assert.rejects(store.transition(ctx,{...exit,idempotencyKey:"duplicate-exit"}),deny);
 assert.equal(count("pinoria_guest_house_visit_receipts"),2);assert.equal(count("audit_events"),2);
 assert.equal(count("student_visits"),0);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{sql.close()}
});
