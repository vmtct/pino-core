import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { CenterNetworkCenterAdapter } from "../src/modules/workforce/application/center-network-center-adapter";
import { CenterNetworkPresenceService } from "../src/modules/workforce/application/center-network-presence-service";
import { D1CenterNetworkAnchorRepository } from "../src/modules/workforce/infrastructure/d1/center-network-anchor-repository";
import { executeCenterNetworkHeartbeat } from "../src/transport/workforce/center-network-presence-transport";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

let centerId: CanonicalId<"center">;
let otherCenterId: CanonicalId<"center">;
const token = "test-center-agent-token";
const otherToken = "test-other-center-agent-token";

function heartbeatEnv(configuredToken = token, centerKey: "can-tho" | null = "can-tho"): Env {
  const target = { ...env } as unknown as Record<string, unknown>;
  target.CENTER_NETWORK_AGENT_TOKEN = configuredToken;
  if (centerKey === null) delete target.CENTER_NETWORK_AGENT_CENTER_KEY; else target.CENTER_NETWORK_AGENT_CENTER_KEY = centerKey;
  return target as unknown as Env;
}

describe("Workforce Center network heartbeat", () => {
  beforeAll(async () => {
    const centers = new D1CenterRepository(env.DB);
    centerId = (await ensureInitialCenter(centers)).id;
    otherCenterId = createCanonicalId<"center">();
    const at = "2026-09-06T00:00:00.000Z";
    await env.DB.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'other-heartbeat-center','Other Heartbeat Center','Asia/Ho_Chi_Minh','active',?,?)`).bind(otherCenterId, at, at).run();
  });

  it("rejects unauthenticated service-binding heartbeat", async () => {
    await expect(executeCenterNetworkHeartbeat(heartbeatEnv(), {
      centerId,
      serverObservedIp: "203.0.113.10",
      agentToken: "wrong-token",
    })).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
  });

  it("requires an explicit Center scope for legacy raw-token configuration", async () => {
    await expect(executeCenterNetworkHeartbeat(heartbeatEnv(token, null), {
      centerId,
      serverObservedIp: "203.0.113.10",
      agentToken: token,
    })).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_POLICY_UNAVAILABLE" });
  });

  it("fails closed for malformed or incorrectly scoped raw credential configuration", async () => {
    await expect(executeCenterNetworkHeartbeat(heartbeatEnv('{"can-tho":', null), {
      centerId, serverObservedIp: "203.0.113.10", agentToken: token,
    })).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_POLICY_UNAVAILABLE" });
    await expect(executeCenterNetworkHeartbeat(heartbeatEnv(token, "can-tho"), {
      centerId: otherCenterId, serverObservedIp: "203.0.113.20", agentToken: token,
    })).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_POLICY_UNAVAILABLE" });
  });

  it("isolates credentials by Center when the secret contains a multi-Center token map", async () => {
    const tokenMap = JSON.stringify({ "can-tho": token, "other-heartbeat-center": otherToken });
    await expect(executeCenterNetworkHeartbeat(heartbeatEnv(tokenMap, null), {
      centerId: otherCenterId,
      serverObservedIp: "203.0.113.20",
      agentToken: token,
    })).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
    await expect(executeCenterNetworkHeartbeat(heartbeatEnv(tokenMap, null), {
      centerId: otherCenterId,
      serverObservedIp: "203.0.113.20",
      agentToken: otherToken,
    })).resolves.toMatchObject({ centerId: otherCenterId, status: "ACTIVE" });
  });

  it("persists only the trusted transport IP and returns no raw IP", async () => {
    const response = await executeCenterNetworkHeartbeat(heartbeatEnv(), {
      centerId,
      serverObservedIp: "203.0.113.10",
      agentToken: token,
    });
    expect(JSON.stringify(response)).not.toContain("203.0.113.10");

    const repository = new D1CenterNetworkAnchorRepository(env.DB);
    const anchor = await repository.get(centerId);
    expect(anchor).toMatchObject({ centerId, observedPublicIp: "203.0.113.10", status: "ACTIVE" });
    const centers = new CenterService(new D1CenterRepository(env.DB));
    const proof = await new CenterNetworkPresenceService(repository, new CenterNetworkCenterAdapter(centers)).verify({
      centerId,
      action: "CHECK_IN",
      serverObservedIp: "203.0.113.10",
      now: anchor!.observedAt,
    });
    expect(proof).toMatchObject({ kind: "CENTER_NETWORK", assurance: "NETWORK_MATCH", centerId, action: "CHECK_IN" });
    expect(JSON.stringify(proof)).not.toContain("203.0.113.10");
  });

  it("keeps the newest heartbeat when older or equal observations arrive later", async () => {
    const repository = new D1CenterNetworkAnchorRepository(env.DB);
    await repository.upsert({ centerId, observedPublicIp: "203.0.113.30", observedAt: "2030-01-01T10:00:00.000Z", status: "ACTIVE" });
    await repository.upsert({ centerId, observedPublicIp: "203.0.113.31", observedAt: "2030-01-01T09:59:59.000Z", status: "ACTIVE" });
    await repository.upsert({ centerId, observedPublicIp: "203.0.113.32", observedAt: "2030-01-01T10:00:00.000Z", status: "ACTIVE" });
    expect(await repository.get(centerId)).toMatchObject({ observedPublicIp: "203.0.113.30", observedAt: "2030-01-01T10:00:00.000Z" });
  });

  it("invalidates an existing recent anchor immediately after Center deactivation", async () => {
    const repository = new D1CenterNetworkAnchorRepository(env.DB);
    const centers = new CenterService(new D1CenterRepository(env.DB));
    const service = new CenterNetworkPresenceService(repository, new CenterNetworkCenterAdapter(centers));
    await repository.upsert({ centerId, observedPublicIp: "203.0.113.40", observedAt: "2031-01-01T10:00:00.000Z", status: "ACTIVE" });
    await env.DB.prepare(`UPDATE centers SET status='inactive' WHERE id=?`).bind(centerId).run();
    try {
      await expect(service.verify({ centerId, action: "CHECK_IN", serverObservedIp: "203.0.113.40", now: "2031-01-01T10:01:00.000Z" })).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_NETWORK_UNAVAILABLE" });
      expect(await repository.get(centerId)).toMatchObject({ status: "ACTIVE", observedPublicIp: "203.0.113.40" });
    } finally {
      await env.DB.prepare(`UPDATE centers SET status='active' WHERE id=?`).bind(centerId).run();
    }
  });
});
