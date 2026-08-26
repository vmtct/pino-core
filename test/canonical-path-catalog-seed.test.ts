import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { isCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;

const EXPECTED = [
  { id: "01a03c6e-cc58-78f3-aa4f-3e9b3ac2afe2", code: "artchitect", display_name: "Artchitect", status: "ACTIVE", version: 1 },
  { id: "01a03c6e-cc58-7d81-ac8e-aa15cdc52a9c", code: "little-piner-art", display_name: "Little Piner Art", status: "ACTIVE", version: 1 },
  { id: "01a03c6e-cc58-7175-bec5-b518313a1584", code: "little-piner-piano", display_name: "Little Piner Piano", status: "ACTIVE", version: 1 },
  { id: "01a03c6e-cc59-725c-a74b-efd1712cd555", code: "pianohouse", display_name: "PianoHouse", status: "ACTIVE", version: 1 },
] as const;

describe("canonical Path catalog seed", () => {
  it("seeds exactly the four Founder-approved canonical Path targets with stable UUIDv7 IDs", async () => {
    const result = await db.prepare(`
      SELECT id,code,display_name,status,version
      FROM path_programs
      WHERE code IN ('little-piner-art','little-piner-piano','artchitect','pianohouse')
      ORDER BY code
    `).all<{ id: string; code: string; display_name: string; status: string; version: number }>();

    expect(result.results).toEqual(EXPECTED);
    expect(result.results).toHaveLength(4);
    expect(result.results.every((row) => isCanonicalId(row.id))).toBe(true);
  });
});
