import { createObservedPrivateCenterControl } from "./greenfield-private-center-observer";
import { createS3PrivateCenterAttemptBucket } from "./greenfield-private-center-s3-host";

// The admitted runner supplies the exact window checks and protected credentials.
type Inputs = Omit<Parameters<typeof createObservedPrivateCenterControl>[0], "attemptBucket">;
export function createHostedPrivateCenterControl(input: Inputs, journal: {
  accessKeyId: string;
  secretAccessKey: string;
}) {
  return createObservedPrivateCenterControl({ ...input, attemptBucket: createS3PrivateCenterAttemptBucket(journal) });
}