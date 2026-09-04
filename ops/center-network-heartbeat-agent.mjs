const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;

export function agentConfig(env = process.env) {
  const ingressUrl = required(env.PINO_CENTER_NETWORK_INGRESS_URL, "PINO_CENTER_NETWORK_INGRESS_URL");
  const centerId = required(env.PINO_CENTER_ID, "PINO_CENTER_ID");
  const token = required(env.PINO_CENTER_NETWORK_AGENT_TOKEN, "PINO_CENTER_NETWORK_AGENT_TOKEN");
  const intervalMs = env.PINO_CENTER_NETWORK_INTERVAL_MS
    ? Number(env.PINO_CENTER_NETWORK_INTERVAL_MS)
    : DEFAULT_INTERVAL_MS;
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 60_000) throw new Error("PINO_CENTER_NETWORK_INTERVAL_MS must be at least 60000");
  return { ingressUrl, centerId, token, intervalMs };
}

export function heartbeatRequest(config) {
  return {
    url: config.ingressUrl,
    init: {
      method: "POST",
      headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
      body: JSON.stringify({ centerId: config.centerId }),
    },
  };
}

export async function sendHeartbeat(config, fetchImpl = fetch) {
  const request = heartbeatRequest(config);
  const response = await fetchImpl(request.url, request.init);
  if (!response.ok) throw new Error(`Center network heartbeat failed: HTTP ${response.status}`);
  return response.json();
}

async function main() {
  const config = agentConfig();
  const once = process.argv.includes("--once");
  do {
    try {
      const result = await sendHeartbeat(config);
      console.log(`[center-network] heartbeat ok ${new Date().toISOString()} ${JSON.stringify(result)}`);
    } catch (error) {
      console.error(`[center-network] heartbeat failed ${new Date().toISOString()} ${error instanceof Error ? error.message : "unknown error"}`);
      if (once) process.exitCode = 1;
    }
    if (once) break;
    await new Promise((resolve) => setTimeout(resolve, config.intervalMs));
  } while (true);
}

if (import.meta.url === new URL(process.argv[1] ?? "", "file:").href) {
  void main();
}

function required(value, name) {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized) throw new Error(`${name} is required`);
  return normalized;
}
