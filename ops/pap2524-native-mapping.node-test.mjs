import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {MissionLessonMappingRepository} from "../src/modules/learning-mission/application/mission-lesson-mapping-repository.ts";
const id=n=>"01900000-0000-7000-8000-"+String(n).padStart(12,"0"),M=id(1),U=id(2),C=id(3),T=id(4),P="4398156e-326f-818f-b5fd-ee8985581e43";
const principal={userId:U,staffMemberId:T,externalProvider:"local_password",externalSubject:"synthetic",email:"qa@example.invalid"};
const ctx={requestId:id(5),environment:"development",actor:{actorType:"user",actorId:U,subject:"synthetic"}};
function setup(){
 const sql=new DatabaseSync(":memory:");sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE learning_missions(id TEXT PRIMARY KEY,name TEXT); CREATE TABLE access_users(id TEXT PRIMARY KEY); CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER);");
 const receiptSchema=readFileSync(new URL("../migrations/0003_open_studio_delivery_foundation.sql",import.meta.url),"utf8").match(/CREATE TABLE command_receipts \([\s\S]*?\n\);/)?.[0];
 assert.ok(receiptSchema,"canonical command receipt table must be present");
 sql.exec(receiptSchema);
 sql.exec(readFileSync(new URL("../migrations/0228_learning_mission_lesson_sources.sql",import.meta.url),"utf8"));
 sql.prepare("INSERT INTO learning_missions VALUES (?,?)").run(M,"Synthetic");sql.prepare("INSERT INTO access_users VALUES (?)").run(U);
 let hook=null,allowed=true;
 class Statement{constructor(q,args=[]){this.q=q;this.args=args;}bind(...a){return new Statement(this.q,a);}first(){return Promise.resolve(sql.prepare(this.q).get(...this.args)??null);}run(){return Promise.resolve(sql.prepare(this.q).run(...this.args));}}
 const db={prepare:q=>new Statement(q),batch:async statements=>{const h=hook;hook=null;h?.();sql.exec("BEGIN");try{for(const s of statements)await s.run();sql.exec("COMMIT");return [];}catch(e){sql.exec("ROLLBACK");throw e;}}};
 const repo=new MissionLessonMappingRepository({db,allowedRoots:[P],authorizeMappingEdit:async(_ctx,p,c,m)=>{if(!allowed||p.userId!==U||c!==C||m!==M)throw Error("ACL_DENIED");}});
 const cmd=(reference=P,expectedVersion=0,key="a",fingerprint="b")=>({reference,expectedVersion,idempotencyKeyHash:key.repeat(64),requestFingerprint:fingerprint.repeat(64)});
 const update=(input=cmd(),c=C,context=ctx)=>repo.update(context,principal,c,M,input);
 const count=table=>sql.prepare("SELECT count(*) AS n FROM "+table).get().n;
 return {sql,repo,cmd,update,count,deny:()=>allowed=false,setHook:h=>hook=h};
}
test("native CAS create mapping, exact replay and unlink; single canonical record and mandatory audit",async()=>{const x=setup();try{
 assert.equal((await x.repo.readForEditor(ctx,principal,C,M)).version,0);assert.equal(await x.repo.getEditorialMapping(M),null);
 const result=await x.update();assert.equal(result.version,1);assert.equal(result.auditVerified,true);assert.equal((await x.repo.getEditorialMapping(M)).reference,P);
 const scope=x.sql.prepare("SELECT command_scope FROM command_receipts").get().command_scope;
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(["learning.mission.lesson_mapping",U,C,M])));
 assert.equal(scope,Buffer.from(digest).toString("hex"));assert.match(scope,/^[0-9a-f]{64}$/);
 assert.deepEqual(await x.update(),result);assert.equal(x.count("audit_events"),1);assert.equal(x.count("command_receipts"),1);
 assert.ok(!JSON.stringify(x.sql.prepare("SELECT payload_json FROM audit_events").all()).includes(P));
 assert.equal((await x.update(x.cmd(null,1,"c","d"))).version,2);assert.equal(await x.repo.getEditorialMapping(M),null);assert.equal(x.count("learning_mission_lesson_sources"),1);assert.equal(x.count("audit_events"),2);assert.equal(x.count("command_receipts"),2);assert.equal(x.sql.prepare("SELECT name FROM learning_missions").get().name,"Synthetic");
}finally{x.sql.close();}});
test("stale version, key reuse, invalid reference, extra field and unauthorized actor leave state unchanged",async()=>{const x=setup();try{
 await x.update();await assert.rejects(x.update(x.cmd(P,0,"c","d")),e=>e.httpStatus===409);
 await assert.rejects(x.update(x.cmd(null,1,"a","f")),e=>e.httpStatus===409);
 for(const bad of [x.cmd("https://evil.test/"+P,1,"c","d"),{...x.cmd(P,1,"c","d"),name:"unexpected"}])await assert.rejects(x.update(bad),e=>e.httpStatus===400);
 x.deny();await assert.rejects(x.update(x.cmd(null,1,"c","d")),/ACL_DENIED/);
 assert.equal(x.count("audit_events"),1);assert.equal(x.count("command_receipts"),1);assert.equal((await x.repo.getEditorialMapping(M)).reference,P);
}finally{x.sql.close();}});
test("concurrent CAS guard rolls back failed audit and receipt",async()=>{const x=setup();try{await x.update();x.setHook(()=>x.sql.exec("UPDATE learning_mission_lesson_sources SET version=2"));await assert.rejects(x.update(x.cmd(null,1,"c","d")),e=>e.httpStatus===409);assert.equal(x.count("audit_events"),1);assert.equal(x.count("command_receipts"),1);assert.equal((await x.repo.getEditorialMapping(M)).revision,"2");}finally{x.sql.close();}});
test("support, production and anonymous context forbidden without writes",async()=>{const x=setup();try{for(const c of [{...ctx,environment:"production"},{...ctx,actor:{actorType:"public_anonymous"}},{...ctx,actor:{...ctx.actor,support:{mode:"VIEW"}}}])await assert.rejects(x.update(x.cmd(),C,c),e=>e.httpStatus===403);assert.equal(x.count("learning_mission_lesson_sources"),0);assert.equal(x.count("audit_events"),0);}finally{x.sql.close();}});

import {dispatchBoMissionLessonMappingCandidate} from "../src/transport/bo/mission-lesson-mapping-candidate.ts";
test("native BO surface + field-only transport computes server replay, rejects extra field and wrong method",async()=>{const x=setup();try{
 let admitted=true;const access={authorizeSurfaceEntry:async(p,s)=>{if(!admitted||p.userId!==U||s!=="BO")throw Error("BO_SURFACE_DENIED");}};
 const path="learning/missions/"+M+"/lesson-source",dispatch=(method,path2=path,body,idempotencyKey)=>dispatchBoMissionLessonMappingCandidate(x.repo,ctx,access,principal,{method,path:path2,...(body===undefined?{}:{body}),...(idempotencyKey?{idempotencyKey}:{})});
 assert.equal((await dispatch("GET",path+"?centerId="+C)).body.data.version,0);
 const payload={centerId:C,reference:P,expectedVersion:0};const a=await dispatch("PATCH",path,payload,"synthetic-key");assert.equal(a.body.data.version,1);assert.deepEqual(await dispatch("PATCH",path,payload,"synthetic-key"),a);
 await assert.rejects(dispatch("POST",path,payload,"synthetic-key"),e=>e.httpStatus===400);
 await assert.rejects(dispatch("PATCH",path,{...payload,name:"unexpected"},"other-key"),e=>e.httpStatus===400);
 admitted=false;await assert.rejects(dispatch("GET",path+"?centerId="+C),/BO_SURFACE_DENIED/);assert.equal(x.count("audit_events"),1);
}finally{x.sql.close();}});
