import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
const root=new URL("../",import.meta.url);
const sql=path=>readFileSync(new URL(path,root),"utf8");
test("PAP-1251 migration preserves every v1 row and enforces strict fallback and identity",()=>{
 const db=new DatabaseSync(":memory:");
 try{
  db.exec("PRAGMA foreign_keys=ON");
  for(const table of ["display_runtime_sessions","centers","display_definitions","display_devices"])
    db.exec("CREATE TABLE "+table+"(id TEXT PRIMARY KEY NOT NULL)");
  for(const [table,id] of [
    ["display_runtime_sessions","session1"],["display_runtime_sessions","session2"],
    ["centers","center1"],["display_definitions","display1"],["display_devices","device1"]
  ])db.prepare("INSERT INTO "+table+"(id) VALUES(?)").run(id);
  db.exec(sql("migrations/0137_pinoria_tv_runtime_observations.sql"));
  const digest="a".repeat(64),at="2026-11-01T03:00:00Z";
  db.prepare("INSERT INTO pinoria_tv_runtime_observations(session_id,center_id,display_id,device_id,build_digest,applied_config_revision,asset_status,received_at) VALUES (?,?,?,?,?,?,?,?)")
    .run("session1","center1","display1","device1",digest,3,"READY",at);
  const before=db.prepare("SELECT * FROM pinoria_tv_runtime_observations").all();
  db.exec(sql("migrations/0161_pinoria_tv_fallback_observations.sql"));
  const after=db.prepare("SELECT * FROM pinoria_tv_runtime_observations").all();
  assert.equal(after.length,before.length);
  assert.deepEqual(after.map(({config_source,...rest})=>({...rest})),before.map(r=>({...r})));
  assert.equal(after[0].config_source,"PUBLISHED");
  const insert=(session,source,revision,center="center1")=>
    db.prepare("INSERT INTO pinoria_tv_runtime_observations(session_id,center_id,display_id,device_id,build_digest,config_source,applied_config_revision,asset_status,received_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(session,center,"display1","device1",digest,source,revision,"UNKNOWN",at);
  insert("session2","FALLBACK",0);
  assert.deepEqual({...db.prepare("SELECT config_source,applied_config_revision FROM pinoria_tv_runtime_observations WHERE session_id='session2'").get()},
    {config_source:"FALLBACK",applied_config_revision:0});
  for(const [source,revision] of [["PUBLISHED",0],["FALLBACK",1],["UNKNOWN",0],["PUBLISHED",-2]])
    assert.throws(()=>db.prepare("UPDATE pinoria_tv_runtime_observations SET config_source=?,applied_config_revision=? WHERE session_id='session2'").run(source,revision),/CHECK/);
  assert.throws(()=>db.exec("UPDATE pinoria_tv_runtime_observations SET device_id='forged' WHERE session_id='session2'"),
    /PINORIA_TV_OBSERVATION_IDENTITY_IMMUTABLE/);
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='index' AND name='idx_pinoria_tv_runtime_observations_center_fresh'").get().n,1);
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='trigger' AND name='pinoria_tv_runtime_observation_identity_immutable'").get().n,1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});
