import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { CenterNetworkPresenceService } from "../src/modules/workforce/application/center-network-presence-service";
import { D1CenterNetworkAnchorRepository } from "../src/modules/workforce/infrastructure/d1/center-network-anchor-repository";
import { executeCenterNetworkHeartbeat } from "../src/transport/workforce/center-network-presence-transport";

let centerId: string;
const token = "test-center-agent-token";

function heartbeatEnv(): Env {
  return Object.assign(env, { CENTER_NETWORK_AGENT_TOKEN: token });
}

describe("Workforce Center network heartbeat", () => {
  beforeAll(async () => {
    centerId = (await ensureInitialCenter(new D1CenterRepository(env.DB))).id;
  });

  it("rejects unauthenticated service-binding heartbeat", async () => {
    await expect(executeCenterNetworkHeartbeat(heartbeatEnv(), {
      centerId,
      serverObservedIp: "203.0.113.10",
      agentToken: "wrong-token",
    })).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
  });
  it("persists only the trusted transport IP and returns no raw IP", async () => {
    const response = await executeCenterNetworkHeartbeat(heartbeatEnv(), {
      centerId,
      serverObservedIp: "203.0.113.10",
      agentToken: token,
    });
    expect(JSON.stringify(response)).not.toContain("203.0.113.10");

    const repository = new D1CenterNetworkAnchorRepository(env.DB);
    const anchor = await repository.get(centerId as never);
    expect(anchor).toMatchObject({ centerId, observedPublicIp: "203.0.113.10", status: "ACTIVE" });
    const proof = await new CenterNetworkPresenceService(repository).verify({
      centerId: centerId as never,
      action: "CHECK_IN",
      serverObservedIp: "203.0.113.10",
      now: anchor!.observedAt,
    });
    expect(proof).toMatchObject({
      kind: "CENTER_NETWORK",
      assurance: "NETWORK_MATCH",
      centerId,
      action: "CHECK_IN",
    });
    expect(JSON.stringify(proof)).not.toContain("203.0.113.10");
  });
});
