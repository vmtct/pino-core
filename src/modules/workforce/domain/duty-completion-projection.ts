/** PAP-674: projection only. Diary remains the authoritative evidence owner. */
export type DutyCompletionProjection = 'UNKNOWN' | 'SATISFIED' | 'NOT_SATISFIED';
export interface DutyDiaryCoverage {
  lifecycle: 'REGISTERED' | 'CLOSED';
  expectedParticipantIds: readonly string[] | null;
  closedDiaryParticipantIds: readonly string[];
}
/** An absent or empty expected roster cannot silently complete a duty. */
export function projectDiaryDutyCompletion(input: DutyDiaryCoverage): DutyCompletionProjection {
  if (input.lifecycle !== 'CLOSED') return 'NOT_SATISFIED';
  if (!input.expectedParticipantIds?.length) return 'UNKNOWN';
  const expected = new Set(input.expectedParticipantIds);
  if (expected.size !== input.expectedParticipantIds.length || [...expected].some(id => !id.trim())) return 'UNKNOWN';
  if (input.closedDiaryParticipantIds.some(id => !id.trim())) return 'UNKNOWN';
  const covered = new Set(input.closedDiaryParticipantIds);
  return [...expected].every(id => covered.has(id)) ? 'SATISFIED' : 'NOT_SATISFIED';
}
