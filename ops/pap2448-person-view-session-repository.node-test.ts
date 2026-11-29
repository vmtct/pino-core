// Actual disposable SQLite schema, with a minimal D1 statement adapter; not hosted D1 proof.
import { DatabaseSync } from "node:sqlite";
import { readFileSync,readdirSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequestContext } from "../src/app/request-context";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { parsePersonViewSelection,type PersonViewEligibleContext } from "../src/modules/access-control/application/person-view-eligibility";
import { planPersonViewIssue,planPersonViewActivation,planPersonViewRevocation } from "../src/modules/access-control/domain/person-view-session-plan";
import { PersonViewSessionRepository } from "../src/modules/access-control/infrastructure/d1/person-view-session-repository";

void test("PAP-2448 repository CAS, exact digest, environment, replay, revoke and secret-free readback",async()=>{
 const db=new DatabaseSync(":memory:");
 try{
  const dir=new URL("../migrations/",import.meta.url);
  for(const f of readdirSync(dir).filter(n=>/^\d{4}_.+\.sql$/.test(n)).sort()) db.exec(readFileSync(new URL(f,dir),"utf8"));
  db.exec("PRAGMA foreign_keys=ON");
  db.exec(readFileSync(new URL("./pap2448-person-view-session-candidate.sql",import.meta.url),"utf8"));
  const now="2026-11-29T03:00:00.000Z",at="2026-11-29T03:00:01.000Z",end="2026-11-29T03:15:00.000Z";
  const actorUserId=createCanonicalId<"access_user">(),other=createCanonicalId<"access_user">(),personId=createCanonicalId<"person">(),guestId=createCanonicalId<"mytime_guest">();
  const context=createRequestContext("development"),foreign=createRequestContext("staging");
  for(const id of [actorUserId,other]) db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(id,now,now);
  db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").run(personId,now,now);
  const proof={userId:actorUserId,verifiedAt:now,proofRef:"staff-password-verification:"+createCanonicalId<"staff_password_verification">()};
  db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,'user',?,'ACCESS_STAFF_PASSWORD_REVERIFIED','access_user',?,'succeeded','development',?)").run(createCanonicalId<"audit_event">(),now,context.requestId,actorUserId,actorUserId,JSON.stringify({proofRef:proof.proofRef,verifiedAt:now}));
  const target:PersonViewEligibleContext={selection:parsePersonViewSelection({personId,actorId:guestId,actorKind:"GUEST",surface:"PINER",program:"MYTIME",studentId:null}),readScope:{kind:"PINER_PRIVATE_PORTFOLIO",program:"MYTIME",subjectPersonId:personId,studentId:null},subjectAccessUserId:null};
  const authority={actorUserId,target};
  const s=planPersonViewIssue({sessionId:createCanonicalId<"person_view_session">(),authority,proof,reason:"Synthetic support",now})!;
  const adapter={prepare(sql:string){return {bind(...args:(string|number|null)[]){return {run:()=>Promise.resolve({success:true,meta:{changes:Number(db.prepare(sql).run(...args).changes)}}),first:()=>Promise.resolve(db.prepare(sql).get(...args)??null)}}}}} as unknown as D1Database;
  const repo=new PersonViewSessionRepository(adapter);
  const launch="a".repeat(64),active="b".repeat(64),wrong="c".repeat(64);
  await repo.issue(context,s,launch);
  assert.deepEqual(await repo.findOwned(context,s.sessionId,actorUserId),s);
  assert.equal(await repo.findOwned(foreign,s.sessionId,actorUserId),null);
  assert.equal(await repo.findOwned(context,s.sessionId,other),null);
  assert.equal(await repo.findActive(context,s.sessionId,actorUserId,active,at),null);
  const activation=planPersonViewActivation(s,authority,at)!;
  assert.equal(await repo.activate(context,activation,wrong,active),false);
  assert.equal(await repo.activate(foreign,activation,launch,active),false);
  assert.equal(await repo.activate(context,activation,launch,active),true);
  assert.equal(await repo.activate(context,activation,launch,active),false);
  assert.equal(await repo.findActive(context,s.sessionId,actorUserId,wrong,at),null);
  assert.equal(await repo.findActive(context,s.sessionId,actorUserId,active,end),null);
  const snapshot=await repo.findActive(context,s.sessionId,actorUserId,active,at);
  assert.deepEqual(snapshot,activation.next);
  assert.ok(!JSON.stringify(snapshot).includes(active)&&!JSON.stringify(snapshot).includes(launch));
  const revoked=planPersonViewRevocation(activation.next,actorUserId,end)!;
  assert.equal(await repo.revoke(context,revoked),true);
  assert.equal(await repo.revoke(context,revoked),false);
  assert.equal(await repo.findActive(context,s.sessionId,actorUserId,active,at),null);
  assert.deepEqual(db.prepare("SELECT action FROM audit_events WHERE subject_id=? ORDER BY occurred_at").all(s.sessionId).map(r=>r.action),["PERSON_VIEW_ISSUED","PERSON_VIEW_ACTIVATED","PERSON_VIEW_REVOKED"]);
 }finally{db.close();}
});
