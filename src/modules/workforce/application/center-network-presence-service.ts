import type { CenterId } from "../../center/domain/center";
import {
  CENTER_NETWORK_DEFAULT_FRESHNESS_MS,
  type CenterNetworkAnchorRepository,
  type CenterNetworkPresenceEvidence,
} from "../domain/center-network-presence";

export class CenterNetworkPresenceError extends Error {
  constructor(public readonly code: "NETWORK_UNAVAILABLE" | "NETWORK_STALE" | "NETWORK_MISMATCH") {
    super(code);
  }
}

export class CenterNetworkPresenceService {
  constructor(
    private readonly anchors: CenterNetworkAnchorRepository,
    private readonly freshnessMs = CENTER_NETWORK_DEFAULT_FRESHNESS_MS,
  ) {}

  async recordHeartbeat(input: { centerId: CenterId; serverObservedIp: string; now: string }): Promise<void> {
    requireIp(input.serverObservedIp);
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
    const anchor = await this.anchors.get(input.centerId);
    if (!anchor || anchor.status !== "ACTIVE") throw new CenterNetworkPresenceError("NETWORK_UNAVAILABLE");
    const age = Date.parse(input.now) - Date.parse(anchor.observedAt);
    if (!Number.isFinite(age) || age < 0 || age > this.freshnessMs) {
      throw new CenterNetworkPresenceError("NETWORK_STALE");
    }
    if (anchor.observedPublicIp !== input.serverObservedIp) {
      throw new CenterNetworkPresenceError("NETWORK_MISMATCH");
    }
    return {
      kind: "CENTER_NETWORK",
      assurance: "NETWORK_MATCH",
      centerId: input.centerId,
      action: input.action,
      verifiedAt: input.now,
      anchorObservedAt: anchor.observedAt,
    };
  }
}

function requireIp(value: string): void {
  if (!value || value.length > 64 || /\s/.test(value)) throw new CenterNetworkPresenceError("NETWORK_UNAVAILABLE");
}
