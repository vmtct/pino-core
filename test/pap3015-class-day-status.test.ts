import {expect,it} from "vitest";
import {readClassDayStatus} from "../src/modules/delivery/application/class-day-status";
it("scopes both lifecycle events and never exposes evidence or hidden classes",async()=>{
 const db={prepare(sql:string){
  expect(sql).toContain("o.center_id=? AND o.local_date=?");
  expect(sql).toContain("e.center_id=o.center_id");
  expect(sql).toContain("e.kind='CLOSED'");
  return {bind(...args:string[]){
   expect(args).toEqual(["ct","2026-12-25"]);
   return {all:()=>Promise.resolve({results:["LPP","PH","AC","other"].map(classId=>({
    classId,openedBy:"Teacher",openedAt:"17:51",closedAt:classId==="AC"?"20:00":null,
    closedBy:null,media:"private",reason:"private"
   }))})};
  }};
 }} as unknown as Env["DB"];
 const rows=await readClassDayStatus(db,"ct","2026-12-25",["LPP","PH","AC","pending"]);
 expect(rows.has("other")).toBe(false);
 expect(rows.get("pending")).toBeNull();
 expect(rows.get("AC")?.closedAt).toBe("20:00");
 for(const id of ["LPP","PH"])expect(rows.get(id)).toEqual({openedBy:"Teacher",openedAt:"17:51",closedAt:null,closedBy:null});
});
