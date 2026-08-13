import type { CanonicalId } from "../../../platform/ids/canonical-id";

export interface PublicRegistration {
  id: CanonicalId<"public_registration">;
  contactName: string;
  contactPhone: string | null;
  contactPhoneNormalized: string | null;
  contactEmail: string | null;
  contactEmailNormalized: string | null;
  childName: string;
  childDateOfBirth: string | null;
  status: "submitted" | "promoted";
  submittedAt: string;
  promotedAt: string | null;
}

