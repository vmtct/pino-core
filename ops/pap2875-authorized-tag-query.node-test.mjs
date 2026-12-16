import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { authorizedTagPredicate } from "../src/modules/global-tags/application/authorized-tag-query.ts";

import { MissionCatalogService } from "../src/modules/learning-mission/application/mission-catalog-service.ts";
import { SpecialtyV2CatalogReader } from "../src/modules/catalog/application/specialty-v2-catalog-reader.ts";

const uuid = n => "019d1000-0001-7000-8000-" + String(n).padStart(12, "0");
const red = { key: "red" };
const blue = { id: uuid(2) };
const retired = { key: "retired" };

test("tag predicates refine an authorized catalogue before pagination for both admitted kinds", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("CREATE TABLE records(id TEXT PRIMARY KEY, scope TEXT, position INTEGER);" +
    "CREATE TABLE global_tag_definitions(id TEXT PRIMARY KEY, tag_key TEXT UNIQUE, status TEXT);" +
    "CREATE TABLE global_tag_associations(record_kind TEXT, record_id TEXT, tag_id TEXT, PRIMARY KEY(record_kind,record_id,tag_id));" +
    "CREATE INDEX idx_global_tag_associations_filter ON global_tag_associations(record_kind,tag_id,record_id);");
  const definition = db.prepare("INSERT INTO global_tag_definitions VALUES (?,?,?)");
  definition.run(uuid(1),"red","ACTIVE");
  definition.run(uuid(2),"blue","ACTIVE");
  definition.run(uuid(3),"retired","ARCHIVED");
  for (let n=10;n<=15;n++) db.prepare("INSERT INTO records VALUES (?,?,?)").run(uuid(n),n===10?"outside":"inside",n);
  const attach = db.prepare("INSERT INTO global_tag_associations VALUES (?,?,?)");
  for (const [n, tag] of [[10,1],[11,3],[12,1],[13,1],[13,2],[14,2]]) attach.run("learning_mission",uuid(n),uuid(tag));
  for (const [n, tag] of [[11,2],[12,3],[13,1]]) attach.run("learning_specialty_v2",uuid(n),uuid(tag));
  function select(kind, query, offset=0, limit=20, explain=false) {
    const plan = authorizedTagPredicate(kind,query);
    const sql = (explain?"EXPLAIN QUERY PLAN ":"") + "SELECT tag_record.position FROM records tag_record" +
      " WHERE tag_record.scope=? AND " + plan.sql + " ORDER BY position LIMIT ? OFFSET ?";
    const rows = db.prepare(sql).all("inside",...plan.params,limit,offset);
    return explain ? rows.map(r=>r.detail).join("\n") : rows.map(r=>r.position);
  }
  const mission = "learning_mission", specialty = "learning_specialty_v2";
  assert.deepEqual(select(mission,{mode:"ALL",tags:[{key:" Red "},blue]}),[13]);
  assert.deepEqual(select(mission,{mode:"ALL",tags:[red,{id:uuid(1)},red]}),[12,13]);
  assert.deepEqual(select(mission,{mode:"ANY",tags:[red,blue]},1,1),[13]);
  assert.deepEqual(select(mission,{mode:"NONE",tags:[red,blue]}),[11,15]);
  assert.deepEqual(select(mission,{mode:"UNTAGGED"}),[11,15]);
  assert.deepEqual(select(mission,{mode:"UNTAGGED",visibility:"historical"}),[15]);
  assert.deepEqual(select(mission,{mode:"ANY",tags:[retired]}),[]);
  assert.deepEqual(select(mission,{mode:"ANY",tags:[retired],visibility:"historical"}),[11]);
  for (const mode of ["ALL","ANY","NONE"]) {
    assert.deepEqual(select(mission,{mode,tags:[red,{key:"missing"}]}),[]);
    assert.deepEqual(select(mission,{mode,tags:[{id:uuid(99)}]}),[]);
  }
  assert.deepEqual(select(specialty,{mode:"ANY",tags:[red,blue]}),[11,13]);
  assert.deepEqual(select(specialty,{mode:"UNTAGGED"}),[12,14,15]);
  assert.match(select(mission,{mode:"ANY",tags:[red]},0,20,true),
    /SEARCH a USING COVERING INDEX (?:idx_global_tag_associations_filter|sqlite_autoindex_global_tag_associations_1)/);
  const total = authorizedTagPredicate(mission,{mode:'ANY',tags:[red,blue]});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM records tag_record WHERE scope=? AND '+total.sql).get('inside',...total.params).n,3);

  db.exec("CREATE VIEW learning_missions AS SELECT id, scope AS path_program_id, CAST(position AS TEXT) code, 'QA' name, '[]' reconciliation_diagnostics_json FROM records;" +
    "CREATE VIEW learning_specialties_v2 AS SELECT id, scope AS path_program_id, CAST(position AS TEXT) name, NULL description, 'DRAFT' status, '[]' tags_json, 1 version, '' created_at, '' updated_at FROM records;" +
    "CREATE TABLE learning_specialty_v2_mission_links(specialty_id TEXT);");
  const d1 = {prepare: sql => ({bind: (...params) => ({all: async () => ({results:db.prepare(sql).all(...params)})})})};
  const actor = {actor:{actorType:'user',actorId:uuid(90)}};
  const denied = {actor:{actorType:'user',actorId:uuid(91)}};
  const missions = new MissionCatalogService(d1,{authorize: async (permission,id) => {
    assert.equal(permission,'READ');
    if (id!==actor.actor.actorId) throw Error('denied by catalogue');
  }});
  await assert.rejects(missions.list(denied,1,0,{tagQuery:{mode:'ANY',tags:[red]}}),/denied by catalogue/);
  assert.deepEqual((await missions.list(actor,1,1,{pathProgramId:'inside',tagQuery:{mode:'ANY',tags:[red]}})).map(row=>row.id),[uuid(13)]);
  const specialties = new SpecialtyV2CatalogReader(d1);
  assert.deepEqual((await specialties.list({pathProgramId:'inside',limit:1,offset:1,tagQuery:{mode:'ANY',tags:[red,blue]}})).map(row=>row.id),[uuid(13)]);
});

test("tag predicate rejects untrusted or unbounded inputs", () => {
  const kind="learning_mission";
  assert.throws(()=>authorizedTagPredicate("sqlite_schema",{mode:"UNTAGGED"}),{code:"TAG_QUERY_RECORD_INVALID"});
  assert.throws(()=>authorizedTagPredicate(kind,{mode:"UNTAGGED"},"raw_alias"),{code:"TAG_QUERY_RECORD_INVALID"});
  assert.throws(()=>authorizedTagPredicate(kind,{mode:"ANY",tags:Array(21).fill(red)}),{code:"TAG_QUERY_BOUND_EXCEEDED"});
  assert.throws(()=>authorizedTagPredicate(kind,{mode:"NONE",tags:[]}),{code:"TAG_QUERY_BOUND_EXCEEDED"});
  assert.throws(()=>authorizedTagPredicate(kind,{mode:"ANY",tags:[{id:"wrong"}]}),{code:"TAG_QUERY_SELECTOR_INVALID"});
  assert.throws(()=>authorizedTagPredicate(kind,{mode:"UNTAGGED",tags:[red]}),{code:"TAG_QUERY_SELECTOR_INVALID"});
});
