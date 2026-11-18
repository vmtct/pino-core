// PAP-1885 — synthetic local D1 audit rows only; no credential lifecycle.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { readAfterschoolHistoryPage } from "../src/modules/identity/application/afterschool-history-reader";
const at = "2026-11-17T01:00:00.000Z";
const db = env.DB;
async function seed(parentId: string, payload: unknown, action = "identity.parent_pin_issued", outcome = "succeeded", environment = "development") {
  const id = createCanonicalId();
  await db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(?,?,?,'user',?,?,'parent_pin_credential',?,?,?,?,1)")
    .bind(id, at, createCanonicalId(), createCanonicalId(), action, parentId, outcome, environment, JSON.stringify(payload)).run();
  return id;
}
describe("PAP-1885 selected Center audit projection (local only)", () => {
  it("returns only exact successful scoped rows, redacts all payloads, and paginates ties", async () => {
    const parentId = createCanonicalId<"parent_user">(), authorizedCenterId = createCanonicalId<"center">();
    const other = createCanonicalId<"center">();
    const allowed = [await seed(parentId, { afterschoolCenterId: authorizedCenterId, internalMarker: "never-disclose" }),
      await seed(parentId, { afterschoolCenterId: authorizedCenterId }, "identity.parent_pin_reset")];
    await seed(parentId, { afterschoolCenterId: other });
    await seed(parentId, {});
    await seed(parentId, { afterschoolCenterId: [authorizedCenterId] });
    await seed(parentId, { centerId: authorizedCenterId });
    await seed(parentId, { afterschoolCenterId: authorizedCenterId }, "identity.parent_pin_changed");
    await seed(parentId, { afterschoolCenterId: authorizedCenterId }, "identity.parent_pin_reset", "denied");
    await seed(parentId, { afterschoolCenterId: authorizedCenterId }, "identity.parent_pin_issued", "succeeded", "staging");
    await seed(createCanonicalId<"parent_user">(), { afterschoolCenterId: authorizedCenterId });
    const input = { parentId, authorizedCenterId, environment: "development", limit: 1 };
    const first = await readAfterschoolHistoryPage(db, input);
    expect(first.events).toHaveLength(1);
    expect(first.nextPosition).not.toBeNull();
    const second = await readAfterschoolHistoryPage(db, { ...input, position: first.nextPosition! });
    expect(second.nextPosition).toBeNull();
    const rows = [...first.events, ...second.events];
    expect(rows.map(r => r.id)).toEqual(allowed.sort().reverse());
    expect(rows.map(r => r.action).sort()).toEqual(["Cấp PIN", "Cấp lại PIN"].sort());
    for (const row of rows) expect(row).toMatchObject({ actor_id: null, field: null, before: null, after: null, description: null, redacted: true, outcome: "succeeded" });
    expect(JSON.stringify(rows)).not.toContain("never-disclose");
    expect(JSON.stringify(rows)).not.toContain("afterschoolCenterId");
    const empty = await readAfterschoolHistoryPage(db, { ...input, authorizedCenterId: createCanonicalId<"center">() });
    expect(empty).toEqual({ events: [], nextPosition: null });
  });
  it("rejects invalid limit or malformed position before reading", async () => {
    const input = { parentId: createCanonicalId<"parent_user">(), authorizedCenterId: createCanonicalId<"center">(), environment: "development" };
    await expect(readAfterschoolHistoryPage(db, { ...input, limit: 51 })).rejects.toThrow();
    await expect(readAfterschoolHistoryPage(db, { ...input, position: { time: "bad", id: createCanonicalId() } })).rejects.toThrow();
  });
});
