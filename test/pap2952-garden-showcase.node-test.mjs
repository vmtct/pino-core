import {test} from "node:test";
import assert from "node:assert/strict";
import {projectScene} from "../src/modules/pinoria/application/pinoria-garden-showcase.ts";
const asset=()=>({key:"art-key",revision:3,privateId:"secret"});
const make=()=>({theme:asset(),inventory:"secret",plots:[{lane:1,slot:2,plant:asset(),pot:asset(),yield:777}],experts:[{lane:1,expert:asset(),constellation:777}]});
test("Legacy archives visual keys only",()=>{
 const raw=make(),scene=projectScene(raw);
 assert.doesNotMatch(JSON.stringify(scene),/secret|777/);
 raw.theme.revision++;
 assert.equal(scene.theme.revision,3);
 assert.deepEqual(projectScene(JSON.parse(JSON.stringify(scene))),scene);
});
test("Legacy rejects duplicate plots and expert positions",()=>{
 for(const k of ["plots","experts"]){
  const raw=make();raw[k].push(raw[k][0]);assert.throws(()=>projectScene(raw));
 }
});
test("Legacy requires versioned catalog media",()=>{
 for(const key of ["", "https://example.org/a"]){
  const raw=make();raw.theme.key=key;assert.throws(()=>projectScene(raw));
 }
 const raw=make();raw.plots[0].pot.revision=0;assert.throws(()=>projectScene(raw));
});
test("Legacy bounds lanes and slots",()=>{
 const raw=make();raw.plots[0].slot=6;assert.throws(()=>projectScene(raw));
 raw.plots[0].slot=5;raw.plots[0].lane=5;assert.throws(()=>projectScene(raw));
});
