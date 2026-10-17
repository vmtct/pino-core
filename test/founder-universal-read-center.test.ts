import { describe, expect, it, vi } from "vitest";
import { createFounderUniversalRead } from "../src/modules/ai-data/application/founder-universal-read";

const centerA = "77777777-7777-7777-7777-777777777777";
const centerB = "88888888-8888-8888-8888-888888888888";
const termId = "99999999-9999-9999-9999-999999999999";

function dbStub() {
  const binds: unknown[][] = [];
  const sql: string[] = [];
  const db = {
    prepare(statement: string) {
      sql.push(statement);
      return {
        bind(...args: unknown[]) {
          binds.push(args);
          return {
            async all() { return { results: [] }; },
            async first() { return null; },
          };
        },
      };
    },
  };
  return { db: db as unknown as D1Database, binds, sql };
}

describe("PAP-617 center-bound founder reads", () => {
  it("fails closed without a valid center identifier", () => {
    const { db } = dbStub();
    expect(() => createFounderUniversalRead(db, "")).toThrow("UNIVERSAL_READ_CENTER_REQUIRED");
    expect(() => createFounderUniversalRead(db, "not-a-center")).toThrow("UNIVERSAL_READ_CENTER_REQUIRED");
  });
  for (const resource of ["operating_terms", "term_weeks"] as const) {
    it("scopes query and get for " + resource, async () => {
      const { db, binds, sql } = dbStub();
      const registry = createFounderUniversalRead(db, centerA);
      await registry.query({ resource, limit: 5, filters: { code: "TEST" } });
      await registry.get(resource, termId);
      expect(sql).toHaveLength(2);
      expect(sql[0]).toContain("t.center_id=?");
      expect(sql[1]).toContain("t.center_id=?");
      expect(binds[0]).toEqual([centerA, "TEST", 6, 0]);
      expect(binds[1]).toEqual([centerA, termId]);
      expect(binds.flat()).not.toContain(centerB);
    });
  }
});
