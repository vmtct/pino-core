// PAP-1017 · Production Preflight. Internal orchestration for the protected caller.
import { executeCandidateIdentityRehearsal } from "./greenfield-candidate-identity-rehearsal";
import { executeCandidateMediaRehearsal } from "./greenfield-candidate-media-rehearsal";

interface Input {
  identity: Parameters<typeof executeCandidateIdentityRehearsal>[0];
  media: Parameters<typeof executeCandidateMediaRehearsal>[0];
}

const noRelease = { releaseAuthorized: false, reopenAuthorized: false, rollbackAuthorized: false } as const;

export async function executeCandidateIdentityAndMediaRehearsal(input: Input) {
  const identity = await executeCandidateIdentityRehearsal(input.identity);
  if (identity.status !== "CANDIDATE_IDENTITY_REHEARSAL_VERIFIED") {
    return { status: "HOLD" as const, stage: "identity" as const, writeAttempted: identity.writeAttempted,
      identity, ...noRelease };
  }

  const media = await executeCandidateMediaRehearsal(input.media);
  const writeAttempted = identity.writeAttempted || media.writeAttempted;
  if (media.status !== "CANDIDATE_PRIVATE_MEDIA_BINDINGS_VERIFIED") {
    return { status: "HOLD" as const, stage: "private-media" as const, writeAttempted, identity, media, ...noRelease };
  }

  return { status: "CANDIDATE_IDENTITY_AND_PRIVATE_MEDIA_VERIFIED" as const, centerId: identity.centerId,
    writeAttempted, identity, media, ...noRelease };
}
