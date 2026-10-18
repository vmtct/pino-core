import { describe, expect, it } from "vitest";
import { loadOwnAssignmentRoleFacts } from "../src/transport/workforce/workforce-transport";

function roleDb() {
  const calls: Array<{sql:string; ids:unknown[]}> = [];
  const db = {
    prepare(sql:string) {
      return { bind(...ids:unknown[]) {
        calls.push({sql,ids});
        return { all: () => Promise.resolve({ results: sql.includes("workforce_shift_leader_responsibilities")
          ? [{ assignmentId:"mine",targetId:"center-a" },{assignmentId:"other",targetId:"center-b"}].filter((row)=>ids.includes(row.assignmentId))
          : [{ assignmentId:"mine",roleType:"TEACHER",targetType:"SESSION",targetId:"session-a" },{ assignmentId:"other",roleType:"FRONT_DESK",targetType:"CENTER",targetId:"center-b" }].filter((row)=>ids.includes(row.assignmentId)) }) };
      } };
    },
  } as unknown as D1Database;
  return {db,calls};
}

describe("PAP-708 own shift role facts",()=>{
  it("does not query global role tables when no authorized assignment exists",async()=>{
    const {db,calls}=roleDb();
    expect(await loadOwnAssignmentRoleFacts(db,[])).toEqual(new Map());
    expect(calls).toHaveLength(0);
  });
  it("projects only authorized assignment IDs from both canonical role stores",async()=>{
    const {db,calls}=roleDb();
    const result=await loadOwnAssignmentRoleFacts(db,["mine"]);
    expect(result.get("mine")).toEqual([
      {roleType:"TEACHER",targetType:"SESSION",targetId:"session-a"},
      {roleType:"SHIFT_LEADER",targetType:"CENTER",targetId:"center-a"},
    ]);
    expect(result.has("other")).toBe(false);
    expect(calls).toHaveLength(2);
    expect(calls.every((call)=>call.ids.length===1&&call.ids[0]==="mine"&&call.sql.includes("status='ACTIVE'"))).toBe(true);
  });
});