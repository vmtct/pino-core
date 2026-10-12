import { parseCanonicalId } from "../../../platform/ids/canonical-id";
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
  runningClassId: RunningClassId | null;
  learningSpaceId: LearningSpaceId | null;
  scheduledStartsLocal: string;
  scheduledEndsLocal: string;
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
}

interface LearningSpaceRow { id: string; display_name: string; }
interface RunningClassRow { id: string; learning_space_id: string; operational_name: string; }
interface SessionRow {
  id: string;
  running_class_id: string | null;
  learning_space_id: string | null;
  scheduled_starts_local: string;
  scheduled_ends_local: string;
}

export class DeliveryStaffDutyBoardContextProvider implements StaffDutyBoardDeliveryContextProvider {
  constructor(private readonly db: D1Database) {}

  async resolve(input: {
    learningSpaceIds: readonly LearningSpaceId[];
    runningClassIds: readonly RunningClassId[];
    sessionIds: readonly SessionId[];
  }): Promise<StaffDutyBoardDeliveryContext> {
    const learningSpaceIds = unique(input.learningSpaceIds);
    const runningClassIds = unique(input.runningClassIds);
    const sessionIds = unique(input.sessionIds);
    const [learningSpaces, runningClasses, sessions] = await Promise.all([
      this.learningSpaces(learningSpaceIds),
      this.runningClasses(runningClassIds),
      this.sessions(sessionIds),
    ]);
    return { learningSpaces, runningClasses, sessions };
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
    const rows = await this.db.prepare(`SELECT id,running_class_id,learning_space_id,scheduled_starts_local,scheduled_ends_local FROM sessions WHERE id IN (${placeholders(ids.length)})`)
      .bind(...ids).all<SessionRow>();
    return rows.results.map((row) => ({
      id: parseCanonicalId<"session">(row.id),
      runningClassId: row.running_class_id ? parseCanonicalId<"running_class">(row.running_class_id) : null,
      learningSpaceId: row.learning_space_id ? parseCanonicalId<"learning_space">(row.learning_space_id) : null,
      scheduledStartsLocal: row.scheduled_starts_local,
      scheduledEndsLocal: row.scheduled_ends_local,
    }));
  }
}

function unique<T extends string>(values: readonly T[]): T[] { return [...new Set(values)]; }
function placeholders(count: number): string { return Array.from({ length: count }, () => "?").join(","); }
