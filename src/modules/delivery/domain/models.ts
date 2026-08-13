import type { CanonicalId } from "../../../platform/ids/canonical-id";

export interface OpenStudioSession {
  id: CanonicalId<"session">;
  startsAt: string;
  endsAt: string;
  bookingClosesAt: string;
  capacity: number;
  availableSeats: number;
  isFull: boolean;
}

export type RegistrationLifecycle = "holding" | "confirmed" | "attended" | "expired" | "rejected" | "cancelled" | "no_show";

export interface RegistrationResult {
  id: CanonicalId<"public_registration">;
  sessionId: CanonicalId<"session">;
  status: RegistrationLifecycle;
  holdExpiresAt: string;
}
