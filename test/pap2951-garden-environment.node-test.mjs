import {test} from "node:test";
import assert from "node:assert/strict";
import {planGardenEvent as add,gardenEnvironmentAt as view} from "../src/modules/pinoria/application/pinoria-garden-environment.ts";
const season={id:"s",center:"A",kind:"SEASON",seasonId:"s",definition:"CHROMIA",revision:1,start:10,end:100};
const rain={...season,id:"r",kind:"WEATHER",definition:"Rain",start:20,end:50};
const rows=add("A",add("A",[],season,0),rain,10);
test("server boundary, season retention and Center isolation",()=>{
 assert.equal(view("A",rows,20,1).weather.remainingMs,30);
 assert.equal(view("A",rows,50,1).weather,null);
 assert.equal(view("B",rows,20,1).season,null);
 assert.equal(view("A",rows,100,1).season,null);
});
test("replacement requires exact prior id and never rewrites old snapshot",()=>{
 const sun={...rain,id:"sun",definition:"Sun",start:30,end:80};
 const before=view("A",rows,29,2);
 assert.throws(()=>add("A",rows,sun,30));
 assert.throws(()=>add("A",rows,sun,30,"wrong"));
 const changed=add("A",rows,sun,30,"r");
 assert.equal(view("A",changed,30,2).weather.id,"sun");
 assert.equal(before.weather.end,50);assert.equal(rows[1].end,50);
});
test("encounter cap is presentation only, no cross-season or retroactive activation",()=>{
 const bee={...rain,kind:"ENCOUNTER",definition:"Bee",id:"bee",end:36};
 const events=add("A",rows,bee,20);
 assert.equal(view("A",events,35,0).encounters.length,0);
 assert.equal(view("A",events,35,1).encounters.length,1);
 assert.equal(view("A",events,36,1).encounters.length,0);
 for(const patch of [{end:101},{start:19},{end:20},{center:"B"},{revision:0}])assert.throws(()=>add("A",rows,{...bee,...patch},20));
});
