import { describe, expect, it } from "vitest";
import { maskParentContact, ParentDirectoryReadService } from "../src/modules/identity/application/parent-directory-read-service";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";

const parent = "00000000-0000-7000-8000-000000000010";
const center = "00000000-0000-7000-8000-000000000020";
const NOW = "2026-10-27T01:00:00.000Z";

function database() {
  const trace: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          trace.push({ sql, params });
          return {
            first() { return Promise.resolve(sql.startsWith("SELECT id FROM centers") ? { id: center } : { total: 1 }); },
            all() {
              if (sql.startsWith("SELECT pa.parent_user_id,c.display_name center_name FROM parent_center_affiliations pa ")) return Promise.resolve({results:[]});
              if (sql.includes("SELECT DISTINCT gr.parent_user_id,c.display_name")) {
                return Promise.resolve({ results: [{ parent_user_id: parent, center_name: "Center 1" }] });
              }
              return Promise.resolve({ results: [{
                id: parent, display_name: "Parent A", version: 1, created_at: NOW, updated_at: NOW,
                linked_student_count: 1, primary_contact: "+84901234567", contact_type: "PHONE"
              }] });
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  return { db, trace };
}

describe("PAP-1029 Parent Directory read security", () => {
  it("uses Can Tho local enrollment date near midnight rather than UTC calendar day", async () => {
    const { db, trace } = database();
    await new ParentDirectoryReadService(db).directory({ centerIds: [parseCanonicalId<"center">(center)], now: "2026-10-27T18:30:00.000Z" });
    for (const command of trace.filter(entry=>entry.sql.includes("guardian_relationships"))) expect(command.params).toContain("2026-10-28");
  });

  it("redacts PHONE and EMAIL in Core, not in BO", () => {
    expect(maskParentContact("+84901234567", "PHONE")).toBe("+8••••67");
    expect(maskParentContact("guardian@example.com", "EMAIL")).toBe("g•••@example.com");
    expect(maskParentContact(null, "PHONE")).toBe(null);
    expect(maskParentContact("x", "PHONE")).toBe("••••");
  });
  it("returns only bounded and masked directory data with Center SQL predicates", async () => {
    const { db, trace } = database();
    const page = await new ParentDirectoryReadService(db).directory({ centerIds: [parseCanonicalId<"center">(center)], limit: 100, offset: 0, now: NOW });
    expect(page.total).toBe(1);
    expect(page.items).toEqual([{
      id: parent, displayName: "Parent A", version: 1, createdAt: NOW, createdBy: null, updatedAt: NOW, updatedBy: null,
      maskedContact: "+8••••67", linkedStudentCount: 1, centers: ["Center 1"], attention: null,
    }]);
    expect(JSON.stringify(page)).not.toContain("+84901234567");
    expect(trace).toHaveLength(5);
    expect(trace[0]?.sql).toContain("SELECT id FROM centers");
    expect(trace[0]?.params).toContain(center);
    for (const item of trace.slice(1,4)) {
      expect(item.sql).toContain("student_center_affiliations");
      expect(item.sql).toContain("rc.center_id");
      expect(item.params).toContain(center);
      expect(item.params).toContain("2026-10-27");
      expect(item.params).toContain(NOW);
    }
    expect(trace[2]?.sql).toContain("COUNT(DISTINCT gr.student_id)");
    expect(trace[3]?.sql).toContain("sp.status='ACTIVE'");
    expect(trace[4]?.sql).toContain("parent_center_affiliations");
    expect(trace[4]?.params).toContain(center);
  });
  it("rejects invalid pagination and never queries D1 on invalid requests", async () => {
    const { db, trace } = database();
    const service = new ParentDirectoryReadService(db);
    await expect(service.directory({ limit: 101 })).rejects.toThrow(/bounded/);
    await expect(service.directory({ limit: 0 })).rejects.toThrow(/bounded/);
    await expect(service.directory({ offset: -1 })).rejects.toThrow(/bounded/);
    await expect(service.directory({ offset: 10001 })).rejects.toThrow(/bounded/);
    expect(trace).toEqual([]);
  });
});
