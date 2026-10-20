/** PAP-665: Core-side precondition before any persistent replay command is admitted.
 * Delivery and acknowledgement must still be implemented through authenticated D1 CAS.
 */
export type ReplayRuntimeTarget = { sessionId: string; deviceId: string | null } | null;
export type ReplaySessionCandidate = {
  requestedSessionId: string;
  presentationId: string;
  activePresentationId: string | null;
  target: ReplayRuntimeTarget;
};
/** Reject anonymous, absent, ambiguous or replaced TV sessions and inactive events. */
export function canDispatchReplayToSession(candidate: ReplaySessionCandidate): boolean {
  return candidate.target !== null &&
    !!candidate.target.deviceId &&
    !!candidate.requestedSessionId &&
    candidate.target.sessionId === candidate.requestedSessionId &&
    !!candidate.presentationId &&
    candidate.activePresentationId === candidate.presentationId;
}
