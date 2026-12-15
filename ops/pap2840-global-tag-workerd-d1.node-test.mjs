/** PAP-2839/PAP-2840: actual local workerd D1, no Staging credentials or binding. */
import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {executeFounderRequest} from "../src/transport/founder/founder-transport.ts";

const id=n=>"019d1000-0001-7000-8000-"+String(n).padStart(12,"0");
const at="2020-01-01T00:00:00.000Z";
const actor={actorType:"founder",subject:id(1)};
const root="global-tags/definitions";
const draft={key:"fixed",label:"Fixed",color:"neutral"};
const create={method:"POST",path:root,body:draft,idempotencyKey:"create-1"};
const source=path=>readFileSync(new URL(path,import.meta.url),"utf8");

async function setup(t){
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('local-only')}}",
    compatibilityDate:"2025-01-01",d1Databases:{DB:"pap2839-synthetic-local-only"},d1Persist:false,host:"127.0.0.1",port:0}));
  t.after(async()=>await mf.dispose());
  const DB=await mf.getD1Database("DB");
  // Use the original migration SQL; SQLite merely enumerates complete statements
  // including trigger bodies. Execution under test is entirely local workerd D1.
  const parser=new DatabaseSync(":memory:");
  let statements;
  try{
    parser.exec(source("../migrations/0001_platform_foundation.sql"));
    parser.exec(source("../migrations/0009_tos_access_control.sql"));
    parser.exec(source("../migrations/0224_global_tag_registry.sql"));
    statements=parser.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all().map(x=>x.sql);
  }finally{parser.close();}
  await DB.batch(statements.map(sql=>DB.prepare(sql)));
  for(const n of [1,4,5]){
    await DB.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(id(n),at,at).run();
  }
  await DB.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'founder','Founder','system','active',?,?)").bind(id(2),at,at).run();
  await DB.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'manager','Manager','custom','active',?,?)").bind(id(6),at,at).run();
  for(const [n,user,role] of [[3,1,2],[7,4,2],[8,5,6]]){
    await DB.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,effective_from,status,created_at) VALUES(?,?,?,'GLOBAL',?,'active',?)").bind(id(n),id(user),id(role),at,at).run();
  }
  const env={APP_ENV:"development",DB};
  const call=(request,who=actor,override=env)=>executeFounderRequest(override,request,who);
  const counts=async()=>Promise.all(["global_tag_definitions","audit_events","global_tag_command_receipts"].map(async name=>(await DB.prepare("SELECT count(*) n FROM "+name).first()).n));
  return {DB,env,call,counts};
}

test("actual workerd D1: native create, replay, ACL, concurrent CAS and rollback",async t=>{
  const {DB,env,call,counts}=await setup(t);
  const c=await call(create);assert.equal(c.status,201,JSON.stringify(c.body));
  const tag=c.body.data.definition.id;
  assert.equal((await call(create)).body.data.replayed,true);
  assert.equal((await call({...create,body:{...draft,label:"changed payload"}})).status,409);
  assert.equal((await call({method:"GET",path:root})).body.data.items.length,1);
  assert.equal((await call(create,{actorType:"founder",subject:id(5)})).status,403);
  assert.equal((await call(create,actor,{...env,APP_ENV:"production"})).status,403);
  assert.deepEqual(await counts(),[1,1,1]);
  const patch=(key,label,expectedVersion)=>({method:"PATCH",path:root+"/"+tag,idempotencyKey:key,body:{label,expectedVersion}});
  const both=await Promise.all([call(patch("cas-a","Alpha",1)),call(patch("cas-b","Beta",1))]);
  assert.deepEqual(both.map(x=>x.status).sort(),[200,409],JSON.stringify(both));
  assert.deepEqual(await counts(),[1,2,2]);
  await DB.prepare("CREATE TRIGGER test_fail_receipt BEFORE INSERT ON global_tag_command_receipts BEGIN SELECT RAISE(ABORT,'TEST_RECEIPT_FAILURE'); END").run();
  const fail=await call(patch("rollback","must rollback",2));assert.equal(fail.status,500,JSON.stringify(fail.body));
  assert.deepEqual(await counts(),[1,2,2]);assert.equal((await call({method:"GET",path:root+"/"+tag})).body.data.version,2);
  await DB.prepare("DROP TRIGGER test_fail_receipt").run();
  // Actual schema protects the last active Founder. A second synthetic Founder
  // exists so the fixture can remove the first assignment before the D1 batch.
  let revoked=false;
  const racedDB={prepare:DB.prepare.bind(DB),batch:async statements=>{
    if(!revoked){revoked=true;await DB.prepare("UPDATE access_role_assignments SET status='removed' WHERE id=?").bind(id(3)).run();}
    return DB.batch(statements);
  }};
  const race=await call(patch("race","must deny",2),actor,{...env,DB:racedDB});
  assert.equal(race.status,403,JSON.stringify(race.body));assert.deepEqual(await counts(),[1,2,2]);
  const other={actorType:"founder",subject:id(4)};
  const a=await call({method:"POST",path:root+"/"+tag+"/archive",idempotencyKey:"archive",body:{expectedVersion:2}},other);
  assert.equal(a.status,200,JSON.stringify(a.body));assert.equal(a.body.data.definition.status,"ARCHIVED");
  assert.equal((await call({method:"GET",path:root},other)).body.data.items.length,0);
  assert.equal((await call(create,other)).status,409);
  assert.deepEqual(await counts(),[1,3,3]);
});
