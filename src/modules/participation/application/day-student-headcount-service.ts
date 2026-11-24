import type { ClassroomTodayProjection } from "./session-free-classroom-today-service";

// PAP-1938 / PAP-1934 / Epic PAP-1064: read-only projected, NOT actual attendance.
// Every student is counted only once in a Path on the selected Center/date.
export type DayHeadcountRow = {
  pathProgramId: string;
  pathDisplayName: string;
  male: number;
  female: number;
  unknown: number;
  total: number;
};
type Occurrence = { occurrence: { pathProgramId: string }; roster: readonly { studentProfileId: string }[] };

export function summarizeDayHeadcounts(
  occurrences: readonly Occurrence[],
  genders: ReadonlyMap<string, string | null>,
  pathNames: ReadonlyMap<string, string>,
): DayHeadcountRow[] {
  const byPath = new Map<string, Set<string>>();
  for (const { occurrence, roster } of occurrences) {
    const pathId = occurrence.pathProgramId;
    const students = byPath.get(pathId) ?? new Set<string>();
    for (const member of roster) students.add(member.studentProfileId);
    byPath.set(pathId, students);
  }
  const rows: DayHeadcountRow[] = [];
  for (const [pathProgramId, studentIds] of byPath) {
    let male = 0, female = 0, unknown = 0;
    for (const studentId of studentIds) {
      const gender = genders.get(studentId);
      if (gender === "MALE") male++;
      else if (gender === "FEMALE") female++;
      else unknown++;
    }
    rows.push({
      pathProgramId,
      pathDisplayName: pathNames.get(pathProgramId) ?? "Path chưa xác định",
      male, female, unknown,
      // Founder-approved table deliberately has NO unknown column; total is known-gender only.
      total: male + female,
    });
  }
  return rows.filter(row => row.male + row.female + row.unknown > 0)
    .sort((a, b) => a.pathDisplayName.localeCompare(b.pathDisplayName, "vi") || a.pathProgramId.localeCompare(b.pathProgramId));
}

async function lookup<T extends { id: string }>(
  db: D1Database,
  ids: readonly string[],
  table: "student_profile_identity_view" | "path_programs",
  columns: "id,gender" | "id,display_name",
): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const slice = ids.slice(offset, offset + 100);
    const statement = "SELECT " + columns + " FROM " + table + " WHERE id IN (" + slice.map(() => "?").join(",") + ")";
    rows.push(...(await db.prepare(statement).bind(...slice).all<T>()).results);
  }
  return rows;
}

export class DayStudentHeadcountService {
  constructor(private readonly db: D1Database) {}

  // Transport prefilters each Path/RunningClass with canonical ACL BEFORE
  // any Student gender read; never resolve protected data for filtered classes.
  async project(day: ClassroomTodayProjection, authorizedOccurrences: ClassroomTodayProjection["occurrences"]) {
    const centerId = day.centerId;
    const studentIds = [...new Set(authorizedOccurrences.flatMap(item => item.roster.map(member => member.studentProfileId)))];
    const pathIds = [...new Set(authorizedOccurrences.map(item => item.occurrence.pathProgramId))];
    const [students, paths] = await Promise.all([
      lookup<{ id: string; gender: string | null }>(this.db, studentIds, "student_profile_identity_view", "id,gender"),
      lookup<{ id: string; display_name: string }>(this.db, pathIds, "path_programs", "id,display_name"),
    ]);
    const genders = new Map(students.map(student => [student.id, student.gender]));
    const names = new Map(paths.map(path => [path.id, path.display_name]));
    return {
      centerId,
      localDate: day.localDate,
      rows: summarizeDayHeadcounts(authorizedOccurrences, genders, names),
      coverage: "PROJECTED_ENROLLMENTS_GRACE_AND_MANUAL_ONLY" as const,
      diagnostics: [...day.diagnostics, ...(day.occurrences.length !== authorizedOccurrences.length ? ["SCOPE_FILTERED_OCCURRENCES"] : [])],
    };
  }
}
