import {expect,it} from "vitest";
import {readPilotStages} from "../src/modules/learning-mission/application/subscription-specialty-mission-eligibility";
const scope={centerId:"01900000-0000-7000-8000-000000000001",studentId:"01900000-0000-7000-8000-000000000002",runningClassId:"class",localDate:"2026-12-26",teachingContextKey:"class:2026-12-26"};
const row={...scope,status:"ASSIGNED",contextKey:scope.teachingContextKey,missionId:"01a2ab8a-9145-731b-983c-e6f983ef2538",missionCodeSnapshot:"AC-FIX-VER-CHR-M1-02"};
function source(count=1,grant:string|null="2026-12-25",specialty="01a2a81e-4c78-70be-baf7-f9fe58cea138"){
 return {prepare(){return {bind(){return {
 first:()=>Promise.resolve({path_program_id:"01a03c6e-cc58-78f3-aa4f-3e9b3ac2afe2"}),
 all:()=>Promise.resolve({results:[{subscription_count:count,grant_start:grant,mission_id:row.missionId,code:row.missionCodeSnapshot,name:"Practice",level:1,specialty_id:specialty,prerequisite_id:null,prerequisite_completed:0}]})
 }}}}} as unknown as D1Database;
}
it("projects the current pilot stage only for a single effective grant",async()=>{
 expect(await readPilotStages(source(),scope,[row])).toMatchObject([{stage:1,specialtyCode:"J02-C1"}]);
 for(const db of [source(2),source(1,null),source(1,"2027-01-01"),source(1,"2026-12-25","other")])
  expect(await readPilotStages(db,scope,[row])).toEqual([]);
});
it("rejects cancelled, foreign and mismatched rows before accessing D1",async()=>{
 for(const patch of [{status:"CANCELLED"},{contextKey:"other"},{studentId:"other"},{centerId:"other"},{missionCodeSnapshot:"other"},{missionId:"other"}])
  expect(await readPilotStages({} as D1Database,scope,[{...row,...patch}])).toEqual([]);
});

it("publishes the PMS outline without granting additional missions",async()=>{
 const rows=await readPilotStages(source(),scope,[row]);
 expect(rows).toHaveLength(1);
 const plan=rows[0]!.roadmap;
 expect(plan.code).toBe("J02-C1-R6");
 expect(plan.stages).toHaveLength(5);
 const lessons=plan.stages.flatMap<{id:string;sessions:number}>(s=>s.lessons);
 expect(new Set(lessons.map(x=>x.id)).size).toBe(6);
 expect(lessons.reduce((n,x)=>n+x.sessions,0)).toBe(12);
 expect(plan.stages[0]?.lessons.map(x=>x.code)).toEqual([row.missionCodeSnapshot,"AC-FIX-VER-CHR-M1-03"]);
 expect(plan.stages.every(s=>s.units===s.lessons.reduce((n,x)=>n+x.sessions,0))).toBe(true);
});
