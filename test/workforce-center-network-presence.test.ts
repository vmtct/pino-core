import { describe, expect, it } from "vitest";
import { CenterNetworkPresenceService, CenterNetworkPresenceError } from "../src/modules/workforce/application/center-network-presence-service";
import type { CenterNetworkAnchor, CenterNetworkAnchorRepository, CenterNetworkCenterContextProvider } from "../src/modules/workforce/domain/center-network-presence";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

class FakeRepo implements CenterNetworkAnchorRepository {
  value: CenterNetworkAnchor | null = null;
  get() { return Promise.resolve(this.value); }
  upsert(anchor: CenterNetworkAnchor) { this.value = anchor; return Promise.resolve(); }
}
class FakeCenters implements CenterNetworkCenterContextProvider {
  active = true;
  getCenterNetworkContext(centerId: CenterNetworkAnchor["centerId"]) {
    return Promise.resolve({ centerId, centerKey: "test-center", active: this.active });
  }
}

describe("Center network presence", () => {
  const centerId = createCanonicalId<"center">();
  const now = "2026-09-04T08:00:00.000Z";

  it("records server-observed heartbeat and verifies same network", async () => {
    const repo = new FakeRepo();
    const service = new CenterNetworkPresenceService(repo, new FakeCenters());
    await service.recordHeartbeat({ centerId, serverObservedIp: "203.0.113.10", now });
    const proof = await service.verify({ centerId, action: "CHECK_IN", serverObservedIp: "203.0.113.10", now: "2026-09-04T08:05:00.000Z" });
    expect(proof).toMatchObject({ kind: "CENTER_NETWORK", assurance: "NETWORK_MATCH", centerId, action: "CHECK_IN" });
    expect(JSON.stringify(proof)).not.toContain("203.0.113.10");
  });

  it("uses stable domain errors for missing, stale, and mismatched network proof", async () => {
    const repo = new FakeRepo();
    const service = new CenterNetworkPresenceService(repo, new FakeCenters(), 10 * 60 * 1000);
    await expect(service.verify({ centerId, action: "CHECK_IN", serverObservedIp: "203.0.113.10", now })).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_NETWORK_UNAVAILABLE", reason: "NETWORK_UNAVAILABLE", retryable: true });
    repo.value = { centerId, observedPublicIp: "203.0.113.10", observedAt: "2026-09-04T07:40:00.000Z", status: "ACTIVE" };
    await expect(service.verify({ centerId, action: "CHECK_OUT", serverObservedIp: "203.0.113.10", now })).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_NETWORK_STALE", reason: "NETWORK_STALE", retryable: true });
    repo.value = { centerId, observedPublicIp: "203.0.113.11", observedAt: "2026-09-04T07:59:00.000Z", status: "ACTIVE" };
    await expect(service.verify({ centerId, action: "CHECK_OUT", serverObservedIp: "203.0.113.10", now })).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_NETWORK_MISMATCH", reason: "NETWORK_MISMATCH", retryable: false });
  });

  it("invalidates a recent anchor immediately when its Center becomes inactive", async () => {
    const repo = new FakeRepo(), centers = new FakeCenters();
    const service = new CenterNetworkPresenceService(repo, centers);
    await service.recordHeartbeat({ centerId, serverObservedIp: "203.0.113.10", now });
    const before = repo.value;
    centers.active = false;
    await expect(service.verify({ centerId, action: "CHECK_IN", serverObservedIp: "203.0.113.10", now })).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_NETWORK_UNAVAILABLE" });
    expect(repo.value).toEqual(before);
  });

  it("rejects invalid server-observed IP input with a stable network error", async () => {
    const service = new CenterNetworkPresenceService(new FakeRepo(), new FakeCenters());
    await expect(service.recordHeartbeat({ centerId, serverObservedIp: "bad ip", now })).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_NETWORK_UNAVAILABLE" });
    await expect(service.recordHeartbeat({ centerId, serverObservedIp: "bad ip", now })).rejects.toBeInstanceOf(CenterNetworkPresenceError);
  });
});
