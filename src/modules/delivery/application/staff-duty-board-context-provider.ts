import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import type { CenterId } from "../../center/domain/center";
import type { SessionId } from "../domain/session";
import type { LearningSpaceId, RunningClassId } from "../domain/topology";

export interface StaffDutyBoardLearningSpaceSnapshot {
  id: LearningSpaceId;
  displayName: string;
}

export interface StaffDutyBoardRunningClassSnapshot {
  id: RunningClassId;
  learningSpaceId: LearningSpaceId;
  operationalName: string;
}

export interface StaffDutyBoardSessionSnapshot {
  id: SessionId;
  centerId: CenterId;
  runningClassId: RunningClassId | null;
  learningSpaceId: LearningSpaceId | null;
  localDate: string;
  scheduledStartsLocal: string;
  scheduledEndsLocal: string;
  status: string;
}

export interface StaffDutyBoardDeliveryContext {
  learningSpaces: readonly StaffDutyBoardLearningSpaceSnapshot[];
  runningClasses: readonly StaffDutyBoardRunningClassSnapshot[];
  sessions: readonly StaffDutyBoardSessionSnapshot[];
}

export interface StaffDutyBoardDeliveryContextProvider {
  resolve(input: {
    learningSpaceIds: readonly LearningSpaceId[];
    runningClassIds: readonly RunningClassId[];
    sessionIds: readonly SessionId[];
  }): Promise<StaffDutyBoardDeliveryContext>;
  resolvePlanningWindow(input: {
    centerId: CenterId;
    runningClassIds: readonly RunningClassId[];
    startDate: string;
    endDate: string;
  }): Promise<StaffDutyBoardDeliveryContext>;
}

interface LearningSpaceRow { id: string; display_name: string; }
interface RunningClassRow { id: string; learning_space_id: string; operational_name: string; }
interface SessionRow {
  id: string;
  center_id: string;
  running_class_id: string | null;
  learning_space_id: string | null;
  local_date: string;
  scheduled_starts_local: string;
  scheduled_ends_local: string;
  status: string;
}

export class DeliveryStaffDutyBoardContextProvider implements StaffDutyBoardDeliveryContextProvider {
  constructor(private readonly db: D1Database) {}

  async resolve(input: {
    learningSpaceIds: readonly LearningSpaceId[];
    runningClassIds: readonly RunningClassId[];
    sessionIds: readonly SessionId[];
  }): Promise<StaffDutyBoardDeliveryContext> {
    const sessions = await this.sessions(unique(input.sessionIds));
    return this.context({
      sessions,
      learningSpaceIds: unique([
        ...input.learningSpaceIds,
        ...sessions.flatMap((row) => row.learningSpaceId ? [row.learningSpaceId] : []),
      ]),
      runningClassIds: unique([
        ...input.runningClassIds,
        ...sessions.flatMap((row) => row.runningClassId ? [row.runningClassId] : []),
      ]),
    });
  }

  async resolvePlanningWindow(input: {
    centerId: CenterId;
    runningClassIds: readonly RunningClassId[];
    startDate: string;
    endDate: string;
  }): Promise<StaffDutyBoardDeliveryContext> {
    const runningClassIds = unique(input.runningClassIds);
    const sessions = await this.sessionsForWindow(input.centerId, runningClassIds, input.startDate, input.endDate);
    return this.context({
      sessions,
      learningSpaceIds: unique(sessions.flatMap((row) => row.learningSpaceId ? [row.learningSpaceId] : [])),
      runningClassIds: unique([
        ...runningClassIds,
        ...sessions.flatMap((row) => row.runningClassId ? [row.runningClassId] : []),
      ]),
    });
  }

  private async context(input: {
    sessions: readonly StaffDutyBoardSessionSnapshot[];
    learningSpaceIds: readonly LearningSpaceId[];
    runningClassIds: readonly RunningClassId[];
  }): Promise<StaffDutyBoardDeliveryContext> {
    const [learningSpaces, runningClasses] = await Promise.all([
      this.learningSpaces(unique(input.learningSpaceIds)),
      this.runningClasses(unique(input.runningClassIds)),
    ]);
    return { learningSpaces, runningClasses, sessions: input.sessions };
  }

  private async learningSpaces(ids: readonly LearningSpaceId[]): Promise<StaffDutyBoardLearningSpaceSnapshot[]> {
    if (!ids.length) return [];
    const rows = await this.db.prepare(`SELECT id,display_name FROM learning_spaces WHERE id IN (${placeholders(ids.length)})`)
      .bind(...ids).all<LearningSpaceRow>();
    return rows.results.map((row) => ({ id: parseCanonicalId<"learning_space">(row.id), displayName: row.display_name }));
  }

  private async runningClasses(ids: readonly RunningClassId[]): Promise<StaffDutyBoardRunningClassSnapshot[]> {
    if (!ids.length) return [];
    const rows = await this.db.prepare(`SELECT id,learning_space_id,operational_name FROM running_classes WHERE id IN (${placeholders(ids.length)})`)
      .bind(...ids).all<RunningClassRow>();
    return rows.results.map((row) => ({
      id: parseCanonicalId<"running_class">(row.id),
      learningSpaceId: parseCanonicalId<"learning_space">(row.learning_space_id),
      operationalName: row.operational_name,
    }));
  }

  private async sessions(ids: readonly SessionId[]): Promise<StaffDutyBoardSessionSnapshot[]> {
    if (!ids.length) return [];
    const rows = await this.db.prepare(`SELECT id,center_id,running_class_id,learning_space_id,local_date,scheduled_starts_local,scheduled_ends_local,status FROM sessions WHERE id IN (${placeholders(ids.length)})`)
      .bind(...ids).all<SessionRow>();
    return rows.results.map(mapSession);
  }

  private async sessionsForWindow(
    centerId: CenterId,
    runningClassIds: readonly RunningClassId[],
    startDate: string,
    endDate: string,
  ): Promise<StaffDutyBoardSessionSnapshot[]> {
    if (!runningClassIds.length) return [];
    const rows = await this.db.prepare(`SELECT id,center_id,running_class_id,learning_space_id,local_date,scheduled_starts_local,scheduled_ends_local,status
      FROM sessions
      WHERE center_id=? AND local_date BETWEEN ? AND ? AND running_class_id IN (${placeholders(runningClassIds.length)})
      ORDER BY local_date,scheduled_starts_local,id`)
      .bind(centerId, startDate, endDate, ...runningClassIds).all<SessionRow>();
    return rows.results.map(mapSession);
  }
}

function mapSession(row: SessionRow): StaffDutyBoardSessionSnapshot {
  return {
    id: parseCanonicalId<"session">(row.id),
    centerId: parseCanonicalId<"center">(row.center_id),
    runningClassId: row.running_class_id ? parseCanonicalId<"running_class">(row.running_class_id) : null,
    learningSpaceId: row.learning_space_id ? parseCanonicalId<"learning_space">(row.learning_space_id) : null,
    localDate: row.local_date,
    scheduledStartsLocal: row.scheduled_starts_local,
    scheduledEndsLocal: row.scheduled_ends_local,
    status: row.status,
  };
}

function unique<T extends string>(values: readonly T[]): T[] { return [...new Set(values)]; }
function placeholders(count: number): string { return Array.from({ length: count }, () => "?").join(","); }
