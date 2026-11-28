import {parseCanonicalId} from '../../../platform/ids/canonical-id';

export class StaffMissionAssignmentError extends Error {
  constructor(readonly code: string) { super(code); this.name = 'StaffMissionAssignmentError'; }
}
const fail = (code: string): never => { throw new StaffMissionAssignmentError(code); };

/** PAP-2425 / PAP-849: trusted Core facts only, not an HTTP input or authorization grant.
 * The application service must resolve and recheck these facts within the atomic write.
 * Staff and Person identity are distinct; never manufacture a student profile.
 */
export interface StaffMissionRegistrationFacts {
  staffMemberId: string;
  personId: string;
  centerId: string;
  missionId: string;
  actorStaffMemberId: string;
  activeEmployment: boolean;
  centerEligible: boolean;
  mission: {category: string | null; status: string};
  minimumApprovedMinutes: number;
  approvedMinutes: number | null;
  prerequisitesSatisfied: boolean;
}

export function planStaffMissionRegistration(facts: StaffMissionRegistrationFacts) {
  let staffMemberId, personId, centerId, missionId, actorStaffMemberId;
  try {
    staffMemberId = parseCanonicalId<'staff_member'>(facts.staffMemberId);
    personId = parseCanonicalId<'person'>(facts.personId);
    centerId = parseCanonicalId<'center'>(facts.centerId);
    missionId = parseCanonicalId<'learning_mission'>(facts.missionId);
    actorStaffMemberId = parseCanonicalId<'staff_member'>(facts.actorStaffMemberId);
  } catch { return fail('STAFF_MISSION_ID_INVALID'); }
  if (actorStaffMemberId !== staffMemberId) return fail('STAFF_MISSION_SELF_REQUIRED');
  if (facts.activeEmployment !== true || facts.centerEligible !== true) return fail('STAFF_MISSION_SCOPE_DENIED');
  if (facts.mission.category !== 'Staff Training' || facts.mission.status !== 'ACTIVE') return fail('STAFF_MISSION_UNAVAILABLE');
  if (!Number.isSafeInteger(facts.minimumApprovedMinutes) || facts.minimumApprovedMinutes < 0)
    return fail('STAFF_MISSION_HOURS_POLICY_INVALID');
  if (facts.approvedMinutes !== null && (!Number.isSafeInteger(facts.approvedMinutes) || facts.approvedMinutes < 0))
    return fail('STAFF_MISSION_HOURS_UNVERIFIED');
  if (facts.minimumApprovedMinutes > 0 && (facts.approvedMinutes === null || facts.approvedMinutes < facts.minimumApprovedMinutes))
    return fail('STAFF_MISSION_HOURS_REQUIRED');
  if (facts.prerequisitesSatisfied !== true) return fail('STAFF_MISSION_PREREQUISITES_REQUIRED');
  return {subject: {kind: 'STAFF' as const, staffMemberId, personId}, centerId, missionId,
    category: 'Staff Training' as const, status: 'ASSIGNED' as const, version: 1};
}

export interface StaffMissionLifecycleSnapshot {
  status: 'ASSIGNED' | 'COMPLETED' | 'CANCELLED';
  version: number;
  /** Derived from canonical offline-training evidence, never a client toggle. */
  startState: 'NOT_STARTED' | 'STARTED' | 'UNKNOWN';
}
export type StaffMissionAction = 'CANCEL' | 'COMPLETE' | 'REOPEN';

/** Pure lifecycle decision only. Server must authorize actor/Center, bind exact
 * assignment, protect replay and commit CAS/event/award effects atomically.
 * No qualification or PLS write is implied by this plan.
 */
export function planStaffMissionTransition(state: StaffMissionLifecycleSnapshot, input: {
  action: StaffMissionAction;
  source: 'TOS' | 'BO';
  expectedVersion: number;
  reason?: string | null;
}) {
  if (!Number.isSafeInteger(state.version) || state.version < 1 || state.version >= Number.MAX_SAFE_INTEGER)
    return fail('STAFF_MISSION_STORED_VERSION_INVALID');
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion !== state.version)
    return fail('STAFF_MISSION_VERSION_CONFLICT');
  if (state.status === 'CANCELLED') return fail('STAFF_MISSION_TERMINAL');
  let status: StaffMissionLifecycleSnapshot['status'];
  let startState = state.startState;
  let reason: string | null = null;
  switch (input.action) {
    case 'CANCEL':
      if (input.source !== 'TOS') return fail('STAFF_MISSION_SOURCE_DENIED');
      if (state.status !== 'ASSIGNED' || state.startState !== 'NOT_STARTED') return fail('STAFF_MISSION_CANCEL_WINDOW_CLOSED');
      status = 'CANCELLED';
      break;
    case 'COMPLETE':
      if (input.source !== 'BO') return fail('STAFF_MISSION_SOURCE_DENIED');
      if (state.status !== 'ASSIGNED') return fail('STAFF_MISSION_ALREADY_COMPLETED');
      status = 'COMPLETED'; startState = 'STARTED';
      break;
    case 'REOPEN':
      if (input.source !== 'BO') return fail('STAFF_MISSION_SOURCE_DENIED');
      if (state.status !== 'COMPLETED') return fail('STAFF_MISSION_NOT_COMPLETED');
      if (typeof input.reason !== 'string') return fail('STAFF_MISSION_REASON_REQUIRED');
      reason = input.reason.trim();
      if (reason.length < 10 || reason.length > 500) return fail('STAFF_MISSION_REASON_INVALID');
      status = 'ASSIGNED'; startState = 'STARTED';
      break;
    default: return fail('STAFF_MISSION_ACTION_INVALID');
  }
  if (input.action !== 'REOPEN' && input.reason != null) return fail('STAFF_MISSION_UNEXPECTED_REASON');
  return {action: input.action, source: input.source, statusBefore: state.status, statusAfter: status,
    startState, expectedVersion: state.version, nextVersion: state.version + 1, reason};
}
