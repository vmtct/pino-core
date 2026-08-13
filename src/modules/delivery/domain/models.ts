import type { CanonicalId } from "../../../platform/ids/canonical-id";

export interface OpenStudioSession {
  id: CanonicalId<"session">;
  path: {
    id: CanonicalId<"path_program">;
    code: string;
    displayName: string;
  };
  startsAt: string;
  endsAt: string;
  bookingClosesAt: string;
  timezone: "Asia/Ho_Chi_Minh";
  availability: {
    remainingSeats: number;
    isFull: boolean;
  };
  access: {
    kind: "explore";
    trialPremium: boolean;
  };
  syllabus: {
    id: CanonicalId<"syllabus">;
    title: string;
    shortDescription: string | null;
    publicDescription: string | null;
    skillSummary: string | null;
    ageMin: number | null;
    ageMax: number | null;
    thumbnailUrl: string | null;
    coverUrl: string | null;
  };
}

export type RegistrationLifecycle = "holding" | "confirmed" | "attended" | "expired" | "rejected" | "cancelled" | "no_show";

export interface RegistrationResult {
  id: CanonicalId<"public_registration">;
  sessionId: CanonicalId<"session">;
  status: RegistrationLifecycle;
  holdExpiresAt: string;
}
