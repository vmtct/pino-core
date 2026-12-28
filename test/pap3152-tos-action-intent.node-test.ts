import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {appendTosActionIntents,parseTosActionIntents} from "../src/transport/workforce/tos-action-intent-transport";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";

const id=(n:number)=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const event=(n:number)=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const at="2026-12-28T06:00:00.000Z",center=id(1);
const principal:AccessPrincipal={userId:parseCanonicalId<"access_user">(id(2)),staffMemberId:parseCanonicalId<"staff_member">(id(3)),externalProvider:"local_password",externalSubject:"test",email:"test@example.invalid"};
const pending={id:event(1),action:"STAFF_CHECK_IN",outcome:"PENDING",at};
const blocked={id:event(2),action:"STAFF_CHECK_IN",outcome:"BLOCKED",reason:"NO_ACTIVE_ASSIGNMENT",at};
const terminal={id:event(3),attemptId:event(1),action:"STAFF_CHECK_IN",outcome:"SUCCESS",at};
const input=(events:unknown[],centerId=center)=>({centerId,expectedActorId:principal.userId,events});
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`PRAGMA foreign_keys=ON;CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY);
 CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT);
 CREATE TABLE access_roles(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE access_role_assignments(user_id TEXT,role_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT,effective_from TEXT,effective_until TEXT);
 INSERT INTO centers VALUES ('${center}','active'),('${id(4)}','active');
 INSERT INTO workforce_staff_members VALUES ('${id(3)}');
 INSERT INTO access_users VALUES ('${id(2)}','${id(3)}','active');
 INSERT INTO access_roles VALUES ('r','active');
 INSERT INTO access_role_assignments VALUES ('${id(2)}','r','CENTER','${center}','active','2026-01-01T00:00:00.000Z',NULL);`);
 sql.exec(readFileSync("migrations/0253_tos_action_intent_events.sql","utf8"));
 type Bound={first:()=>unknown;run:()=>unknown};
 const db={
  prepare(query:string){return {bind(...values:unknown[]):Bound{return {first:()=>sql.prepare(query).get(...values as never[]),run:()=>sql.prepare(query).run(...values as never[])}}}},
  batch(statements:Bound[]){sql.exec("BEGIN");try{const result=statements.map(s=>{s.run();return {success:true}});sql.exec("COMMIT");return result}catch(e){sql.exec("ROLLBACK");throw e}}
 } as unknown as D1Database;
 const rows=()=>sql.prepare("SELECT * FROM tos_action_intent_events ORDER BY event_id").all();
 return{db,sql,rows};
}
void test("strict wire observation rejects payload, fake actor, unknown action/reason, malformed timestamp and oversize",()=>{
 assert.deepEqual(parseTosActionIntents(input([pending,blocked])).events.map(x=>[x.module,x.attemptId,x.reason]),[["SHIFT",event(1),null],["SHIFT",event(2),"NO_ACTIVE_ASSIGNMENT"]]);
 for(const row of [{...pending,actorId:"spoof"},{...pending,action:"USER_EMAIL"},{...blocked,reason:"raw user name"},{...pending,at:"2026-02-31T00:00:00.000Z"},{...terminal,attemptId:event(3)},{...pending,reason:"NO_ACTIVE_ASSIGNMENT"}])assert.throws(()=>parseTosActionIntents(input([row])),/Invalid TOS action/);
 assert.throws(()=>parseTosActionIntents(input([pending,pending])),/Invalid TOS action/);
 assert.throws(()=>parseTosActionIntents(input(Array.from({length:26},(_,n)=>({...pending,id:event(n+1)})))),/Invalid TOS action/);
});
void test("observations store actor and Center from verified scope and exact replay is idempotent",async()=>{
 const{db,sql,rows}=fixture();
 try{
  assert.deepEqual(await appendTosActionIntents(db,principal,input([pending,blocked]),"request-1",at),{data:{acceptedIds:[event(1),event(2)]}});
  await appendTosActionIntents(db,principal,input([pending,blocked]),"request-2","2026-12-28T06:01:00.000Z");
  assert.equal(rows().length,2);assert.equal(rows()[0]!.actor_user_id,principal.userId);assert.equal(rows()[0]!.staff_member_id,principal.staffMemberId);assert.equal(rows()[0]!.center_id,center);
  assert.equal(rows()[0]!.request_id,"request-1");assert.equal(rows()[1]!.reason_code,"NO_ACTIVE_ASSIGNMENT");
 }finally{sql.close()}
});
void test("foreign Center, unauthorized Staff and support sessions never write",async()=>{
 const{db,sql,rows}=fixture();
 try{
  await assert.rejects(appendTosActionIntents(db,principal,input([pending],id(4)),"r",at),{httpStatus:403});
  await assert.rejects(appendTosActionIntents(db,principal,{...input([pending]),expectedActorId:id(9)},"r",at),{httpStatus:403});
  await assert.rejects(appendTosActionIntents(db,{...principal,externalProvider:"support"},input([pending]),"r",at),{httpStatus:403});
  await assert.rejects(appendTosActionIntents(db,{...principal,staffMemberId:null},input([pending]),"r",at),{httpStatus:403});
  assert.equal(rows().length,0);
 }finally{sql.close()}
});
void test("conflicting replay aborts whole batch without replacing an existing observation",async()=>{
 const{db,sql,rows}=fixture();
 try{
  await appendTosActionIntents(db,principal,input([pending]),"r",at);
  await assert.rejects(appendTosActionIntents(db,principal,input([blocked,{...pending,action:"STAFF_CHECK_OUT"}]),"r2",at),{httpStatus:409});
  assert.equal(rows().length,1);assert.equal(rows()[0]!.action_code,"STAFF_CHECK_IN");
 }finally{sql.close()}
});
void test("reported terminal outcome requires same pending attempt, is idempotent and cannot be replaced",async()=>{
 const{db,sql,rows}=fixture();
 try{
  await assert.rejects(appendTosActionIntents(db,principal,input([terminal]),"r",at),{httpStatus:409});
  await appendTosActionIntents(db,principal,input([pending,terminal]),"r2",at);
  await appendTosActionIntents(db,principal,input([terminal]),"r3",at);
  await assert.rejects(appendTosActionIntents(db,principal,input([{...terminal,id:event(4),outcome:"FAILED",reason:"COMMAND_FAILED"}]),"r4",at),{httpStatus:409});
  assert.equal(rows().length,2);assert.equal(rows()[1]!.attempt_id,event(1));
 }finally{sql.close()}
});
