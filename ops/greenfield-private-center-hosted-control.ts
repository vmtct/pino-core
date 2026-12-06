import { setTimeout as delay } from "node:timers/promises";
import { createObservedPrivateCenterControl } from "./greenfield-private-center-observer";
import { createS3PrivateCenterAttemptBucket } from "./greenfield-private-center-s3-host";

// The admitted runner supplies the exact window checks and protected credentials.
type Inputs = Omit<Parameters<typeof createObservedPrivateCenterControl>[0], "attemptBucket">;
type JournalCredentials = { accessKeyId: string; secretAccessKey: string };
export function createHostedPrivateCenterControl(input: Inputs, journal: JournalCredentials) {
  return createObservedPrivateCenterControl({ ...input, attemptBucket: createS3PrivateCenterAttemptBucket(journal) });
}

type Control = ReturnType<typeof createHostedPrivateCenterControl>;
const sequence = ["PREPARE", "COMMIT", "READBACK", "COMPLETE"] as const;
type Target = typeof sequence[number];

async function waitForPhase(control: Control, target: Target, previous: Target | undefined, pause: () => Promise<void>) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const state = await control.readWorkflowState();
    if (state.state === "HOLD") return state.reason;
    if (state.state === "COMPLETE") return target === "COMPLETE" ? null : "PRIVATE_CENTER_PREMATURE_COMPLETION";
    if (state.state === "WAITING") {
      if (state.phase === target) return null;
      if (state.phase !== previous) return "PRIVATE_CENTER_UNEXPECTED_PHASE";
    }
    if (attempt < 19) await pause();
  }
  return "PRIVATE_CENTER_WAIT_EXPIRED";
}

// The admitted operator supplies the protected control. Only read operations
// can repeat. Every send is guarded by the existing durable reservation.
export async function drivePrivateCenterWindow(control: Control, pause: () => Promise<void> = () => delay(2000)) {
  const created = await control.start();
  if (created.status !== "INSTANCE_CREATE_RESPONSE_ONLY") return created;
  let previous: Target | undefined;
  for (const target of sequence) {
    const reason = await waitForPhase(control, target, previous, pause);
    if (reason) return { status: "HOLD_PHASE_READBACK" as const, target, reason, releaseAuthorized: false as const };
    if (target === "COMPLETE") break;
    const sent = await control.advance(target);
    if (sent.status !== "PHASE_EVENT_RESPONSE_ONLY") return sent;
    previous = target;
  }
  return control.readCompletedCenter();
}

export function runHostedPrivateCenterWindow(input: Inputs, journal: JournalCredentials) {
  return drivePrivateCenterWindow(createHostedPrivateCenterControl(input, journal));
}