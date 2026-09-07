import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  STAGING_INITIAL_CENTER_AUDIT_ACTION,
  STAGING_INITIAL_CENTER_COMMAND_SCOPE,
  bootstrapGovernedStagingInitialCenter,
  stagingInitialCenterBootstrapIdentity,
} from "../src/modules/center/application/governed-staging-bootstrap";

const db = env.DB;
const baseInput = {
  coreSha: "a".repeat(40),
  founderIssueNumber: 9001,
  workflowRunId: "123456789",
};

describe("governed staging initial Center bootstrap", () => {
  it("converges concurrent executions on one atomic Center + receipt + system-audit winner", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => bootstrapGovernedStagingInitialCenter(db, {
      ...baseInput,
      now: new Date("2026-09-07T00:00:00.000Z"),
    })));
    const created = results.filter((result) => result.transition === "CREATED");

    expect(created).toHaveLength(1);
    expect(results.filter((result) => result.transition === "REPLAYED")).toHaveLength(7);
    expect(new Set(results.map((result) => result.centerId)).size).toBe(1);
    expect(created[0]!.idempotencyKeyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await scalarCount("SELECT count(*) count FROM centers WHERE center_key='can-tho'")).toBe(1);
    expect(await scalarCount("SELECT count(*) count FROM command_receipts WHERE command_scope=?", STAGING_INITIAL_CENTER_COMMAND_SCOPE)).toBe(1);
    expect(await scalarCount("SELECT count(*) count FROM audit_events WHERE action=?", STAGING_INITIAL_CENTER_AUDIT_ACTION)).toBe(1);

    const audit = await db.prepare(`
      SELECT actor_type, actor_id, subject_type, subject_id, environment, payload_json
      FROM audit_events WHERE action=?
    `).bind(STAGING_INITIAL_CENTER_AUDIT_ACTION).first<{
      actor_type: string; actor_id: string | null; subject_type: string; subject_id: string;
      environment: string; payload_json: string;
    }>();
    expect(audit).toMatchObject({
      actor_type: "system",
      actor_id: null,
      subject_type: "center",
      subject_id: created[0]!.centerId,
      environment: "staging",
    });
    expect(JSON.parse(audit!.payload_json)).toMatchObject({
      authorizationRepository: "vmtct/pino-core",
      authorizationActor: "vmtct",
      authorizationIssueNumber: baseInput.founderIssueNumber,
      coreSha: baseInput.coreSha,
      workflowRunId: baseInput.workflowRunId,
      beforeState: "ABSENT",
      centerKey: "can-tho",
      displayName: "Cần Thơ",
      timeZone: "Asia/Ho_Chi_Minh",
      status: "active",
    });
  });

  it("replays the same receipt without duplicating Center, receipt, or creation audit", async () => {
    const before = await governedCounts();
    const replay = await bootstrapGovernedStagingInitialCenter(db, { ...baseInput, workflowRunId: "123456790" });

    expect(replay).toMatchObject({ transition: "REPLAYED", centerKey: "can-tho" });
    expect(replay.idempotencyKeyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await governedCounts()).toEqual(before);
  });

  it("fails closed when the same receipt key carries a different request fingerprint", async () => {
    const identity = await stagingInitialCenterBootstrapIdentity(baseInput.coreSha, baseInput.founderIssueNumber);
    const before = await governedCounts();
    await db.prepare(`
      UPDATE command_receipts SET request_fingerprint=?
      WHERE command_scope=? AND idempotency_key_hash=?
    `).bind("f".repeat(64), STAGING_INITIAL_CENTER_COMMAND_SCOPE, identity.idempotencyKeyHash).run();

    try {
      await expect(bootstrapGovernedStagingInitialCenter(db, baseInput)).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
      expect(await governedCounts()).toEqual(before);
    } finally {
      await db.prepare(`
        UPDATE command_receipts SET request_fingerprint=?
        WHERE command_scope=? AND idempotency_key_hash=?
      `).bind(identity.requestFingerprint, STAGING_INITIAL_CENTER_COMMAND_SCOPE, identity.idempotencyKeyHash).run();
    }
  });

  it("treats a pre-existing exact canonical Center as a non-mutating PASS for a new authorization identity", async () => {
    const alternate = { ...baseInput, coreSha: "b".repeat(40), founderIssueNumber: 9002 };
    const before = await governedCounts();
    const result = await bootstrapGovernedStagingInitialCenter(db, alternate);

    expect(result).toMatchObject({ transition: "EXISTING", centerKey: "can-tho", idempotencyKeyHash: null });
    expect(await governedCounts()).toEqual(before);
  });

  it("holds on conflicting canonical Center meaning without new receipt or bootstrap audit", async () => {
    const alternate = { ...baseInput, coreSha: "c".repeat(40), founderIssueNumber: 9003 };
    const before = await governedCounts();
    await db.prepare("UPDATE centers SET display_name='Conflicting Center' WHERE center_key='can-tho'").run();

    try {
      await expect(bootstrapGovernedStagingInitialCenter(db, alternate)).rejects.toMatchObject({ code: "CENTER_BOOTSTRAP_CONFLICT" });
      expect(await governedCounts()).toEqual(before);
    } finally {
      await db.prepare("UPDATE centers SET display_name='Cần Thơ' WHERE center_key='can-tho'").run();
    }
  });

  it("keys receipts by exact Core SHA plus Founder issue and fingerprints the approved meaning", async () => {
    const first = await stagingInitialCenterBootstrapIdentity(baseInput.coreSha, baseInput.founderIssueNumber);
    const same = await stagingInitialCenterBootstrapIdentity(baseInput.coreSha, baseInput.founderIssueNumber);
    const otherIssue = await stagingInitialCenterBootstrapIdentity(baseInput.coreSha, baseInput.founderIssueNumber + 1);
    const otherSha = await stagingInitialCenterBootstrapIdentity("b".repeat(40), baseInput.founderIssueNumber);

    expect(first).toEqual(same);
    expect(first.idempotencyKeyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(first.requestFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(otherIssue.idempotencyKeyHash).not.toBe(first.idempotencyKeyHash);
    expect(otherSha.idempotencyKeyHash).not.toBe(first.idempotencyKeyHash);
  });
});

async function governedCounts(): Promise<{ centerCount: number; receiptCount: number; auditCount: number }> {
  return {
    centerCount: await scalarCount("SELECT count(*) count FROM centers WHERE center_key='can-tho'"),
    receiptCount: await scalarCount("SELECT count(*) count FROM command_receipts WHERE command_scope=?", STAGING_INITIAL_CENTER_COMMAND_SCOPE),
    auditCount: await scalarCount("SELECT count(*) count FROM audit_events WHERE action=?", STAGING_INITIAL_CENTER_AUDIT_ACTION),
  };
}

async function scalarCount(sql: string, binding?: string): Promise<number> {
  const statement = binding === undefined ? db.prepare(sql) : db.prepare(sql).bind(binding);
  const row = await statement.first<{ count: number }>();
  return Number(row?.count ?? 0);
}
