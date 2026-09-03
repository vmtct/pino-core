import type { TimekeepingPolicyGate } from "./timekeeping-service";
import { CenterQrPresenceVerifier } from "./center-qr-presence-verifier";

export interface CenterQrTimekeepingPolicyOptions {
  requireFor: ReadonlySet<"CHECK_IN" | "CHECK_OUT">;
}

export class CenterQrTimekeepingPolicyGate implements TimekeepingPolicyGate {
  constructor(
    private readonly verifier: CenterQrPresenceVerifier,
    private readonly downstream: TimekeepingPolicyGate,
    private readonly options: CenterQrTimekeepingPolicyOptions,
  ) {}

  async decide(input: Parameters<TimekeepingPolicyGate["decide"]>[0]): Promise<{ allowed: boolean; reason?: string }> {
    const rawEvidence = input.evidence ?? {};
    const rawPayload = typeof rawEvidence.centerQrPayload === "string" ? rawEvidence.centerQrPayload : null;

    if (!rawPayload) {
      if (this.options.requireFor.has(input.action)) return { allowed: false, reason: "CENTER_QR_REQUIRED" };
      return this.downstream.decide({ ...input, evidence: stripQrClaims(rawEvidence) });
    }

    const verified = await this.verifier.verify({
      payload: rawPayload,
      expectedCenterId: input.centerId,
      action: input.action,
      scannedAt: input.now,
    });
    if (!verified.ok) return { allowed: false, reason: `CENTER_QR_${verified.reason}` };

    return this.downstream.decide({
      ...input,
      evidence: {
        ...stripQrClaims(rawEvidence),
        centerPresence: verified.evidence,
      },
    });
  }
}

function stripQrClaims(evidence: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const { centerQrPayload: _payload, centerPresence: _untrustedPresence, ...rest } = evidence;
  return rest;
}
