import { describe, expect, it } from 'vitest';
import { projectDiaryDutyCompletion as project } from '../src/modules/workforce/domain/duty-completion-projection';
describe('PAP-674 diary completion projection', () => {
  it('never completes on REGISTERED alone', () => expect(project({ lifecycle:'REGISTERED', expectedParticipantIds:['a'], closedDiaryParticipantIds:['a'] })).toBe('NOT_SATISFIED'));
  it('does not vacuously complete an empty roster', () => expect(project({ lifecycle:'CLOSED', expectedParticipantIds:[], closedDiaryParticipantIds:[] })).toBe('UNKNOWN'));
  it('does not complete when expected roster is unavailable', () => expect(project({ lifecycle:'CLOSED', expectedParticipantIds:null, closedDiaryParticipantIds:['a'] })).toBe('UNKNOWN'));
  it('requires full expected coverage', () => expect(project({ lifecycle:'CLOSED', expectedParticipantIds:['a','b'], closedDiaryParticipantIds:['a'] })).toBe('NOT_SATISFIED'));
  it('completes only on CLOSED and complete coverage', () => expect(project({ lifecycle:'CLOSED', expectedParticipantIds:['a','b'], closedDiaryParticipantIds:['b','a'] })).toBe('SATISFIED'));
  it('rejects malformed closed diary participant evidence', () => expect(project({ lifecycle:'CLOSED', expectedParticipantIds:['a'], closedDiaryParticipantIds:['a',' '] })).toBe('UNKNOWN'));
  it('rejects ambiguous duplicate expected participants', () => expect(project({ lifecycle:'CLOSED', expectedParticipantIds:['a','a'], closedDiaryParticipantIds:['a'] })).toBe('UNKNOWN'));
});
