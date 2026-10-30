import { describe, expect, it } from "vitest";
import { loadOwnAssignmentRoleFacts } from "../src/transport/workforce/workforce-transport";

function roleDb() {
  const calls: Array<{ sql: string; ids: unknown[] }> = [];
  const db = {
    prepare(sql: string) {
      return { bind(...ids: unknown[]) {
        calls.push({ sql, ids });
        const rows = sql.includes("workforce_shift_leader_responsibilities")
          ? [{ assignmentId: "mine", targetId: "center-a" }, { assignmentId: "other", targetId: "center-b" }]
          : sql.includes("workforce_running_class_responsibilities")
          ? [
              { assignmentId: "mine", roleType: "TEACHER", targetId: "class-a" },
              { assignmentId: "mine", roleType: "TEACHING_ASSISTANT", targetId: "class-b" },
              { assignmentId: "other", roleType: "TEACHING_ASSISTANT", targetId: "private-class" },
            ]
          : [
              { assignmentId: "mine", roleType: "TEACHER", targetType: "SESSION", targetId: "session-a" },
              { assignmentId: "other", roleType: "FRONT_DESK", targetType: "CENTER", targetId: "center-b" },
            ];
        return { all: () => Promise.resolve({ results: rows.filter((row) => ids.includes(row.assignmentId)) }) };
      } };
    },
  } as unknown as D1Database;
  return { db, calls };
}

describe("PAP-1128 own shift role facts", () => {
  it("does not query global role tables when no authorized assignment exists", async () => {
    const { db, calls } = roleDb();
    expect(await loadOwnAssignmentRoleFacts(db, [])).toEqual(new Map());
    expect(calls).toHaveLength(0);
  });
  it("projects legacy, leader, Teacher/TA RunningClass roles only for self-authorized assignment IDs", async () => {
    const { db, calls } = roleDb();
    const result = await loadOwnAssignmentRoleFacts(db, ["mine"]);
    expect(result.get("mine")).toEqual([
      { roleType: "TEACHER", targetType: "SESSION", targetId: "session-a" },
      { roleType: "SHIFT_LEADER", targetType: "CENTER", targetId: "center-a" },
      { roleType: "TEACHER", targetType: "RUNNING_CLASS", targetId: "class-a" },
      { roleType: "TEACHING_ASSISTANT", targetType: "RUNNING_CLASS", targetId: "class-b" },
    ]);
    expect(result.has("other")).toBe(false);
    expect(calls).toHaveLength(3);
    expect(calls.every((call) => call.ids.length === 1 && call.ids[0] === "mine" && call.sql.includes("status='ACTIVE'"))).toBe(true);
    expect(calls[2]?.sql).toContain("workforce_running_class_responsibilities");
  });
});
