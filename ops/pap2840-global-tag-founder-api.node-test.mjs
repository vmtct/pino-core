/** PAP-2840 — real native AccessService and SQLite synthetic persistence. */
import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {executeFounderRequest} from "../src/transport/founder/founder-transport.ts";
import {dispatchFounderGlobalTags} from "../src/transport/founder/founder-global-tags.ts";
import {getPermissionDefinition} from "../src/modules/access-control/domain/permission-registry.ts";
const uuid=n=>"019d1000-0001-7000-8000-"+String(n).padStart(12,"0");
const actor={actorType:"founder",subject:uuid(1)};
const context={actor,requestId:uuid(9),environment:"development"};
const root="global-tags/definitions";
const draft={key:"fixed",label:"Fixed",color:"neutral"};
const status=(n,msg)=>e=>e.httpStatus===n&&(!msg||e.message===msg);
function setup(t){
 const sql=new DatabaseSync(":memory:");t.after(()=>sql.close());
 sql.exec(readFileSync(new URL("../migrations/0001_platform_foundation.sql",import.meta.url),"utf8"));
 sql.exec(`CREATE TABLE access_users(id TEXT PRIMARY KEY,status TEXT,staff_member_id TEXT);
 CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT,role_type TEXT,status TEXT);
 CREATE TABLE access_role_assignments(id TEXT PRIMARY KEY,user_id TEXT,role_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT,effective_from TEXT,effective_until TEXT);
 CREATE TABLE access_permissions(id TEXT PRIMARY KEY,permission_key TEXT);
 CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);`);
 sql.prepare("INSERT INTO access_users VALUES (?,'active',NULL)").run(actor.subject);
 sql.prepare("INSERT INTO access_roles VALUES (?,'founder','system','active')").run(uuid(2));
 sql.prepare("INSERT INTO access_role_assignments VALUES (?,?,?,'GLOBAL',NULL,'active','2000-01-01T00:00:00Z',NULL)").run(uuid(3),actor.subject,uuid(2));
 sql.exec(readFileSync(new URL("../migrations/0224_global_tag_registry.sql",import.meta.url),"utf8"));
 let beforeBatch=null,queue=Promise.resolve();
 const DB={prepare(query){const stmt=(params)=>({first:async()=>sql.prepare(query).get(...params)??null,all:async()=>({results:sql.prepare(query).all(...params)}),run:()=>sql.prepare(query).run(...params)});return {...stmt([]),bind(...params){return stmt(params)}}},
 batch(statements){const run=()=>{if(beforeBatch){beforeBatch();beforeBatch=null;}sql.exec("BEGIN");try{const r=statements.map(x=>x.run());sql.exec("COMMIT");return r;}catch(e){sql.exec("ROLLBACK");throw e;}};
 const p=queue.then(run,run);queue=p.catch(()=>{});return p;}};
 const env={DB,APP_ENV:"development"};
 return {sql,env,call:(request,a=actor,c=context)=>dispatchFounderGlobalTags(env,request,a,c),
  revokeBeforeBatch:()=>{beforeBatch=()=>sql.exec("UPDATE access_role_assignments SET status='removed'");}};
}
const create={method:"POST",path:root,body:draft,idempotencyKey:"create-1"};
const count=sql=>sql.prepare("SELECT count(*) n FROM global_tag_definitions").get().n;
test("feature keys registered with GLOBAL only and distinct read/write",()=>{
 const view=getPermissionDefinition("global_tag.definition.view"),manage=getPermissionDefinition("global_tag.definition.manage");
 assert.equal(view.accessKind,"read");assert.equal(manage.accessKind,"mutation");assert.deepEqual(manage.allowedScopes,["GLOBAL"]);
});
test("active native Founder creates, reads, patches, archives and replays",async t=>{
 const {call,sql}=setup(t);const r=await call(create);assert.equal(r.status,201);
 const id=r.body.data.definition.id;const replay=await call(create);assert.equal(replay.status,200);assert.equal(replay.body.data.replayed,true);
 assert.equal((await call({method:"GET",path:root})).body.data.items.length,1);
 assert.equal((await call({method:"PATCH",path:root+"/"+id,body:{expectedVersion:1,label:"Changed"},idempotencyKey:"patch"})).body.data.definition.version,2);
 assert.equal((await call({method:"POST",path:root+"/"+id+"/archive",body:{expectedVersion:2},idempotencyKey:"archive"})).body.data.definition.status,"ARCHIVED");
 assert.equal((await call({method:"GET",path:root})).body.data.items.length,0);assert.equal(count(sql),1);
});
test("non-Founder, mismatched context and invalid subject denied before data",async t=>{
 const {call,sql}=setup(t);
 for(const a of [{actorType:"user",subject:actor.subject},{actorType:"founder",subject:uuid(4)},{actorType:"founder",subject:"invalid"}])
  await assert.rejects(()=>call(create,a),status(403));
 await assert.rejects(()=>call(create,actor,{...context,actor:undefined}),status(403));assert.equal(count(sql),0);
});
for(const [name,change] of [["Manager","UPDATE access_roles SET role_key='manager'"],["Staff","UPDATE access_roles SET role_key='staff'"],
 ["inactive user","UPDATE access_users SET status='suspended'"],["custom Founder lookalike","UPDATE access_roles SET role_type='custom'"],
 ["Center-only","UPDATE access_role_assignments SET scope_type='CENTER',scope_id='center'"],["expired","UPDATE access_role_assignments SET effective_until='2001-01-01T00:00:00Z'"],
 ["revoked","UPDATE access_role_assignments SET status='removed'"]]){
 test(name+" denied even through private dispatcher",async t=>{const {sql,call}=setup(t);sql.exec(change);await assert.rejects(()=>call(create),status(403));await assert.rejects(()=>call({method:"GET",path:root}),status(403));assert.equal(count(sql),0);});
}
test("revocation between authorization and commit aborts whole batch",async t=>{
 const {sql,call,revokeBeforeBatch}=setup(t);revokeBeforeBatch();await assert.rejects(()=>call(create),status(403));
 assert.equal(count(sql),0);assert.equal(sql.prepare("SELECT count(*) n FROM audit_events").get().n,0);
});
test("strict method, query, DTO and idempotency boundaries",async t=>{
 const {sql,call}=setup(t);
 for(const req of [{...create,idempotencyKey:""},{...create,path:root+"?centerId=1"},{...create,body:{...draft,actorId:actor.subject}},{method:"GET",path:root+"?limit=10&limit=20"}])
  await assert.rejects(()=>call(req),e=>e.httpStatus===400);
 await assert.rejects(()=>call({method:"DELETE",path:root}),status(405));assert.equal(count(sql),0);
});
test("production and environment mismatch denied, unknown route unhandled",async t=>{
 const {env,call,sql}=setup(t);
 await assert.rejects(()=>dispatchFounderGlobalTags({...env,APP_ENV:"production"},create,actor,{...context,environment:"production"}),status(403));
 await assert.rejects(()=>call(create,actor,{...context,environment:"staging"}),status(403));
 assert.equal(await call({method:"GET",path:"other/definitions"}),null);assert.equal(count(sql),0);
});

test("mounted native Founder dispatcher returns typed create/list and denial",async t=>{
 const {env,sql}=setup(t);
 const c=await executeFounderRequest(env,create,actor);
 assert.equal(c.status,201);assert.equal(c.body.data.definition.key,"fixed");
 const l=await executeFounderRequest(env,{method:"GET",path:root},actor);
 assert.equal(l.status,200);assert.equal(l.body.data.items.length,1);
 sql.exec("UPDATE access_role_assignments SET status='removed'");
 const denied=await executeFounderRequest(env,{method:"GET",path:root},actor);
 assert.equal(denied.status,403);assert.equal(denied.body.error.code,"ACCESS_PERMISSION_DENIED");
 assert.equal(count(sql),1);
});