import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const fixtureSource = readFileSync(new URL("./delivery-syllabus-staging-fixture.ts", import.meta.url), "utf8");

describe("Delivery syllabus staging fixture", () => {
  it("declares deterministic exact-version staging identities without executing fixture mutations", () => {
    expect(fixtureSource).toContain('sessionId:"0199f001-0000-7000-8000-000000000006"');
    expect(fixtureSource).toContain('v1Id:"0199f001-0000-7000-8000-000000000004"');
    expect(fixtureSource).toContain('v2Id:"0199f001-0000-7000-8000-000000000005"');
    expect(fixtureSource).toContain('targetEmail:"delivery-syllabus-staging-probe@pino.invalid"');
    expect(fixtureSource).toContain("learning_syllabus_version_id");
    expect(fixtureSource).toContain("Staging exact V1");
    expect(fixtureSource).toContain("Staging newer V2");
  });
});
