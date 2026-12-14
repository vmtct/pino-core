import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import {
  bootstrapGovernedStagingInitialCenter,
  bootstrapGovernedStagingThnCenter,
  stagingThnCenterBootstrapIdentity,
  stagingInitialCenterBootstrapIdentity,
  STAGING_THN_CENTER_COMMAND_SCOPE,
  STAGING_THN_CENTER_AUDIT_ACTION,
} from "../src/modules/center/application/governed-staging-bootstrap";

const db = env.DB;
const input = { coreSha: "d".repeat(40), founderIssueNumber: 2760, workflowRunId: "123456789" };
let oldId: string;
let oldSnapshot: Record<string, unknown> | null;

async function counts() {
  return {
    center: await db.prepare("SELECT count(*) AS n FROM centers WHERE center_key='thn'").first<number>("n"),
    receipt: await db.prepare("SELECT count(*) AS n FROM command_receipts WHERE command_scope=?").bind(STAGING_THN_CENTER_COMMAND_SCOPE).first<number>("n"),
    audit: await db.prepare("SELECT count(*) AS n FROM audit_events WHERE action=?").bind(STAGING_THN_CENTER_AUDIT_ACTION).first<number>("n"),
  };
}

describe("PAP-2760 bounded THN bootstrap", () => {
  beforeAll(async () => {
    const old = await bootstrapGovernedStagingInitialCenter(db, { ...input, founderIssueNumber: 2761 });
    oldId = old.centerId;
    oldSnapshot = await db.prepare("SELECT * FROM centers WHERE id=?").bind(oldId).first();
  });

  it("fails closed with the wrong old Center ID before creating THN", async () => {
    const before = await counts();
    await expect(bootstrapGovernedStagingThnCenter(db, {
      ...input, expectedCurrentCenterId: "01900000-0000-7000-8000-000000000000",
    })).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
    expect(await counts()).toEqual(before);
  });

  it("creates exactly one THN with a distinct ID, atomic receipt/audit and unchanged old Center", async () => {
    const results = await Promise.all(Array.from({ length: 4 }, () => bootstrapGovernedStagingThnCenter(db, { ...input, expectedCurrentCenterId: oldId })));
    expect(results.filter(r => r.transition === "CREATED")).toHaveLength(1);
    expect(results.filter(r => r.transition === "REPLAYED")).toHaveLength(3);
    expect(new Set(results.map(r => r.centerId)).size).toBe(1);
    expect(results[0]).toMatchObject({ centerKey: "thn", displayName: "THN", timeZone: "Asia/Ho_Chi_Minh", centerStatus: "active", expectedCurrentCenterId: oldId });
    expect(results[0]!.centerId).not.toBe(oldId);
    expect(await counts()).toEqual({ center: 1, receipt: 1, audit: 1 });
    expect(await db.prepare("SELECT * FROM centers WHERE id=?").bind(oldId).first()).toEqual(oldSnapshot);
  });

  it("replays without duplicate writes and leaves initial receipts separate", async () => {
    const before = await counts();
    const replay = await bootstrapGovernedStagingThnCenter(db, { ...input, expectedCurrentCenterId: oldId });
    expect(replay.transition).toBe("REPLAYED");
    expect(await counts()).toEqual(before);
    const thnIdentity = await stagingThnCenterBootstrapIdentity(input.coreSha, input.founderIssueNumber, oldId);
    const oldIdentity = await stagingInitialCenterBootstrapIdentity(input.coreSha, input.founderIssueNumber);
    expect(thnIdentity.idempotencyKeyHash).not.toBe(oldIdentity.idempotencyKeyHash);
  });

  it("holds on unexpected THN meaning or drift of old Center", async () => {
    const before = await counts();
    await db.prepare("UPDATE centers SET display_name='CONFLICT' WHERE center_key='thn'").run();
    try {
      await expect(bootstrapGovernedStagingThnCenter(db, { ...input, expectedCurrentCenterId: oldId })).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
      expect(await counts()).toEqual(before);
    } finally {
      await db.prepare("UPDATE centers SET display_name='THN' WHERE center_key='thn'").run();
    }
    await db.prepare("UPDATE centers SET display_name='QA' WHERE id=?").bind(oldId).run();
    try {
      await expect(bootstrapGovernedStagingThnCenter(db, { ...input, expectedCurrentCenterId: oldId })).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
      expect(await counts()).toEqual(before);
    } finally {
      await db.prepare("UPDATE centers SET display_name=? WHERE id=?").bind(oldSnapshot?.display_name, oldId).run();
    }
  });
});
