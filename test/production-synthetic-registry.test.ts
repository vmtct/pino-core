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

async function claim(registry: ProductionSyntheticRegistry, l: ReturnType<typeof lease>, resourceKind: string) {
  const created = await registry.claimResource({
    leaseKey: l.leaseKey,
    ownerRunId: l.ownerRunId,
    resourceKind,
  });
  return {
    leaseKey: l.leaseKey,
    ownerRunId: l.ownerRunId,
    resourceKind,
    resourceId: created.resourceId,
    originToken: created.originToken,
    registryId: created.registryId,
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
    const target = await claim(registry, l, "TIMEKEEPING_SESSION");
    expect(target.registryId).toMatch(/^[0-9a-f-]{36}$/);
    expect(target.resourceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(target.originToken).toMatch(/^[0-9a-f-]{36}$/);
    await registry.baselineResource({ ...target, baselineHash: baseline });
    await registry.markMutated(target);
    await expect(registry.closeLease(l.leaseKey, l.ownerRunId)).rejects.toThrow("TC_LEASE_HAS_UNRESTORED_RESOURCES");
    await expect(registry.restoreResource({ ...target, postStateHash: baseline })).resolves.toBe("RESTORED");
    await expect(registry.closeLease(l.leaseKey, l.ownerRunId)).resolves.toBeUndefined();
    expect(await db.prepare("SELECT namespace,status FROM tc_synthetic_leases WHERE lease_key=?").bind(l.leaseKey).first())
      .toMatchObject({ namespace: TC_PRODUCTION_NAMESPACE, status: "CLOSED" });
  });

  it("cannot convert an arbitrary ambient Production identity into a mutation target", async () => {
    const now = new Date("2026-09-23T10:00:00.000Z");
    const registry = new ProductionSyntheticRegistry(db, () => now);
    const l = lease(now, "foreign");
    await registry.openLease(l);
    const ambient = {
      leaseKey: l.leaseKey,
      ownerRunId: l.ownerRunId,
      resourceKind: "STAFF_CREDENTIAL",
      resourceId: "11111111-1111-7111-8111-111111111111",
      originToken: "22222222-2222-7222-8222-222222222222",
    };
    await expect(registry.baselineResource({ ...ambient, baselineHash: baseline })).rejects.toThrow("TC_RESOURCE_NOT_FOUND");
    await expect(registry.requireOwnedMutationTarget(ambient)).rejects.toThrow("TC_RESOURCE_NOT_FOUND");

    const owned = await claim(registry, l, "STAFF_CREDENTIAL");
    await expect(registry.baselineResource({
      ...owned,
      originToken: ambient.originToken,
      baselineHash: baseline,
    })).rejects.toThrow("TC_RESOURCE_ORIGIN_MISMATCH");
    await registry.baselineResource({ ...owned, baselineHash: baseline });
    await expect(registry.requireOwnedMutationTarget(owned)).resolves.toMatchObject({
      resource_id: owned.resourceId,
      origin_token: owned.originToken,
      state: "BASELINED",
    });
  });

  it("fails closed when a different run tries to use an owned resource", async () => {
    const now = new Date("2026-09-23T10:00:00.000Z");
    const registry = new ProductionSyntheticRegistry(db, () => now);
    const l = lease(now);
    await registry.openLease(l);
    const target = await claim(registry, l, "CENTER");
    await expect(registry.baselineResource({
      ...target,
      ownerRunId: "tc-prod-run-other-12345678",
      baselineHash: baseline,
    })).rejects.toThrow("TC_LEASE_OWNER_MISMATCH");
  });

  it("turns baseline mismatch into reconcile-required and permits later exact restoration", async () => {
    const now = new Date("2026-09-23T10:00:00.000Z");
    const registry = new ProductionSyntheticRegistry(db, () => now);
    const l = lease(now);
    await registry.openLease(l);
    const target = await claim(registry, l, "WARD_LOADOUT");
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
    await registry.openLease(l);
    const target = await claim(registry, l, "STAFF_CREDENTIAL");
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
    const target = await claim(registry, l, "OPEN_STUDIO_BOOKING");
    await registry.baselineResource({ ...target, baselineHash: baseline });
    current = new Date(Date.parse(l.expiresAt) + 1);
    await expect(registry.markMutated(target)).rejects.toThrow("TC_LEASE_OUTSIDE_WINDOW");
    current = startNow;
    await registry.markMutated(target);
    current = new Date(Date.parse(l.expiresAt) + 1);
    await expect(registry.restoreResource({ ...target, postStateHash: baseline })).resolves.toBe("RESTORED");
    await expect(registry.closeLease(l.leaseKey, l.ownerRunId)).resolves.toBeUndefined();
  });

  it("allows a restored logical fixture kind to be claimed again by a later lease while preserving history", async () => {
    const firstNow = new Date("2026-09-23T10:00:00.000Z");
    let current = firstNow;
    const registry = new ProductionSyntheticRegistry(db, () => current);
    const first = lease(firstNow, "reuse-first");
    await registry.openLease(first);
    const firstTarget = await claim(registry, first, "TIMEKEEPING_ACTIVE_STATE");
    await registry.baselineResource({ ...firstTarget, baselineHash: baseline });
    await registry.markMutated(firstTarget);
    await registry.restoreResource({ ...firstTarget, postStateHash: baseline });
    await registry.closeLease(first.leaseKey, first.ownerRunId);

    current = new Date(Date.parse(first.expiresAt) + 60_000);
    const second = lease(current, "reuse-second");
    await registry.openLease(second);
    const secondTarget = await claim(registry, second, "TIMEKEEPING_ACTIVE_STATE");
    expect(secondTarget.resourceId).not.toBe(firstTarget.resourceId);
    expect(secondTarget.originToken).not.toBe(firstTarget.originToken);
    expect(Number((await db.prepare("SELECT count(*) count FROM tc_synthetic_resources WHERE namespace=? AND resource_kind=?")
      .bind(TC_PRODUCTION_NAMESPACE, firstTarget.resourceKind).first<{ count:number }>())?.count ?? 0)).toBe(2);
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