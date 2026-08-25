import { describe, expect, it } from "vitest";

import {
  NOTION_WAVE1A_SNAPSHOT_SCHEMA_VERSION,
  dryRunNotionWave1ASnapshot,
  parseNotionWave1ASnapshot,
} from "../src/ops/notion-wave1a-snapshot";

function snapshot() {
  return {
    schemaVersion: NOTION_WAVE1A_SNAPSHOT_SCHEMA_VERSION,
    sourceScope: "pino-notion-wave1a",
    asOfLocalDate: "2026-08-25",
    exportedAt: "2026-08-25T13:00:00.000Z",
    source: {
      parents: [],
      students: [],
      pathPrograms: [],
      locations: [],
      studios: [],
      runningClasses: [],
      productPlans: [],
      bills: [],
      subscriptions: [],
    },
  };
}

describe("Notion Wave 1A snapshot contract", () => {
  it("parses a complete v1 snapshot and produces a deterministic dry-run manifest", async () => {
    const raw = snapshot();
    const before = structuredClone(raw);

    expect(parseNotionWave1ASnapshot(raw)).toEqual(raw);
    const first = await dryRunNotionWave1ASnapshot(raw, { legacyMappings: [] });
    const second = await dryRunNotionWave1ASnapshot(structuredClone(raw), { legacyMappings: [] });

    expect(first).toEqual(second);
    expect(first.inventoryChecksum).toMatch(/^[0-9a-f]{64}$/);
    expect(first.summary).toEqual({ CREATE: 0, REUSE: 0, DEFER: 0, BLOCKED: 0, CONFLICT: 0 });
    expect(first.blockers).toBe(0);
    expect(raw).toEqual(before);
  });

  it("rejects unsupported snapshot schema versions", () => {
    expect(() => parseNotionWave1ASnapshot({ ...snapshot(), schemaVersion: "notion-wave1a/v2" }))
      .toThrow("NOTION_WAVE1A_SNAPSHOT_SCHEMA_VERSION_INVALID");
  });

  it("rejects incomplete dataset envelopes before planner execution", () => {
    const raw = snapshot() as unknown as { source: Record<string, unknown> };
    delete raw.source.subscriptions;

    expect(() => parseNotionWave1ASnapshot(raw))
      .toThrow("NOTION_WAVE1A_SNAPSHOT_SUBSCRIPTIONS_INVALID");
  });

  it("rejects unsupported non-null Path classifications at the snapshot boundary", () => {
    const raw = snapshot() as unknown as { source: Record<string, unknown> };
    raw.source.pathPrograms = [{
      pageId: "11111111-1111-4111-8111-111111111111",
      createdTime: null,
      updatedTime: null,
      name: "Legacy mystery path",
      rootPath: "Unknown",
      active: true,
    }];

    expect(() => parseNotionWave1ASnapshot(raw))
      .toThrow("NOTION_WAVE1A_SNAPSHOT_PATH_PROGRAMS_0_ROOT_PATH_INVALID");
  });
});
