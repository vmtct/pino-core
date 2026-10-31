/** PAP-724 V18b pure greenfield Diary contract. Source truth is a Path Diary,
 * not a Mission nor a materialized Session. No attendance/PLS/fee mutations.
 * Persistence, role/center authorization and private R2 verification belong to the Core writer.
 */
export type PathDiaryStatus = 'REGISTERED' | 'CLOSED';
export type MissionCompletion = boolean | null;

export interface PathDiaryMission {
  id: string;
  missionId: string | null;
  code: string;
  name: string;
  completed: MissionCompletion;
  /** Non-null only after an authenticated, durable SaveDraft command. */
  outcomeSavedVersion: number | null;
}
export interface PathDiary {
  id: string;
  studentId: string;
  teachingContextKey: string;
  pathKey: string;
  status: PathDiaryStatus;
  missions: PathDiaryMission[];
  interest: number | null;
  notes: string | null;
  difficulty: string | null;
  /** Persisted server-side origin/audit fields. Present on Core readback; pure domain drafts may omit them. */
  centerId?: string;
  runningClassId?: string | null;
  registeredAt?: string;
  registeredByUserId?: string;
  draftSavedAt?: string | null;
  draftSavedByUserId?: string | null;
  closedAt?: string | null;
  closedByUserId?: string | null;
  updatedAt?: string;
  draftSavedVersion: number | null;
  version: number;
}
export interface NewPathDiary {
  id: string;
  studentId: string;
  teachingContextKey: string;
  pathKey: string;
  mission?: Pick<PathDiaryMission, 'id' | 'missionId' | 'code' | 'name'>;
}
export interface ClosePathDiary {
  interest: number;
  notes: string;
  difficulty?: string | null;
  /** Must represent verified private evidence, never browser-selected uploads. */
  confirmedEvidenceCount: number;
}
export class PathDiaryError extends Error {
  constructor(readonly code: string) { super(code); this.name = 'PathDiaryError'; }
}
function required(value: string, code: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new PathDiaryError(code);
  return value.trim();
}
function normalizedMission(mission: NonNullable<NewPathDiary['mission']>): PathDiaryMission {
  const id = required(mission.id, 'MISSION_ENTRY_ID_REQUIRED');
  const code = required(mission.code, 'MISSION_CODE_REQUIRED').toUpperCase();
  const name = required(mission.name, 'MISSION_NAME_REQUIRED');
  return {id, missionId: mission.missionId || null, code, name, completed: null, outcomeSavedVersion: null};
}
export function pathDiaryIdentity(input: Pick<NewPathDiary,'studentId'|'teachingContextKey'|'pathKey'>): string {
  return JSON.stringify([
    required(input.studentId, 'STUDENT_REQUIRED'),
    required(input.teachingContextKey, 'TEACHING_CONTEXT_REQUIRED'),
    required(input.pathKey, 'PATH_REQUIRED').toLowerCase(),
  ]);
}
export function registerPathDiary(input: NewPathDiary): PathDiary {
  pathDiaryIdentity(input);
  return {
    id: required(input.id,'DIARY_ID_REQUIRED'), studentId: input.studentId.trim(),
    teachingContextKey: input.teachingContextKey.trim(), pathKey: input.pathKey.trim().toLowerCase(),
    status:'REGISTERED',missions:input.mission?[normalizedMission(input.mission)]:[],interest:null,notes:null,
    difficulty:null,draftSavedVersion:null,version:1,
  };
}
function writable(current: PathDiary, version: number): void {
  if (current.status !== 'REGISTERED') throw new PathDiaryError('DIARY_CLOSED');
  if (!Number.isSafeInteger(version) || version !== current.version) throw new PathDiaryError('DIARY_VERSION_CONFLICT');
}
/** Draft may persist true/false/null per mission without closing Diary. Unsaved UI selections cannot unlock append. */
export function savePathDiaryDraft(
  current: PathDiary, expectedVersion: number, outcomes: Readonly<Record<string,MissionCompletion>>,
  fields: Partial<Pick<PathDiary,'interest'|'notes'|'difficulty'>> = {},
): PathDiary {
  writable(current,expectedVersion);
  const keys = Object.keys(outcomes);
  if (keys.some(id=>!current.missions.some(m=>m.id===id))) throw new PathDiaryError('MISSION_ENTRY_NOT_FOUND');
  for (const value of Object.values(outcomes)) if (value !== null && typeof value !== 'boolean') throw new PathDiaryError('MISSION_OUTCOME_INVALID');
  if (fields.interest != null && (!Number.isInteger(fields.interest) || fields.interest < 1 || fields.interest > 4)) throw new PathDiaryError('INTEREST_INVALID');
  const nextVersion=current.version+1;
  return {...current,version:nextVersion,draftSavedVersion:nextVersion,
    interest:fields.interest===undefined?current.interest:fields.interest,
    notes:fields.notes===undefined?current.notes:fields.notes,
    difficulty:fields.difficulty===undefined?current.difficulty:fields.difficulty,
    missions:current.missions.map(m=>Object.prototype.hasOwnProperty.call(outcomes,m.id)
      ? {...m,completed:outcomes[m.id]??null,outcomeSavedVersion:outcomes[m.id]==null?null:nextVersion}
      : {...m}),
  };
}
/** The server also checks Path/catalog prerequisite authorization before calling this. */
export function appendPathMission(
  current: PathDiary, expectedVersion:number, mission: NonNullable<NewPathDiary['mission']>,
):PathDiary {
  writable(current,expectedVersion);
  if (!current.missions.length || current.missions.some(m=>m.completed!==true || m.outcomeSavedVersion===null))
    throw new PathDiaryError('SAVE_ALL_COMPLETED_MISSIONS_BEFORE_APPEND');
  const next=normalizedMission(mission);
  if (current.missions.some(m=>m.id===next.id || m.code===next.code))
    throw new PathDiaryError('MISSION_ALREADY_IN_DIARY');
  return {...current,version:current.version+1,missions:[...current.missions,next]};
}
export function closePathDiary(
  current:PathDiary,expectedVersion:number,input:ClosePathDiary,
):PathDiary {
  writable(current,expectedVersion);
  if (!Number.isInteger(input.interest) || input.interest<1 || input.interest>4)
    throw new PathDiaryError('INTEREST_INVALID');
  if (!input.notes || !input.notes.trim()) throw new PathDiaryError('DIARY_NOTES_REQUIRED');
  if (input.interest===1 && !input.difficulty?.trim()) throw new PathDiaryError('DIFFICULTY_REQUIRED');
  if (!Number.isSafeInteger(input.confirmedEvidenceCount)||input.confirmedEvidenceCount<0)
    throw new PathDiaryError('PRIVATE_EVIDENCE_REQUIRED');
  return {...current,status:'CLOSED',version:current.version+1,interest:input.interest,
    notes:input.notes.trim(),difficulty:input.difficulty?.trim()||null};
}
/** Closed status, not draft-completed Mission, is the Learning closure evidence. */
export function isPathDiaryClosed(current:PathDiary):boolean {
  return current.status==='CLOSED';
}
