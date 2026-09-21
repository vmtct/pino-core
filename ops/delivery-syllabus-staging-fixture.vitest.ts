import { describe, expect, it } from "vitest";
import { DELIVERY_SYLLABUS_FIXTURE } from "./delivery-syllabus-staging-fixture";

describe("Delivery syllabus staging fixture", () => {
  it("materializes a Session bound to exact shared syllabus V1 while newer V2 exists", () => {
    expect(DELIVERY_SYLLABUS_FIXTURE.sessionId).toBe("0199f001-0000-7000-8000-000000000006");
    expect(DELIVERY_SYLLABUS_FIXTURE.v1Id).toBe("0199f001-0000-7000-8000-000000000004");
    expect(DELIVERY_SYLLABUS_FIXTURE.v2Id).toBe("0199f001-0000-7000-8000-000000000005");
    expect(DELIVERY_SYLLABUS_FIXTURE.v1Id).not.toBe(DELIVERY_SYLLABUS_FIXTURE.v2Id);
    expect(DELIVERY_SYLLABUS_FIXTURE.targetEmail).toBe("delivery-syllabus-staging-probe@pino.invalid");
  });
});
