import {expect,it} from "vitest";
import {publish,current} from "../src/modules/learning-mission/application/pathway-registry";
import {validPlan} from "../src/modules/learning-mission/application/pathway-schema";
import {learnerPlans} from "../src/modules/learning-mission/application/subscription-specialty-mission-eligibility";
import plan from "./pap2917-fixture.json";
function storage(){
 const items=new Map<string,string>();
 return {get:(k:string)=>Promise.resolve(items.has(k)?{etag:items.get(k),json:()=>Promise.resolve(JSON.parse(items.get(k)!))}:null),
 put:(k:string,v:string,o:{onlyIf:{etagMatches?:string}})=>{
 if(items.get(k)!==o.onlyIf.etagMatches)return Promise.resolve(null);
 items.set(k,v);return Promise.resolve({});
 }} as unknown as R2Bucket;
}
it("validates arbitrary outlines and rejects duplicate lessons or incorrect totals",()=>{
 expect(validPlan(plan)).toBe(true);
 expect(validPlan({...plan,code:"another",stages:plan.stages.slice(1)})).toBe(true);
 expect(validPlan({...plan,stages:[...plan.stages,...plan.stages]})).toBe(false);
 expect(validPlan({...plan,stages:[{...plan.stages[0],units:99}]})).toBe(false);
});
it("previews, publishes, guards stale edits and rolls back as a new version",async()=>{
 const b=storage(),save=(args:Record<string,unknown>)=>publish(b,"s","path","founder",{confirm:"s",...args});
 await save({plan,expectedVersion:0,dryRun:true});
 expect(await current(b,"s")).toBeNull();
 await save({plan,expectedVersion:0});
 await expect(save({plan,expectedVersion:0})).rejects.toThrow();
 await save({plan:{...plan,title:"Updated"},expectedVersion:1});
 await save({rollback:1,expectedVersion:2});
 expect((await current(b,"s"))?.value).toMatchObject({version:3,plan});
});
it("projects only the effective specialty and path even without assignments",async()=>{
 const b=storage();
 await publish(b,"s","path","founder",{confirm:"s",plan,expectedVersion:0});
 const scope={studentId:"student",centerId:"center",runningClassId:"class",localDate:"2026-12-26"};
 const read=(results:unknown[])=>learnerPlans({prepare:()=>({bind:()=>({all:()=>Promise.resolve({results})})})} as unknown as D1Database,b,scope);
 expect(await read([])).toEqual([]);
 expect(await read([{id:"s",path:"other"}])).toEqual([]);
 expect(await read([{id:"s",path:"path"}])).toEqual([{id:"s",plan,version:1}]);
});
