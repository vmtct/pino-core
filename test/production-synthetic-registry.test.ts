import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  ProductionSyntheticRegistry,
  TC_MAX_LEASE_MS,
  TC_PRODUCTION_NAMESPACE,
  validateLeaseInput,
} from "../ops/production-synthetic-registry";

const db = env.DB;
const coreSha = "a".repeat(40);
const teamSha = "b".repeat(40);
const baseline = "1".repeat(64);
const changed = "2".repeat(64);

function lease(clock: Date, suffix = "a") {
  const start = new Date(clock.getTime() - 60_000);
  const end = new Date(start.getTime() + TC_MAX_LEASE_MS);
  return {
    leaseKey: `tc-prod-lease-${suffix}-12345678`,
    ownerRunId: `tc-prod-run-${suffix}-12345678`,
    authorizedIssueNumber: 1051,
    coreSha,
    teamSha,
    windowStart: start.toISOString(),
    expiresAt: end.toISOString(),
  };
}

beforeEach(async () => {
  await db.exec("DELETE FROM tc_synthetic_resources; DELETE FROM tc_synthetic_leases;");
});

describe("ProductionSyntheticRegistry", () => {
  it("rejects a lease longer than four hours or outside its window", () => {
    const now = new Date("2026-09-23T10:00:00.000Z");
    const valid = lease(now);
    expect(() => validateLeaseInput(valid, now)).not.toThrow();
    expect(() => validateLeaseInput({
      ...valid,
      expiresAt: new Date(Date.parse(valid.windowStart) + TC_MAX_LEASE_MS + 1).toISOString(),
    }, now)).toThrow("TC_LEASE_EXCEEDS_4H");
    expect(() => validateLeaseInput({
      ...valid,
      windowStart: "2026-09-23T11:00:00.000Z",
      expiresAt: "2026-09-23T12:00:00.000Z",
    }, now)).toThrow("TC_LEASE_OUTSIDE_WINDOW");
  });

  it("runs the exact ownership lifecycle and only closes after baseline restore", async () => {
    const now = new Date("2026-09-23T10:00:00.000Z");
    const registry = new ProductionSyntheticRegistry(db, () => now);
    const l = lease(now);
    await registry.openLease(l);
    const id = await registry.claimResource({
      leaseKey: l.leaseKey, ownerRunId: l.ownerRunId, resourceKind: "TIMEKEEPING_SESSION", resourceId: "synthetic-session-1",
    });
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    await registry.baselineResource({
      leaseKey: l.leaseKey, ownerRunId: l.ownerRunId, resourceKind: "TIMEKEEPING_SESSION", resourceId: "synthetic-session-1", baselineHash: baseline,
    });
    await registry.markMutated({
      leaseKey: l.leaseKey, ownerRunId: l.ownerRunId, resourceKind: "TIMEKEEPING_SESSION", resourceId: "synthetic-session-1",
    });
    await expect(registry.closeLease(l.leaseKey, l.ownerRunId)).rejects.toThrow("TC_LEASE_HAS_UNRESTORED_RESOURCES");
    await expect(registry.restoreResource({
      leaseKey: l.leaseKey, ownerRunId: l.ownerRunId, resourceKind: "TIMEKEEPING_SESSION", resourceId: "synthetic-session-1", postStateHash: baseline,
    })).resolves.toBe("RESTORED");
    await expect(registry.closeLease(l.leaseKey, l.ownerRunId)).resolves.toBeUndefined();

    expect(await db.prepare("SELECT namespace,status FROM tc_synthetic_leases WHERE lease_key=?").bind(l.leaseKey).first())
      .toMatchObject({ namespace: TC_PRODUCTION_NAMESPACE, status: "CLOSED" });
  });

  it("fails closed when a different run tries to use an owned resource", async () => {
    const now = new Date("2026-09-23T10:00:00.000Z");
    const registry = new ProductionSyntheticRegistry(db, () => now);
    const l = lease(now);
    await registry.openLease(l);
    await registry.claimResource({
      leaseKey: l.leaseKey, ownerRunId: l.ownerRunId, resourceKind: "CENTER", resourceId: "tc-prod-center",
    });
    await expect(registry.baselineResource({
      leaseKey: l.leaseKey, ownerRunId: "tc-prod-run-other-12345678", resourceKind: "CENTER", resourceId: "tc-prod-center", baselineHash: baseline,
    })).rejects.toThrow("TC_LEASE_OWNER_MISMATCH");
  });

  it("turns baseline mismatch into reconcile-required and permits later exact restoration", async () => {
    const now = new Date("2026-09-23T10:00:00.000Z");
    const registry = new ProductionSyntheticRegistry(db, () => now);
    const l = lease(now);
    await registry.openLease(l);
    const target = { leaseKey: l.leaseKey, ownerRunId: l.ownerRunId, resourceKind: "WARD_LOADOUT", resourceId: "synthetic-self-1" };
    await registry.claimResource(target);
    await registry.baselineResource({ ...target, baselineHash: baseline });
    await registry.markMutated(target);
    await expect(registry.restoreResource({ ...target, postStateHash: changed })).resolves.toBe("RECONCILE_REQUIRED");
    expect(await db.prepare("SELECT state FROM tc_synthetic_resources WHERE resource_kind=? AND resource_id=?")
      .bind(target.resourceKind, target.resourceId).first()).toMatchObject({ state: "RECONCILE_REQUIRED" });
    await expect(registry.restoreResource({ ...target, postStateHash: baseline })).resolves.toBe("RESTORED");
  });

  it("closes a no-op failed journey by proving a BASELINED resource never changed", async () => {
    const now = new Date("2026-09-23T10:00:00.000Z");
    const registry = new ProductionSyntheticRegistry(db, () => now);
    const l = lease(now, "noop");
    const target = { leaseKey: l.leaseKey, ownerRunId: l.ownerRunId, resourceKind: "STAFF_CREDENTIAL", resourceId: "synthetic-user-noop" };
    await registry.openLease(l);
    await registry.claimResource(target);
    await registry.baselineResource({ ...target, baselineHash: baseline });
    await expect(registry.restoreResource({ ...target, postStateHash: baseline })).resolves.toBe("RESTORED");
    await expect(registry.closeLease(l.leaseKey, l.ownerRunId)).resolves.toBeUndefined();
  });

  it("blocks new destructive mutation after expiry but still permits cleanup", async () => {
    const startNow = new Date("2026-09-23T10:00:00.000Z");
    let current = startNow;
    const registry = new ProductionSyntheticRegistry(db, () => current);
    const l = lease(startNow);
    await registry.openLease(l);
    const target = { leaseKey: l.leaseKey, ownerRunId: l.ownerRunId, resourceKind: "OPEN_STUDIO_BOOKING", resourceId: "synthetic-booking-1" };
    await registry.claimResource(target);
    await registry.baselineResource({ ...target, baselineHash: baseline });
    current = new Date(Date.parse(l.expiresAt) + 1);
    await expect(registry.markMutated(target)).rejects.toThrow("TC_LEASE_OUTSIDE_WINDOW");

    current = startNow;
    await registry.markMutated(target);
    current = new Date(Date.parse(l.expiresAt) + 1);
    await expect(registry.restoreResource({ ...target, postStateHash: baseline })).resolves.toBe("RESTORED");
    await expect(registry.closeLease(l.leaseKey, l.ownerRunId)).resolves.toBeUndefined();
  });

  it("allows a restored synthetic resource to be claimed again by a later lease while preserving history", async () => {
    const firstNow = new Date("2026-09-23T10:00:00.000Z");
    let current = firstNow;
    const registry = new ProductionSyntheticRegistry(db, () => current);
    const first = lease(firstNow, "reuse-first");
    const resource = { resourceKind: "TIMEKEEPING_ACTIVE_STATE", resourceId: "synthetic-staff-1" };
    await registry.openLease(first);
    const firstClaim = await registry.claimResource({ leaseKey: first.leaseKey, ownerRunId: first.ownerRunId, ...resource });
    await registry.baselineResource({ leaseKey: first.leaseKey, ownerRunId: first.ownerRunId, ...resource, baselineHash: baseline });
    await registry.markMutated({ leaseKey: first.leaseKey, ownerRunId: first.ownerRunId, ...resource });
    await registry.restoreResource({ leaseKey: first.leaseKey, ownerRunId: first.ownerRunId, ...resource, postStateHash: baseline });
    await registry.closeLease(first.leaseKey, first.ownerRunId);

    current = new Date(Date.parse(first.expiresAt) + 60_000);
    const second = lease(current, "reuse-second");
    await registry.openLease(second);
    const secondClaim = await registry.claimResource({ leaseKey: second.leaseKey, ownerRunId: second.ownerRunId, ...resource });
    expect(secondClaim).not.toBe(firstClaim);
    expect(Number((await db.prepare("SELECT count(*) count FROM tc_synthetic_resources WHERE namespace=? AND resource_kind=? AND resource_id=?")
      .bind(TC_PRODUCTION_NAMESPACE, resource.resourceKind, resource.resourceId).first<{ count:number }>())?.count ?? 0)).toBe(2);
    expect(Number((await db.prepare("SELECT count(*) count FROM tc_synthetic_resources WHERE namespace=? AND resource_kind=? AND resource_id=? AND state!='RESTORED'")
      .bind(TC_PRODUCTION_NAMESPACE, resource.resourceKind, resource.resourceId).first<{ count:number }>())?.count ?? 0)).toBe(1);
  });

  it("expires a clean prior lease before admitting the next namespace lease", async () => {
    const start = new Date("2026-09-23T10:00:00.000Z");
    let current = start;
    const registry = new ProductionSyntheticRegistry(db, () => current);
    const first = lease(start, "first");
    await registry.openLease(first);
    current = new Date(Date.parse(first.expiresAt) + 1);
    const second = lease(current, "second");
    await expect(registry.openLease(second)).resolves.toBeUndefined();
    expect(await db.prepare("SELECT status FROM tc_synthetic_leases WHERE lease_key=?").bind(first.leaseKey).first())
      .toMatchObject({ status: "EXPIRED" });
  });
});
