import { describe, expect, it } from "vitest";
import {
  safeDefaultTvProjectionPolicy, validateTvProjectionPolicy, projectEligibleTvPresentations,
} from "../src/modules/pinoria/domain/pinoria-tv-projection-policy";

const now = new Date("2026-10-20T12:00:00.000Z");
const event = (id: string, kind: string, at: string, context?: unknown) => ({ id, kind, occurredAt: at, context });
describe("PAP-660 strict shared-screen policy", () => {
  it("defines all canonical TV event kinds and defaults that suppress financial context", () => {
    const fallback = safeDefaultTvProjectionPolicy();
    expect(validateTvProjectionPolicy(fallback).valid).toBe(true);
    expect(Object.keys(fallback.events)).toHaveLength(7);
    expect(fallback.visibleContext).toMatchObject({
      pls: false, fruit: false, highlight: false, room: false,
    });
  });
  it("rejects unknown kinds, missing flags, loose numerics and unknown privacy fields", () => {
    const defaults = safeDefaultTvProjectionPolicy();
    expect(validateTvProjectionPolicy({ ...defaults, events: { ...defaults.events, SURPRISE: defaults.events.ARRIVAL } }).valid).toBe(false);
    expect(validateTvProjectionPolicy({ ...defaults, visibleContext: { ...defaults.visibleContext, address: true } }).valid).toBe(false);
    expect(validateTvProjectionPolicy({ ...defaults, events: {
      ...defaults.events, ARRIVAL: { ...defaults.events.ARRIVAL, priority: -1 },
    } }).valid).toBe(false);
    expect(validateTvProjectionPolicy({ ...defaults, events: {
      ...defaults.events, DEPARTURE: { ...defaults.events.DEPARTURE, maxAgeSeconds: 0 },
    } }).valid).toBe(false);
    expect(validateTvProjectionPolicy({ ...defaults, quietMode: "false" }).valid).toBe(false);
  });
  it("ranks deterministically, expires stale events, rejects future or unknown events", () => {
    const policy = safeDefaultTvProjectionPolicy();
    const candidates = [
      event("older", "ARRIVAL", "2026-10-20T11:58:05.000Z"),
      event("wish", "WISH_REVEAL", "2026-10-20T11:59:30.000Z"),
      event("arrival", "ARRIVAL", "2026-10-20T11:59:40.000Z"),
      event("future", "DEPARTURE", "2026-10-20T12:00:01.000Z"),
      event("unknown", "SECRET_PAYOUT", "2026-10-20T11:59:40.000Z"),
    ];
    expect(projectEligibleTvPresentations(candidates, policy, now).map((v) => v.id))
      .toEqual(["wish", "arrival", "older"]);
  });
  it("quiet mode suppresses nonessential events but not arrivals/departures", () => {
    const policy = safeDefaultTvProjectionPolicy();
    policy.quietMode = true;
    const t = "2026-10-20T11:59:30.000Z";
    expect(projectEligibleTvPresentations([
      event("arrival", "ARRIVAL", t), event("wish", "WISH_REVEAL", t),
      event("departure", "DEPARTURE", t), event("shop", "QUICK_CHOICE", t),
    ], policy, now).map((v) => v.id)).toEqual(["arrival", "departure"]);
  });
  it("omits privacy-hidden and unknown fields at the output boundary", () => {
    const policy = safeDefaultTvProjectionPolicy();
    const payload = {
      name: "Bé A", path: "ART", room: "PRIVATE ROOM", companion: "MORI",
      pls: 900, fruit: 99, highlight: "private notes", familyPhone: "012345",
      health: { condition: "secret" },
    };
    const [p] = projectEligibleTvPresentations([
      event("one", "DEPARTURE", "2026-10-20T11:59:30.000Z", payload),
    ], policy, now);
    expect(p?.context).toEqual({ name: "Bé A", path: "ART", companion: "MORI" });
    expect(JSON.stringify(p)).not.toMatch(/familyPhone|012345|PRIVATE ROOM|private notes|condition/);
  });
  it("explicitly allowed balances are bounded, and arbitrary nested data is never forwarded", () => {
    const policy = safeDefaultTvProjectionPolicy();
    policy.visibleContext.pls = true;
    policy.visibleContext.fruit = true;
    policy.visibleContext.highlight = true;
    const [p] = projectEligibleTvPresentations([
      event("one", "DEPARTURE", "2026-10-20T11:59:30.000Z", {
        pls: -1, fruit: 150, highlight: { private: "secret" }, path: "B".repeat(300),
      }),
    ], policy, now);
    expect(p?.context).toEqual({ fruit: 150 });
  });
  it("does not mutate the input domain payload when shaping projections", () => {
    const policy = safeDefaultTvProjectionPolicy();
    const context = Object.freeze({ name: "A", pls: 5, room: "private" });
    const source = Object.freeze(event("id", "ARRIVAL", "2026-10-20T11:59:00.000Z", context));
    expect(projectEligibleTvPresentations([source], policy, now)[0]?.context).toEqual({ name: "A" });
    expect(source.context).toBe(context);
  });
});
