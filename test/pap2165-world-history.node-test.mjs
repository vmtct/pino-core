import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {worldHistorySql} from "../src/modules/pinoria/application/world-history.ts";
test("PAP-2165 exact history excludes other World, instance, denied, and unproven layer",()=>{
 const db=new DatabaseSync(":memory:");
 try{
  db.exec(readFileSync(new URL("../migrations/0001_platform_foundation.sql",import.meta.url),"utf8"));
  db.exec("CREATE TABLE pinoria_world_scenes(id TEXT,world_id TEXT);CREATE TABLE pinoria_world_scene_layers(id TEXT,scene_id TEXT)");
  const id=n=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
  const w=id(1),other=id(2),s=id(3),deleted=id(4),foreign=id(5),layer=id(6),gone=id(7),unproven=id(8);
  db.prepare("INSERT INTO pinoria_world_scenes VALUES(?,?),(?,?)").run(s,w,foreign,other);
  db.prepare("INSERT INTO pinoria_world_scene_layers VALUES(?,?)").run(layer,s);
  let n=100;
  const write=(action,type,subject,payload={},outcome="succeeded")=>db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(?,?,?,'user',?,?,?,?,?,'development',?,1)").run(id(n++),"2026-11-18T10:00:00Z",id(90),id(91),action,type,subject,outcome,JSON.stringify(payload));
  write("PINORIA_WORLD_CREATED","pinoria_world",w);
  write("PINORIA_WORLD_SCENE_CREATED","pinoria_world_scene",deleted,{worldId:w});
  write("PINORIA_WORLD_SCENE_DELETED","pinoria_world_scene",deleted,{worldId:w});
  write("PINORIA_WORLD_LAYER_CREATED","pinoria_world_scene_layer",gone,{sceneId:deleted});
  write("PINORIA_WORLD_LAYER_DELETED","pinoria_world_scene_layer",gone,{sceneId:deleted});
  write("PINORIA_WORLD_LAYER_UPDATED","pinoria_world_scene_layer",layer);
  write("PINORIA_WORLD_SCENE_SAVED","pinoria_world_scene",s);
  write("PINORIA_WORLD_CREATED","pinoria_world",other);
  write("PINORIA_WORLD_SCENE_UPDATED","pinoria_world_scene",foreign);
  write("PINORIA_WORLD_LAYER_UPDATED","pinoria_world_scene_layer",unproven,{sceneId:foreign});
  write("PINORIA_WORLD_INSTANCE_GRANTED","pinoria_world_instance",w);
  write("PINORIA_WORLD_UPDATED","pinoria_world",w,{},"denied");
  const actions=["PINORIA_WORLD_CREATED","PINORIA_WORLD_UPDATED","PINORIA_WORLD_SCENE_CREATED","PINORIA_WORLD_SCENE_UPDATED","PINORIA_WORLD_SCENE_SAVED","PINORIA_WORLD_SCENE_DELETED","PINORIA_WORLD_LAYER_CREATED","PINORIA_WORLD_LAYER_UPDATED","PINORIA_WORLD_LAYER_DELETED"];
  const rows=db.prepare(worldHistorySql).all(w,w,...actions,w);
  assert.equal(rows.length,7);assert.equal(rows[0].action,"PINORIA_WORLD_SCENE_SAVED");assert(rows.every(r=>!Object.hasOwn(r,"payload_json")));
  for(let i=0;i<105;i++)write("PINORIA_WORLD_UPDATED","pinoria_world",w);
  assert.equal(db.prepare(worldHistorySql).all(w,w,...actions,w).length,101);
 }finally{db.close()}
});

import {dispatchHoWorldTransport} from "../src/transport/ho/pinoria-world-transport.ts";
test("PAP-2165 exact HO read admission denies before any DB",async()=>{
 const id="019a0000-0000-7000-8000-000000000001",path="pinoria/worlds/"+id+"/history";
 const principal={externalProvider:"local_password"},events=[];
 const env={DB:{prepare(){throw Error("DB_NOT_EXPECTED")}}};
 const access={async authorizeFounderHo(){events.push("HO")},async authorize(p,k,s){events.push(k);assert.deepEqual(s,{});throw Error("VIEW_DENIED")}};
 await assert.rejects(()=>dispatchHoWorldTransport(env,{},access,principal,{method:"GET",path}),/VIEW_DENIED/);
 assert.deepEqual(events,["HO","pinoria.world.view"]);
 events.length=0;
 for(const method of ["POST","PUT","PATCH","DELETE"])assert.equal(await dispatchHoWorldTransport(env,{},access,principal,{method,path}),null);
 assert.equal(await dispatchHoWorldTransport(env,{},access,principal,{method:"GET",path:"pinoria/worlds/invalid/history"}),null);
 await assert.rejects(()=>dispatchHoWorldTransport(env,{},access,{externalProvider:"staff_pin"},{method:"GET",path}),e=>e.httpStatus===403);
 assert.equal(events.length,0);
});
