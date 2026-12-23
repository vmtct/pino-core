import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const id = n => "019a0000-0000-7000-8000-" + String(n).padStart(12,"0");
const [world, instance, self, person, learner, center, actor, seed, pot, otherCenter, otherSelf] = Array.from({length:11}, (_,i)=>id(i+1));
const now = "2026-12-20T01:20:00.000Z";
const migration = readFileSync(new URL("../migrations/0232_pinoria_garden_manual_foundation.sql", import.meta.url), "utf8");
function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE pinoria_worlds(id TEXT PRIMARY KEY);
    CREATE TABLE pinoria_world_instances(id TEXT PRIMARY KEY,world_id TEXT,student_profile_id TEXT,status TEXT,version INTEGER);
    CREATE TABLE pinoria_selfs(id TEXT PRIMARY KEY,person_id TEXT,status TEXT);
    CREATE TABLE access_users(id TEXT PRIMARY KEY);
    CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
    CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);
    CREATE TABLE student_profile_identity_view(id TEXT PRIMARY KEY,person_id TEXT,status TEXT);
  `);
  db.prepare("INSERT INTO pinoria_worlds VALUES(?)").run(world);
  db.prepare("INSERT INTO pinoria_world_instances VALUES(?,?,?,'LIVE',1)").run(instance,world,learner);
  db.prepare("INSERT INTO pinoria_selfs VALUES(?,?,'ACTIVE')").run(self,person);
  db.prepare("INSERT INTO pinoria_selfs VALUES(?,?,'ACTIVE')").run(otherSelf,id(30));
  db.prepare("INSERT INTO access_users VALUES(?)").run(actor);
  for(const c of [center,otherCenter]) db.prepare("INSERT INTO centers VALUES(?,'active')").run(c);
  db.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(learner,center);
  db.prepare("INSERT INTO student_profile_identity_view VALUES(?,?,'ACTIVE')").run(learner,person);
  db.exec(migration); db.exec(readFileSync(new URL("../migrations/0233_pinoria_garden_lifecycle.sql",import.meta.url),"utf8"));
  db.prepare("INSERT INTO pinoria_garden_templates VALUES(?,1,'ACTIVE','GARDEN-4X5','{}',?,?)").run(world,actor,now);
  for(const [item,key,kind,policy] of [[seed,"SEED-B01","SEED","QUANTITY"],[pot,"POT-01","POT","QUANTITY"],[id(70),"EX-01","EXPERT","UNIQUE"]]) {
    db.prepare("INSERT INTO pinoria_garden_items VALUES(?,?,?,?)").run(item,key,kind,policy);
    db.prepare("INSERT INTO pinoria_garden_item_revisions VALUES(?,1,?,'{}',?,?)").run(item,key,actor,now);
    db.prepare("INSERT INTO pinoria_garden_item_heads VALUES(?,1,1)").run(item);
  }
  return db;
}
import {gardenCatalog} from "../src/modules/pinoria/application/pinoria-garden-catalog.ts";
import {dispatchGardenEnvironment} from "../src/transport/bo/pinoria-garden-environment.ts";
test("Center timeline, publication, conflict, TTL, stop and audit rollback",async()=>{
 const db=setup();
 db.exec(`ALTER TABLE pinoria_selfs ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
 ALTER TABLE student_center_affiliations ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
 CREATE TABLE pinoria_world_write_assertions(write_token TEXT PRIMARY KEY,subject_kind TEXT,subject_id TEXT,expected_version INTEGER CHECK(expected_version>0));
 CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT,schema_version INTEGER);`);
 const d1={
  prepare(sql){return {bind(...args){return {sql,args,async first(){return db.prepare(sql).get(...args)??null},async all(){return {results:db.prepare(sql).all(...args)}}}}}},
  async batch(stmts){db.exec("BEGIN");try{for(const s of stmts)db.prepare(s.sql).run(...s.args);db.exec("COMMIT");return []}catch(e){db.exec("ROLLBACK");throw e}}
 };

 const context={requestId:id(61),environment:"staging",actor:{actorType:"user",actorId:actor,subject:"test"}};
 db.exec(readFileSync(new URL("../migrations/0234_pinoria_garden_catalog.sql",import.meta.url),"utf8"));

 for(const file of ["0235_pinoria_garden_roots","0238_pinoria_garden_environment"])
  db.exec(readFileSync(new URL("../migrations/"+file+".sql",import.meta.url),"utf8"));
 const roots=gardenCatalog(d1,context,async()=>({surface:"HO",role:"Founder",actorId:actor}),"roots");
 async function publish(kind,key){
  const row=await roots.write({action:"create",kind,key,name:key,config:{ttlMs:100},reason:"qa",requestKey:key});
  await roots.write({action:"publish",itemId:row.itemId,expected:1,requestKey:"pub-"+key,reason:"qa"});
  return row.itemId;
 }
 const region=await publish("REGION","CHROMIA"),weather=await publish("WEATHER","RAIN"),bee=await publish("ENCOUNTER","BEE");
 let now=100;
 const call=async(body,key,scope=center,role="Manager",proofCenter=scope)=> (await dispatchGardenEnvironment(d1,context,{userId:actor,externalProvider:"local_password"},
 {resource:{centerId:scope},path:"pinoria/garden/environment",method:body?"POST":"GET",idempotencyKey:key,body},
 async()=>({actorId:actor,centerId:proofCenter,surface:"BO",role}),{enabled:true,encounterCap:2},()=>now)).body.data;
 const initial={kind:"SEASON",rootId:region,revision:2,endMs:500,expected:0,reason:"qa"};
 await assert.rejects(call(initial,"a",center,"PA"),/denied/);
 await assert.rejects(call(initial,"a",center,"Manager",otherCenter),/denied/);
 await assert.rejects(call({...initial,rootId:weather},"bad"),/Refresh/);
 const season=await call(initial,"a");
 const event={...initial,kind:"WEATHER",rootId:weather,seasonId:season.id,endMs:200,expected:1};
 const rain=await call(event,"rain");
 now=110;assert.deepEqual(await call(event,"rain"),rain);
 assert.equal((await call()).weather.remainingMs,90);
 assert.equal((await call(null,null,otherCenter)).season,null);
 await assert.rejects(call({...event,expected:2},"overlap"),/Refresh/);
 await call({...event,expected:2,replaceId:rain.id,endMs:150},"new");
 const insect=await call({...event,kind:"ENCOUNTER",rootId:bee,expected:3},"bee");
 now=120;assert.equal((await call()).encounters.length,1);
 await call({kind:"STOP",expected:4,target:insect.id,reason:"qa"},"stop");
 assert.equal((await call()).encounters.length,0);
 now=150;assert.equal((await call()).weather,null);
 db.exec("CREATE TRIGGER block_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'audit_block'); END;");
 await assert.rejects(call({...event,expected:5},"failed"),/audit_block/);
 assert.equal((await call()).version,5);
 db.close();
});
