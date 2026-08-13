import { describe, expect, it } from "vitest";
import { createCanonicalId, isCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";

describe("canonical IDs", () => {
  it("creates lowercase UUIDv7 values containing the supplied timestamp", () => {
    const timestamp = 1_723_456_789_012;
    const id = createCanonicalId(timestamp);

    expect(isCanonicalId(id)).toBe(true);
    expect(id).toMatch(/^[0-9a-f-]+$/);
    expect(Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16)).toBe(timestamp);
  });

  it("rejects non-v7 and uppercase UUIDs", () => {
    expect(() => parseCanonicalId("550e8400-e29b-41d4-a716-446655440000")).toThrow(TypeError);
    expect(() => parseCanonicalId("018F6A21-1ABC-7DEF-8ABC-0123456789AB")).toThrow(TypeError);
  });
});

