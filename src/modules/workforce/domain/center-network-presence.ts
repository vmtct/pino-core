import type { CenterId } from "../../center/domain/center";

export const CENTER_NETWORK_DEFAULT_FRESHNESS_MS = 10 * 60 * 1000;

export interface CenterNetworkAnchor {
  centerId: CenterId;
  observedPublicIp: string;
  observedAt: string;
  status: "ACTIVE" | "REVOKED";
}

export interface CenterNetworkCenterContext {
  centerId: CenterId;
  centerKey: string;
  active: boolean;
}

export interface CenterNetworkCenterContextProvider {
  getCenterNetworkContext(centerId: CenterId): Promise<CenterNetworkCenterContext | null>;
}

export interface CenterNetworkPresenceEvidence {
  kind: "CENTER_NETWORK";
  assurance: "NETWORK_MATCH";
  centerId: CenterId;
  action: "CHECK_IN" | "CHECK_OUT";
  verifiedAt: string;
  anchorObservedAt: string;
}

export interface CenterNetworkAnchorRepository {
  get(centerId: CenterId): Promise<CenterNetworkAnchor | null>;
  upsert(anchor: CenterNetworkAnchor): Promise<void>;
}
