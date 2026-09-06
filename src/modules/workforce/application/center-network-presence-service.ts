import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CenterId } from "../../center/domain/center";
import {
  CENTER_NETWORK_DEFAULT_FRESHNESS_MS,
  type CenterNetworkAnchorRepository,
  type CenterNetworkCenterContextProvider,
  type CenterNetworkPresenceEvidence,
} from "../domain/center-network-presence";

export type CenterNetworkPresenceReason = "NETWORK_UNAVAILABLE" | "NETWORK_STALE" | "NETWORK_MISMATCH";

export class CenterNetworkPresenceError extends DomainError {
  constructor(public readonly reason: CenterNetworkPresenceReason) {
    const options = reason === "NETWORK_MISMATCH"
      ? { code: ErrorCode.WorkforceTimekeepingNetworkMismatch, message: "Center network does not match the active Center anchor", category: "forbidden" as const, httpStatus: 403 }
      : reason === "NETWORK_STALE"
        ? { code: ErrorCode.WorkforceTimekeepingNetworkStale, message: "Center network anchor is stale", category: "infrastructure" as const, httpStatus: 503, retryable: true }
        : { code: ErrorCode.WorkforceTimekeepingNetworkUnavailable, message: "Center network presence is unavailable", category: "infrastructure" as const, httpStatus: 503, retryable: true };
    super(options);
    this.name = "CenterNetworkPresenceError";
  }
}

export class CenterNetworkPresenceService {
  constructor(
    private readonly anchors: CenterNetworkAnchorRepository,
    private readonly centers: CenterNetworkCenterContextProvider,
    private readonly freshnessMs = CENTER_NETWORK_DEFAULT_FRESHNESS_MS,
  ) {}

  async recordHeartbeat(input: { centerId: CenterId; serverObservedIp: string; now: string }): Promise<void> {
    requireIp(input.serverObservedIp);
    await this.requireActiveCenter(input.centerId);
    await this.anchors.upsert({
      centerId: input.centerId,
      observedPublicIp: input.serverObservedIp,
      observedAt: input.now,
      status: "ACTIVE",
    });
  }

  async verify(input: {
    centerId: CenterId;
    action: "CHECK_IN" | "CHECK_OUT";
    serverObservedIp: string;
    now: string;
  }): Promise<CenterNetworkPresenceEvidence> {
    requireIp(input.serverObservedIp);
    await this.requireActiveCenter(input.centerId);
    const anchor = await this.anchors.get(input.centerId);
    if (!anchor || anchor.status !== "ACTIVE") throw new CenterNetworkPresenceError("NETWORK_UNAVAILABLE");
    const age = Date.parse(input.now) - Date.parse(anchor.observedAt);
    if (!Number.isFinite(age) || age < 0 || age > this.freshnessMs) throw new CenterNetworkPresenceError("NETWORK_STALE");
    if (anchor.observedPublicIp !== input.serverObservedIp) throw new CenterNetworkPresenceError("NETWORK_MISMATCH");
    return {
      kind: "CENTER_NETWORK",
      assurance: "NETWORK_MATCH",
      centerId: input.centerId,
      action: input.action,
      verifiedAt: input.now,
      anchorObservedAt: anchor.observedAt,
    };
  }

  private async requireActiveCenter(centerId: CenterId): Promise<void> {
    const center = await this.centers.getCenterNetworkContext(centerId);
    if (!center?.active) throw new CenterNetworkPresenceError("NETWORK_UNAVAILABLE");
  }
}

function requireIp(value: string): void {
  if (!value || value.length > 64 || /\s/.test(value)) throw new CenterNetworkPresenceError("NETWORK_UNAVAILABLE");
}
