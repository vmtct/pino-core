// PAP-2358 · HO Manual Staff Creation / WFM-STAFF.
// Founder amendment #50357: exact profile only, no status/role/login/access input.
import { normalizeManualStaffProfile, type ManualStaffProfile } from "./manual-staff-profile";
export function normalizeManualStaffCreateIntent(input: unknown): {profile:ManualStaffProfile} {
  return {profile:normalizeManualStaffProfile(input)};
}
