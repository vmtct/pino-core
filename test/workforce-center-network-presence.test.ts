import { describe, expect, it } from "vitest";
import { CenterNetworkPresenceService, CenterNetworkPresenceError } from "../src/modules/workforce/application/center-network-presence-service";
import type { CenterNetworkAnchor, CenterNetworkAnchorRepository } from "../src/modules/workforce/domain/center-network-presence";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

class FakeRepo implements CenterNetworkAnchorRepository {
  value: CenterNetworkAnchor | null = null;
  get() { return Promise.resolve(this.value); }
  upsert(anchor: CenterNetworkAnchor) { this.value = anchor; return Promise.resolve(); }
}

describe("Center network presence", () => {
  const centerId = createCanonicalId<"center">();
  const now = "2026-09-04T08:00:00.000Z";

  it("records server-observed heartbeat and verifies same network", async () => {
    const repo = new FakeRepo();
    const service = new CenterNetworkPresenceService(repo);
    await service.recordHeartbeat({ centerId, serverObservedIp: "203.0.113.10", now });
    const proof = await service.verify({ centerId, action: "CHECK_IN", serverObservedIp: "203.0.113.10", now: "2026-09-04T08:05:00.000Z" });
    expect(proof).toMatchObject({ kind: "CENTER_NETWORK", assurance: "NETWORK_MATCH", centerId, action: "CHECK_IN" });
    expect(JSON.stringify(proof)).not.toContain("203.0.113.10");
  });

  it("fails closed when anchor is missing, stale, or on another public IP", async () => {
    const repo = new FakeRepo();
    const service = new CenterNetworkPresenceService(repo, 10 * 60 * 1000);
    await expect(service.verify({ centerId, action: "CHECK_IN", serverObservedIp: "203.0.113.10", now })).rejects.toMatchObject({ code: "NETWORK_UNAVAILABLE" });
    repo.value = { centerId, observedPublicIp: "203.0.113.10", observedAt: "2026-09-04T07:40:00.000Z", status: "ACTIVE" };
    await expect(service.verify({ centerId, action: "CHECK_OUT", serverObservedIp: "203.0.113.10", now })).rejects.toMatchObject({ code: "NETWORK_STALE" });
    repo.value = { centerId, observedPublicIp: "203.0.113.11", observedAt: "2026-09-04T07:59:00.000Z", status: "ACTIVE" };
    await expect(service.verify({ centerId, action: "CHECK_OUT", serverObservedIp: "203.0.113.10", now })).rejects.toMatchObject({ code: "NETWORK_MISMATCH" });
  });

  it("rejects invalid server-observed IP input", async () => {
    const service = new CenterNetworkPresenceService(new FakeRepo());
    await expect(service.recordHeartbeat({ centerId, serverObservedIp: "bad ip", now })).rejects.toBeInstanceOf(CenterNetworkPresenceError);
  });
});
