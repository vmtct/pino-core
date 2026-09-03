import type { CenterId } from "../../center/domain/center";
import type {
  CenterPresenceMarkerId,
  CenterPresenceMarkerProvider,
  CenterQrScanInput,
  CenterQrVerificationResult,
} from "../domain/center-presence";

const PREFIX = "pino://center-presence/";
const MARKER_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

export class CenterQrPresenceVerifier {
  constructor(private readonly markers: CenterPresenceMarkerProvider) {}

  async verify(input: CenterQrScanInput): Promise<CenterQrVerificationResult> {
    const markerId = parseMarkerId(input.payload);
    if (!markerId) return { ok: false, reason: "MALFORMED_QR" };

    const marker = await this.markers.findMarker(markerId);
    if (!marker) return { ok: false, reason: "MARKER_NOT_FOUND" };
    if (marker.status !== "ACTIVE") return { ok: false, reason: "MARKER_REVOKED" };
    if (marker.centerId !== input.expectedCenterId) return { ok: false, reason: "CENTER_MISMATCH" };

    return {
      ok: true,
      evidence: {
        kind: "CENTER_QR_MARKER",
        assurance: "MARKER_ONLY",
        centerId: input.expectedCenterId,
        markerId: marker.id,
        markerVersion: marker.version,
        action: input.action,
        verifiedAt: input.scannedAt,
      },
    };
  }
}

export function encodeCenterQrPayload(markerId: CenterPresenceMarkerId): string {
  return `${PREFIX}${markerId}`;
}

function parseMarkerId(payload: string): CenterPresenceMarkerId | null {
  if (!payload.startsWith(PREFIX)) return null;
  const raw = payload.slice(PREFIX.length);
  if (!MARKER_PATTERN.test(raw)) return null;
  return raw as CenterPresenceMarkerId;
}
