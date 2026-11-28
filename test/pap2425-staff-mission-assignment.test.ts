import {describe, expect, it} from 'vitest';
import {planStaffMissionRegistration, planStaffMissionTransition, type StaffMissionRegistrationFacts} from '../src/modules/learning-mission/domain/staff-mission-assignment';
import {planMissionCompletion} from '../src/modules/learning-mission/domain/mission-completion-signal';

const id = (n: number) => '01990000-0000-7000-8000-' + String(n).padStart(12, '0');
const valid: StaffMissionRegistrationFacts = {staffMemberId:id(1),personId:id(2),centerId:id(3),missionId:id(4),
  actorStaffMemberId:id(1),activeEmployment:true,centerEligible:true,mission:{category:'Staff Training',status:'ACTIVE'},
  minimumApprovedMinutes:60,approvedMinutes:60,prerequisitesSatisfied:true};

describe('PAP-2425 Staff Mission pure contract', () => {
  it('preserves separate canonical Staff and Person and does not require shift or Diary', () => {
    expect(planStaffMissionRegistration(valid)).toEqual({subject:{kind:'STAFF',staffMemberId:id(1),personId:id(2)},
      centerId:id(3),missionId:id(4),category:'Staff Training',status:'ASSIGNED',version:1});
  });
  it.each([
    [{actorStaffMemberId:id(5)},'STAFF_MISSION_SELF_REQUIRED'],
    [{personId:'fake'},'STAFF_MISSION_ID_INVALID'],
    [{activeEmployment:false},'STAFF_MISSION_SCOPE_DENIED'],
    [{centerEligible:false},'STAFF_MISSION_SCOPE_DENIED'],
    [{mission:{category:'MyTime',status:'ACTIVE'}},'STAFF_MISSION_UNAVAILABLE'],
    [{mission:{category:'PINO Afterschool',status:'ACTIVE'}},'STAFF_MISSION_UNAVAILABLE'],
    [{mission:{category:null,status:'ACTIVE'}},'STAFF_MISSION_UNAVAILABLE'],
    [{mission:{category:'Staff Training',status:'ARCHIVED'}},'STAFF_MISSION_UNAVAILABLE'],
    [{approvedMinutes:null},'STAFF_MISSION_HOURS_REQUIRED'],
    [{approvedMinutes:59},'STAFF_MISSION_HOURS_REQUIRED'],
    [{approvedMinutes:NaN},'STAFF_MISSION_HOURS_UNVERIFIED'],
    [{minimumApprovedMinutes:-1},'STAFF_MISSION_HOURS_POLICY_INVALID'],
    [{prerequisitesSatisfied:false},'STAFF_MISSION_PREREQUISITES_REQUIRED'],
  ] as const)('fails closed for %j', (patch, code) => {
    expect(() => planStaffMissionRegistration({...valid,...patch})).toThrow(code);
  });
  it('allows no hours proof only when the verified policy requires zero minutes', () => {
    expect(planStaffMissionRegistration({...valid,minimumApprovedMinutes:0,approvedMinutes:null}).version).toBe(1);
  });
  const initial = {status:'ASSIGNED',version:1,startState:'NOT_STARTED'} as const;
  it('permits self cancellation before known start only', () => {
    expect(planStaffMissionTransition(initial,{action:'CANCEL',source:'TOS',expectedVersion:1}).statusAfter).toBe('CANCELLED');
    for (const startState of ['STARTED','UNKNOWN'] as const)
      expect(() => planStaffMissionTransition({...initial,startState},{action:'CANCEL',source:'TOS',expectedVersion:1})).toThrow('STAFF_MISSION_CANCEL_WINDOW_CLOSED');
  });
  it('requires BO completion/reopen, CAS and reason, and never reopens cancellation', () => {
    expect(() => planStaffMissionTransition(initial,{action:'COMPLETE',source:'TOS',expectedVersion:1})).toThrow('STAFF_MISSION_SOURCE_DENIED');
    expect(() => planStaffMissionTransition(initial,{action:'CANCEL',source:'BO',expectedVersion:1})).toThrow('STAFF_MISSION_SOURCE_DENIED');
    expect(() => planStaffMissionTransition(initial,{action:'COMPLETE',source:'BO',expectedVersion:0})).toThrow('STAFF_MISSION_VERSION_CONFLICT');
    const complete=planStaffMissionTransition(initial,{action:'COMPLETE',source:'BO',expectedVersion:1});
    expect(complete).toMatchObject({statusAfter:'COMPLETED',nextVersion:2,startState:'STARTED'});
    const done={status:complete.statusAfter,version:complete.nextVersion,startState:complete.startState};
    expect(() => planStaffMissionTransition(done,{action:'REOPEN',source:'BO',expectedVersion:2,reason:'short'})).toThrow('STAFF_MISSION_REASON_INVALID');
    const reopen=planStaffMissionTransition(done,{action:'REOPEN',source:'BO',expectedVersion:2,reason:'Evidence correction'});
    expect(reopen).toMatchObject({statusAfter:'ASSIGNED',nextVersion:3,startState:'STARTED',reason:'Evidence correction'});
    expect(() => planStaffMissionTransition({status:'CANCELLED',version:2,startState:'NOT_STARTED'},{action:'COMPLETE',source:'BO',expectedVersion:2})).toThrow('STAFF_MISSION_TERMINAL');
    expect(() => planStaffMissionTransition({status:reopen.statusAfter,version:reopen.nextVersion,startState:reopen.startState},{action:'CANCEL',source:'TOS',expectedVersion:3})).toThrow('STAFF_MISSION_CANCEL_WINDOW_CLOSED');
  });
  it('keeps Student TOS complete and BO reopen source semantics unchanged', () => {
    expect(() => planMissionCompletion('ASSIGNED',null,{action:'COMPLETE',source:'BO',expectedVersion:0})).toThrow('MISSION_COMPLETION_SOURCE_DENIED');
    expect(planMissionCompletion('ASSIGNED',null,{action:'COMPLETE',source:'TOS',expectedVersion:0}).statusAfter).toBe('COMPLETED');
  });
});
