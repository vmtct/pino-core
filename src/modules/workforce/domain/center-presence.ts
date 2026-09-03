import type { CenterId } from "../../center/domain/center";

export type CenterPresenceMarkerId = string & { readonly __brand: "center_presence_marker" };

export type TimekeepingPresenceAction = "CHECK_IN" | "CHECK_OUT";

export interface CenterPresenceMarker {
  id: CenterPresenceMarkerId;
  centerId: CenterId;
  status: "ACTIVE" | "REVOKED";
  version: number;
}

export interface CenterPresenceMarkerProvider {
  findMarker(id: CenterPresenceMarkerId): Promise<CenterPresenceMarker | null>;
}

export interface CenterQrScanInput {
  payload: string;
  expectedCenterId: CenterId;
  action: TimekeepingPresenceAction;
  scannedAt: string;
}

export interface VerifiedCenterPresenceEvidence {
  kind: "CENTER_QR_MARKER";
  assurance: "MARKER_ONLY";
  centerId: CenterId;
  markerId: CenterPresenceMarkerId;
  markerVersion: number;
  action: TimekeepingPresenceAction;
  verifiedAt: string;
}

export type CenterQrVerificationFailure =
  | "MALFORMED_QR"
  | "MARKER_NOT_FOUND"
  | "MARKER_REVOKED"
  | "CENTER_MISMATCH";

export type CenterQrVerificationResult =
  | { ok: true; evidence: VerifiedCenterPresenceEvidence }
  | { ok: false; reason: CenterQrVerificationFailure };
