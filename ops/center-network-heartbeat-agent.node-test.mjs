import assert from "node:assert/strict";
import test from "node:test";
import { agentConfig, heartbeatRequest, sendHeartbeat } from "./center-network-heartbeat-agent.mjs";

test("agent sends only Center identity and never client-claimed IP", async () => {
  const config = agentConfig({
    PINO_CENTER_NETWORK_INGRESS_URL: "https://pino-team-os-staging.example.workers.dev/api/workforce-center-network/heartbeat",
    PINO_CENTER_ID: "center-1",
    PINO_CENTER_NETWORK_AGENT_TOKEN: "secret",
  });
  const request = heartbeatRequest(config);
  assert.equal(request.url, "https://pino-team-os-staging.example.workers.dev/api/workforce-center-network/heartbeat");
  assert.deepEqual(JSON.parse(request.init.body), { centerId: "center-1" });
  assert.equal(request.init.body.includes("ip"), false);
});

test("agent accepts a successful heartbeat response", async () => {
  const config = { ingressUrl: "https://tos.example/heartbeat", centerId: "center-1", token: "secret", intervalMs: 300000 };
  const result = await sendHeartbeat(config, async (_url, init) => {
    assert.equal(init.headers.authorization, "Bearer secret");
    return new Response(JSON.stringify({ data: { status: "ACTIVE" } }), { status: 200, headers: { "content-type": "application/json" } });
  });
  assert.deepEqual(result, { data: { status: "ACTIVE" } });
});
