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

export async function executeCenterNetworkHeartbeat(
  env: Env,
  request: CenterNetworkHeartbeatRequest,
): Promise<CenterNetworkHeartbeatResponse> {
  const configuredToken = (env as Env & { CENTER_NETWORK_AGENT_TOKEN?: string }).CENTER_NETWORK_AGENT_TOKEN?.trim();
  if (!configuredToken || !request.agentToken || request.agentToken !== configuredToken) unauthorized();
  const centerId = parseCanonicalId<"center">(request.centerId);
  const sourceIp = request.serverObservedIp.trim();
  if (!sourceIp) unavailable("Server-observed source IP is unavailable");
  const center = await env.DB.prepare(`SELECT status FROM centers WHERE id=?`).bind(centerId).first<{ status: string }>();
  if (!center || center.status !== "active") unavailable("Center is unavailable");

  const now = new Date().toISOString();
  const service = new CenterNetworkPresenceService(new D1CenterNetworkAnchorRepository(env.DB));
  await service.recordHeartbeat({ centerId, serverObservedIp: sourceIp, now });
  return { centerId, observedAt: now, status: "ACTIVE" };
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
