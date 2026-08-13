import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("founder transport boundary", () => {
  it("does not expose the founder management transport through public fetch", async () => {
    for (const method of ["GET", "POST"]) {
      const response = await SELF.fetch("https://core.test/internal/founder/running-classes", { method });
      expect(response.status).toBe(404);
    }
  });

  it("keeps the public Open Studio endpoint available", async () => {
    const response=await SELF.fetch("https://core.test/v1/open-studio/sessions");
    expect(response.status).toBe(200);
    const payload=await response.json<{sessions:Array<Record<string,unknown>>}>();
    for(const session of payload.sessions)expect(Object.keys(session).sort()).toEqual(["access","availability","bookingClosesAt","endsAt","id","path","startsAt","syllabus","timezone"]);
  });
});
