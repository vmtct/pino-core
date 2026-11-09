/**
 * PAP-1682 / PAP-1676 (MISSION-ASSIGNMENT).
 * Minimal standalone completion/reopen signal; never a Diary child or a C2 Result engine.
 * The caller must authenticate its actor, Center and source on the server.
 */
export type MissionExecutionStatus = 'IN_PROGRESS' | 'COMPLETED';
export type MissionCompletionAction = 'COMPLETE' | 'REOPEN';
export type MissionCompletionSource = 'TOS' | 'BO';

export interface MissionExecutionSnapshot {
 status: MissionExecutionStatus;
 version: number;
}

export interface MissionCompletionTransition {
 action: MissionCompletionAction;
 source: MissionCompletionSource;
 statusBefore: MissionExecutionStatus;
 statusAfter: MissionExecutionStatus;
 expectedVersion: number;
 nextVersion: number;
 reason: string | null;
}

export class MissionCompletionContractError extends Error {
 constructor(readonly code: string) { super(code); this.name = 'MissionCompletionContractError'; }
}

const reject = (code: string): never => { throw new MissionCompletionContractError(code); };

/** Absence of a completion event means in progress, not an inferred Diary result. */
export const initialMissionExecution = (): MissionExecutionSnapshot =>
 ({status:'IN_PROGRESS',version:0});

/**
 * Pure domain transition planner.
 * Authorization, actor identity, idempotency replay, CAS and durable audit are
 * deliberately enforced by the future Core command service, not client inputs.
 */
export function planMissionCompletion(
 assignmentStatus: 'ASSIGNED' | 'CANCELLED',
 snapshot: MissionExecutionSnapshot | null,
 input: {
  action: MissionCompletionAction;
  source: MissionCompletionSource;
  expectedVersion: number;
  reason?: string | null;
 }
): MissionCompletionTransition {
 if(assignmentStatus!=='ASSIGNED') return reject('MISSION_COMPLETION_ASSIGNMENT_TERMINAL');
 const state = snapshot ?? initialMissionExecution();
 if(!Number.isSafeInteger(state.version)||state.version<0)
  return reject('MISSION_COMPLETION_INVALID_STORED_VERSION');
 if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<0)
  return reject('MISSION_COMPLETION_INVALID_EXPECTED_VERSION');
 if(input.expectedVersion!==state.version)
  return reject('MISSION_COMPLETION_VERSION_CONFLICT');
 if(input.action==='COMPLETE') {
  if(input.source!=='TOS')return reject('MISSION_COMPLETION_SOURCE_DENIED');
  if(state.status!=='IN_PROGRESS')return reject('MISSION_COMPLETION_ALREADY_COMPLETED');
  if(input.reason!=null)return reject('MISSION_COMPLETION_UNEXPECTED_REASON');
  return {action:'COMPLETE',source:'TOS',statusBefore:'IN_PROGRESS',
   statusAfter:'COMPLETED',expectedVersion:state.version,nextVersion:state.version+1,reason:null};
 }
 if(input.action==='REOPEN') {
  if(input.source!=='BO')return reject('MISSION_COMPLETION_SOURCE_DENIED');
  if(state.status!=='COMPLETED')return reject('MISSION_COMPLETION_NOT_COMPLETED');
  if(typeof input.reason!=='string')return reject('MISSION_COMPLETION_REASON_REQUIRED');
  const reason=input.reason.trim();
  if(reason.length<10||reason.length>500)return reject('MISSION_COMPLETION_REASON_INVALID');
  return {action:'REOPEN',source:'BO',statusBefore:'COMPLETED',
   statusAfter:'IN_PROGRESS',expectedVersion:state.version,nextVersion:state.version+1,reason};
 }
 return reject('MISSION_COMPLETION_ACTION_INVALID');
}

/** Only a deliberately checked TOS completion input can request a Core COMPLETE event. */
export const isExplicitTosCompletion = (value: unknown): value is true => value === true;
