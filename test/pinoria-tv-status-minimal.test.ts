import { describe, expect, it } from "vitest";
import { PinoriaTvPresentationService } from "../src/modules/pinoria/application/pinoria-tv-presentation-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

describe("PAP-665 minimal physical TV status poll", () => {
  it("reads only active ID with Center scope; never reads queue, payload, or revision", async () => {
    const center = createCanonicalId<"center">();
    const active = createCanonicalId<"pinoria_tv_presentation_event">();
    const sql: string[] = [];
    const binds: unknown[][] = [];
    const rows: Array<{ id: string } | null> = [{ id: active }, null];
    const db = {
      prepare: (statement: string) => {
        sql.push(statement);
        return {
          bind: (...args: unknown[]) => {
            binds.push(args);
            return { first: () => Promise.resolve(rows.shift() ?? null) };
          },
        };
      },
      batch: () => { throw new Error("TV status must not fetch full queue or revision"); },
    } as unknown as D1Database;
    const service = new PinoriaTvPresentationService(db);
    expect(await service.activePresentationId(center)).toBe(active);
    expect(await service.activePresentationId(center)).toBeNull();
    expect(sql).toHaveLength(2);
    expect(binds).toEqual([[center], [center]]);
    for (const query of sql) {
      expect(query).toContain("SELECT id FROM pinoria_tv_presentation_events");
      expect(query).toContain("claimed_at IS NOT NULL AND completed_at IS NULL");
      expect(query).toContain("center_id=?");
      expect(query).toContain("LIMIT 1");
      expect(query).not.toMatch(/payload_json|SUM\(|command_receipts/i);
    }
  });
});
