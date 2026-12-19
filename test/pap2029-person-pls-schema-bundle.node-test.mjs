import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {components,rehearsalBundle} from "../ops/pap2029-person-pls-schema-bundle-candidate.mjs";
test("ordered bundle preserves exact reviewed component bytes and deterministic identity",()=>{
 const b=rehearsalBundle();
 assert.equal(components.length,10);
 assert.equal(new Set(components).size,10);
 assert.equal(b.sql,components.map(name=>readFileSync(new URL("../ops/"+name,import.meta.url),"utf8")).join("\n"));
 assert.deepEqual(b.manifest,components.map(name=>({name,sha256:createHash("sha256").update(readFileSync(new URL("../ops/"+name,import.meta.url))).digest("hex")})));
 assert.equal(b.sha256,createHash("sha256").update(b.sql,"utf8").digest("hex"));
 assert.deepEqual(rehearsalBundle(),b);
 assert.ok(b.sql.indexOf("CREATE TABLE candidate_person_pls_events")<b.sql.indexOf("CREATE TABLE staff_mission_assignment_candidates"));
});
