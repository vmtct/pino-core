import { CenterService } from "../../modules/center/application/center-service";
import { D1CenterRepository } from "../../modules/center/infrastructure/d1/center-repository";
import { CenterNetworkCenterAdapter } from "../../modules/workforce/application/center-network-center-adapter";
import { CenterNetworkPresenceService } from "../../modules/workforce/application/center-network-presence-service";
import { D1CenterNetworkAnchorRepository } from "../../modules/workforce/infrastructure/d1/center-network-anchor-repository";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";

export interface CenterNetworkHeartbeatRequest {
  centerId: string;
  serverObservedIp: string;
  agentToken: string;
}

export interface CenterNetworkHeartbeatResponse {
  centerId: string;
  observedAt: string;
  status: "ACTIVE";
}

type CenterAgentEnv = Env & {
  CENTER_NETWORK_AGENT_TOKEN?: string;
  CENTER_NETWORK_AGENT_CENTER_KEY?: string;
};

export async function executeCenterNetworkHeartbeat(
  env: Env,
  request: CenterNetworkHeartbeatRequest,
): Promise<CenterNetworkHeartbeatResponse> {
  const centerId = parseCanonicalId<"center">(request.centerId);
  const centers = new CenterService(new D1CenterRepository(env.DB));
  const center = await centers.getCenter(centerId);
  if (!center) unavailable("Center is unavailable");
  const configuredToken = configuredAgentToken(env, center.key);
  if (!request.agentToken || !(await tokenMatches(request.agentToken, configuredToken))) unauthorized();

  const sourceIp = request.serverObservedIp.trim();
  if (!sourceIp) unavailable("Server-observed source IP is unavailable");
  const now = new Date().toISOString();
  const service = new CenterNetworkPresenceService(
    new D1CenterNetworkAnchorRepository(env.DB),
    new CenterNetworkCenterAdapter(centers),
  );
  await service.recordHeartbeat({ centerId, serverObservedIp: sourceIp, now });
  return { centerId, observedAt: now, status: "ACTIVE" };
}

function configuredAgentToken(env: CenterAgentEnv, centerKey: string): string {
  const configured = env.CENTER_NETWORK_AGENT_TOKEN?.trim();
  if (!configured) unavailable("Center network agent credential is unavailable");
  if (configured.startsWith("{")) {
    let parsed: unknown;
    try { parsed = JSON.parse(configured); } catch { unavailable("Center network agent credential configuration is invalid"); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) unavailable("Center network agent credential configuration is invalid");
    const entries = Object.entries(parsed as Record<string, unknown>);
    if (entries.length === 0 || entries.some(([key, value]) => !key.trim() || key !== key.trim() || typeof value !== "string" || !value.trim())) {
      unavailable("Center network agent credential configuration is invalid");
    }
    const scoped = (parsed as Record<string, unknown>)[centerKey];
    if (typeof scoped !== "string" || !scoped.trim()) unavailable("Center network agent credential is not configured for this Center");
    return scoped.trim();
  }
  const boundCenterKey = env.CENTER_NETWORK_AGENT_CENTER_KEY?.trim();
  if (!boundCenterKey) unavailable("Center network agent credential scope is unavailable");
  if (boundCenterKey !== centerKey) unavailable("Center network agent credential is not configured for this Center");
  return configured;
}

async function tokenMatches(actual: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [actualDigest, expectedDigest] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(actual)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(actualDigest), right = new Uint8Array(expectedDigest);
  let difference = left.length ^ right.length;
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) difference |= left[index]! ^ right[index]!;
  return difference === 0;
}

function unauthorized(): never {
  throw new DomainError({
    code: ErrorCode.AccessPermissionDenied,
    message: "Center network agent authentication failed",
    category: "forbidden",
    httpStatus: 403,
  });
}

function unavailable(message: string): never {
  throw new DomainError({
    code: ErrorCode.WorkforceTimekeepingPolicyUnavailable,
    message,
    category: "infrastructure",
    httpStatus: 503,
    retryable: true,
  });
}
