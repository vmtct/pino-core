// PAP-1017 · Production Preflight. Candidate-only identity rehearsal.
import type { PrivateHoTeamBinding } from "../scripts/production-authority/greenfield-private-ho-ingress-probe.mjs";
import { executeCandidateHoTosRehearsal } from "./greenfield-candidate-ho-tos-rehearsal";
import { executeCandidateStaffBoRehearsal } from "./greenfield-candidate-staff-bo-rehearsal";

type Input = Parameters<typeof executeCandidateHoTosRehearsal>[0] & {
  privateHoTeam: PrivateHoTeamBinding;
};

const noRelease = { releaseAuthorized: false, reopenAuthorized: false, rollbackAuthorized: false } as const;

export async function executeCandidateIdentityRehearsal(input: Input) {
  if (typeof input.privateHoTeam?.fetch !== "function") {
    return { status: "HOLD" as const, stage: "private-team-admission" as const, writeAttempted: false, ...noRelease };
  }

  const staffBo = await executeCandidateStaffBoRehearsal(input);
  if (staffBo.status !== "CANDIDATE_STAFF_BO_REHEARSAL_VERIFIED" || !staffBo.privateHoIngressVerified) {
    return { status: "HOLD" as const, stage: "staff-bo-private-ho" as const,
      writeAttempted: staffBo.writeAttempted, staffBo, ...noRelease };
  }

  const hoTos = await executeCandidateHoTosRehearsal(input);
  const writeAttempted = staffBo.writeAttempted || hoTos.writeAttempted;
  if (hoTos.status !== "CANDIDATE_CORE_HO_TOS_REHEARSAL_VERIFIED") {
    return { status: "HOLD" as const, stage: "core-ho-tos" as const, writeAttempted, staffBo, hoTos, ...noRelease };
  }

  return { status: "CANDIDATE_IDENTITY_REHEARSAL_VERIFIED" as const, centerId: input.centerId,
    writeAttempted, staffBo, hoTos, ...noRelease };
}
