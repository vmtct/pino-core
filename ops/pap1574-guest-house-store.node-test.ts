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
 const staff=createCanonicalId<"staff_member">(),role=createCanonicalId(),permission=createCanonicalId(),assignment=createCanonicalId();
 sql.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Synthetic Reception','active',?,?)").run(staff,at,at);
 sql.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").run(actor,staff,at,at);
 sql.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'qa_guest_visit','Synthetic Guest Visit','custom','active',?,?)").run(role,at,at);
 sql.prepare("INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,created_at,updated_at) VALUES(?,'pinoria.guest_house_visit.manage','pinoria','QA Guest Visit','Synthetic local fixture only','mutation','TOS',?,?,?)").run(permission,JSON.stringify(["CENTER"]),at,at);
 sql.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)").run(role,permission,at);
 for(const c of [center,other])sql.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'QA','Asia/Ho_Chi_Minh','active',?,?)").run(c,c,at,at);
 sql.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,'CENTER',?,?,'active',?)").run(assignment,actor,role,center,"2020-01-01T00:00:00.000Z",at);
 const revoke=()=>{sql.prepare("DELETE FROM access_role_permissions WHERE role_id=? AND permission_id=?").run(role,permission)};
 const restore=()=>{sql.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)").run(role,permission,at)};
 sql.prepare("INSERT INTO persons(id,full_name,gender,mobile,created_at,updated_at,version) VALUES(?,'Synthetic Guest','FEMALE','+84900000091',?,?,1)").run(person,at,at);
 sql.prepare("INSERT INTO mytime_guest_profiles(id,person_id,center_id,category,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,'ADULT',?,?,?,?,?)").run(guest,person,center,at,actor,at,actor,createCanonicalId());
 class Stmt{constructor(readonly query:string,readonly args:unknown[]=[]){}
  bind(...args:unknown[]){return new Stmt(this.query,args)}
  first<T>():Promise<T|null>{return Promise.resolve((sql.prepare(this.query).get(...this.args as never[])??null) as T|null)}
 }
 let loseResponse=false,revokeBeforeBatch=false;
 const rawDb={prepare:(q:string)=>new Stmt(q),batch:(stmts:Stmt[])=>{
  if(revokeBeforeBatch){revokeBeforeBatch=false;revoke()}
  sql.exec("BEGIN IMMEDIATE");
  try{for(const s of stmts)sql.prepare(s.query).run(...s.args as never[]);sql.exec("COMMIT")}catch(e){sql.exec("ROLLBACK");throw e}
  if(loseResponse){loseResponse=false;throw new Error("synthetic response lost after commit")}
  return Promise.resolve([]);
 }};
 const db=rawDb as unknown as D1Database;
 const store=new GuestHouseVisitStoreCandidate(db,()=>new Date(now));
 const ctx:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:actor,subject:"synthetic"}};
 const principal={userId:actor,staffMemberId:staff,externalProvider:"local_password",externalSubject:"synthetic",email:"qa@example.invalid"} as const;
 const entry={action:"CHECK_IN",centerId:center,personId:person,guestId:guest,idempotencyKey:"qa-entry",expectedGuestVersion:1,expectedPersonVersion:1} as const;
 const count=(t:string)=>sql.prepare("SELECT count(*) n FROM "+t).get()!.n;
 const deny=(e:unknown)=>(e as {httpStatus:number}).httpStatus>=400;
 await assert.rejects(store.transition({...ctx,environment:"staging"},principal,entry),deny);
 await assert.rejects(store.transition(ctx,principal,{...entry,centerId:other}),deny);
 await assert.rejects(store.transition(ctx,principal,{...entry,expectedPersonVersion:2}),deny);
 await assert.rejects(store.transition(ctx,{...principal,staffMemberId:createCanonicalId<"staff_member">()},entry),deny);
 revokeBeforeBatch=true;await assert.rejects(store.transition(ctx,principal,entry),deny);restore();
 assert.equal(count("pinoria_guest_house_visits"),0);assert.equal(count("audit_events"),0);assert.equal(count("pinoria_guest_house_visit_receipts"),0);
 sql.exec("CREATE TRIGGER fail_guest_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END;");
 await assert.rejects(store.transition(ctx,principal,entry),/synthetic audit failure/);
 assert.equal(count("pinoria_guest_house_visits"),0);assert.equal(count("pinoria_guest_house_visit_receipts"),0);
 sql.exec("DROP TRIGGER fail_guest_audit");
 loseResponse=true;const arrival=await store.transition(ctx,principal,entry);
 assert.equal(arrival.replayed,true);assert.equal(arrival.version,1);assert.equal(arrival.occurredAt,at);
 assert.equal(count("pinoria_guest_house_visits"),1);assert.equal(count("audit_events"),1);
 revoke();await assert.rejects(store.transition(ctx,principal,entry),deny);restore();
 now=out;assert.deepEqual(await store.transition(ctx,principal,entry),arrival);
 await assert.rejects(store.transition(ctx,principal,{...entry,expectedGuestVersion:2}),deny);
 await assert.rejects(store.transition(ctx,principal,{...entry,idempotencyKey:"new-key"}),deny);
 const exit:GuestVisitCommand={action:"CHECK_OUT",centerId:center,personId:person,guestId:guest,idempotencyKey:"qa-exit",expectedVisitId:arrival.visitId,expectedVersion:1,reason:"Guest departed"};
 await assert.rejects(store.transition(ctx,principal,{...exit,expectedVisitId:createCanonicalId()}),deny);
 const departure=await store.transition(ctx,principal,exit);assert.equal(departure.version,2);assert.equal(departure.replayed,false);assert.equal(departure.visitId,arrival.visitId);
 assert.deepEqual(await store.transition(ctx,principal,entry),arrival);
 assert.deepEqual(await store.transition(ctx,principal,exit),{...departure,replayed:true});
 await assert.rejects(store.transition(ctx,principal,{...exit,idempotencyKey:"duplicate-exit"}),deny);
 assert.equal(count("pinoria_guest_house_visit_receipts"),2);assert.equal(count("audit_events"),2);
 assert.equal(count("student_visits"),0);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
 // Explicit local Founder proof; protect the last active Founder with a second synthetic assignment.
 const founder=createCanonicalId<"access_user">(),backup=createCanonicalId<"access_user">(),stranger=createCanonicalId<"access_user">();
 const founderRole=createCanonicalId(),founderAssignment=createCanonicalId(),backupAssignment=createCanonicalId();
 for(const user of [founder,backup,stranger])sql.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(user,at,at);
 sql.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'founder','Founder','system','active',?,?)").run(founderRole,at,at);
 for(const [user,a] of [[founder,founderAssignment],[backup,backupAssignment]] as const)
  sql.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,effective_from,status,created_at) VALUES(?,?,?,'GLOBAL',?,'active',?)").run(a,user,founderRole,"2020-01-01T00:00:00.000Z",at);
 const founderPrincipal={...principal,userId:founder,staffMemberId:null,externalSubject:"synthetic-founder"};
 const founderContext:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:founder,subject:"synthetic-founder"}};
 const strangerPrincipal={...founderPrincipal,userId:stranger,externalSubject:"synthetic-stranger"};
 const strangerContext:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:stranger,subject:"synthetic-stranger"}};
 const founderEntry={...entry,idempotencyKey:"founder-entry"};
 const removeFounder=()=>sql.prepare("UPDATE access_role_assignments SET status='removed' WHERE id=?").run(founderAssignment);
 const restoreFounder=()=>sql.prepare("UPDATE access_role_assignments SET status='active' WHERE id=?").run(founderAssignment);
 now="2026-11-30T10:00:00.000Z";
 await assert.rejects(store.transition(strangerContext,strangerPrincipal,founderEntry),deny);
 await assert.rejects(store.transition(founderContext,{...founderPrincipal,staffMemberId:staff},founderEntry),deny);
 await assert.rejects(store.transition(founderContext,founderPrincipal,{...founderEntry,centerId:other}),deny);
 sql.prepare("UPDATE centers SET status='inactive' WHERE id=?").run(center);
 await assert.rejects(store.transition(founderContext,founderPrincipal,founderEntry),deny);
 sql.prepare("UPDATE centers SET status='active' WHERE id=?").run(center);
 const founderRaceDb={prepare:(q:string)=>new Stmt(q),batch:(stmts:Stmt[])=>{removeFounder();return rawDb.batch(stmts)}} as unknown as D1Database;
 const founderRace=new GuestHouseVisitStoreCandidate(founderRaceDb,()=>new Date(now));
 await assert.rejects(founderRace.transition(founderContext,founderPrincipal,founderEntry),deny);
 assert.equal(count("pinoria_guest_house_visit_receipts"),2);assert.equal(count("audit_events"),2);
 restoreFounder();
 const founderArrival=await store.transition(founderContext,founderPrincipal,founderEntry);
 assert.equal(founderArrival.version,1);assert.equal(founderArrival.replayed,false);
 assert.equal(count("pinoria_guest_house_visit_receipts"),3);assert.equal(count("audit_events"),3);
 removeFounder();await assert.rejects(store.transition(founderContext,founderPrincipal,founderEntry),deny);restoreFounder();
 assert.deepEqual(await store.transition(founderContext,founderPrincipal,founderEntry),{...founderArrival,replayed:true});
 now="2026-11-30T11:00:00.000Z";
 const founderExit={...exit,idempotencyKey:"founder-exit",expectedVisitId:founderArrival.visitId};
 const founderDeparture=await store.transition(founderContext,founderPrincipal,founderExit);
 assert.equal(founderDeparture.version,2);assert.equal(founderDeparture.visitId,founderArrival.visitId);
 assert.equal(count("pinoria_guest_house_visit_receipts"),4);assert.equal(count("audit_events"),4);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{sql.close()}
});
