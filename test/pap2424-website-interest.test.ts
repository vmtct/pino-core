import { describe, expect, it } from "vitest";
import { parseWebsiteInterest, type WebsiteIntakePolicy } from "../src/modules/acquisition/domain/website-interest";

const policy: WebsiteIntakePolicy = { consentVersion: "synthetic-test-v1", favoriteRefs: { acrylic: new Set(["qa-art"]), piano: new Set(["qa-piano"]) } };
const now = new Date("2026-11-27T06:00:00Z");
const base = { phone: "+84 912 345 678", contactName: " Synthetic QA ", consent: { accepted: true, version: "synthetic-test-v1" } };
const after = { program: "AFTERSCHOOL", path: "little-piner", planSessions: 24 };
const mt = { program: "MYTIME", activity: "acrylic", favoriteRef: "qa-art" };
const parse = (interest: unknown, extra: Record<string, unknown> = {}) => parseWebsiteInterest({ ...base, interest, ...extra }, policy, now);

describe("PAP-2424 unmounted website interest contract", () => {
  it("normalizes phone and fixes provenance and time on the server", () => {
    expect(parse(after)).toEqual({ phone: "0912345678", contactName: "Synthetic QA", interest: after,
      consent: { version: policy.consentVersion, acceptedAt: now.toISOString() },
      sourceBrand: "PINO_HOUSE", sourceSurface: "PINO_HOUSE_WEB", intentKind: "PROGRAM_INTEREST" });
  });
  it.each(["little-piner", "artchitect", "pianohouse", "advice"])("accepts path %s with optional plan", path => {
    expect(parse({ program: "AFTERSCHOOL", path }).interest).toEqual({ program: "AFTERSCHOOL", path, planSessions: null });
  });
  it("accepts exact 36 sessions", () => expect(parse({ ...after, planSessions: 36 }).interest).toMatchObject({ planSessions: 36 }));
  it("accepts only activity-specific approved favorite", () => {
    expect(parse(mt).interest).toEqual(mt);
    expect(parse({ program: "MYTIME", activity: "piano", favoriteRef: "qa-piano" }).interest).toMatchObject({ favoriteRef: "qa-piano" });
    expect(parse({ program: "MYTIME", activity: "advice" }).interest).toMatchObject({ favoriteRef: null });
  });
  it.each([12, "24", -1, 25])("rejects invalid plan %s", planSessions => expect(() => parse({ ...after, planSessions })).toThrow());
  it.each(["OPEN_STUDIO", "SEASON_PREVIEW", "UNKNOWN"])("rejects excluded program %s", program => expect(() => parse({ program })).toThrow());
  it.each(["centerId", "personId", "guardianId", "childAge", "sourceBrand", "sourceSurface", "intentKind", "acceptedAt", "role"])("rejects caller authority field %s", key => expect(() => parse(after, { [key]: "synthetic" })).toThrow());
  it("rejects cross-program or unlisted favorites and extra nested keys", () => {
    for (const interest of [{ ...mt, favoriteRef: "qa-piano" }, { ...mt, favoriteRef: "unknown" }, { ...mt, activity: "advice" }, { ...mt, path: "little-piner" }, { ...after, childAge: 5 }]) {
      expect(() => parse(interest)).toThrow();
    }
  });
  it("requires exact approved consent, rejects supplied timestamp", () => {
    for (const consent of [{ accepted: false, version: policy.consentVersion }, { accepted: true, version: "stale" }, { accepted: true, version: policy.consentVersion, acceptedAt: "2026-01-01" }]) {
      expect(() => parse(after, { consent })).toThrow();
    }
    expect(() => parseWebsiteInterest({ ...base, interest: after }, { ...policy, consentVersion: "" }, now)).toThrow();
  });
  it("rejects malformed name and phone without echoing submitted PII", () => {
    for (const extra of [{ phone: "abc0912345678" }, { phone: "0123456789" }, { contactName: " " }, { contactName: "a".repeat(101) }, { contactName: "secret\nname" }]) {
      expect(() => parse(after, extra)).toThrow("Website registration interest is invalid");
    }
  });
});
