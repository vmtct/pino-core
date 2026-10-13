import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import { canonicalLocalDate } from "../domain/calendar-exclusion";
import type { SessionId, SessionStatus } from "../domain/session";
import type { LearningSpaceId, RunningClassId } from "../domain/topology";

export interface OperationalResponsibilitySessionSnapshot {
  id: SessionId;
  rootSessionId: SessionId;
  replacementForSessionId: SessionId | null;
  replacementDepth: number;
  centerId: CanonicalId<"center">;
  runningClassId: RunningClassId | null;
  learningSpaceId: LearningSpaceId | null;
  localDate: string;
  scheduledStartsLocal: string;
  scheduledEndsLocal: string;
  status: SessionStatus;
}

export interface OperationalSessionRootContext {
  id: SessionId;
  rootSessionId: SessionId;
  runningClassId: RunningClassId | null;
  centerId: CanonicalId<"center">;
  localDate: string;
  scheduledStartsLocal: string;
  scheduledEndsLocal: string;
  status: SessionStatus;
}

export interface OperationalResponsibilitySessionProvider {
  listForRunningClassWorkDate(
    runningClassId: RunningClassId,
    localDate: string,
  ): Promise<readonly OperationalResponsibilitySessionSnapshot[]>;
  resolveRootContextForSession(sessionId: SessionId): Promise<OperationalSessionRootContext | null>;
}

interface Row {
  id: string;
  root_session_id: string;
  replacement_for_session_id: string | null;
  replacement_depth: number;
  center_id: string;
  running_class_id: string | null;
  learning_space_id: string | null;
  local_date: string;
  scheduled_starts_local: string;
  scheduled_ends_local: string;
  status: SessionStatus;
}

export class DeliveryOperationalResponsibilitySessionProvider implements OperationalResponsibilitySessionProvider {
  constructor(private readonly db: D1Database) {}

  async resolveRootContextForSession(sessionId: SessionId): Promise<OperationalSessionRootContext | null> {
    const row = await this.db.prepare(`
      WITH RECURSIVE session_ancestry AS (
        SELECT s.id,s.replacement_for_session_id,s.running_class_id,s.center_id,s.local_date,s.status,
          0 replacement_depth,','||s.id||',' lineage_path,0 cycle_detected
        FROM sessions s WHERE s.id=?
        UNION ALL
        SELECT parent.id,parent.replacement_for_session_id,parent.running_class_id,parent.center_id,parent.local_date,parent.status,
          child.replacement_depth+1,child.lineage_path||parent.id||',',
          CASE WHEN instr(child.lineage_path,','||parent.id||',')>0 THEN 1 ELSE 0 END
        FROM sessions parent
        JOIN session_ancestry child ON child.replacement_for_session_id=parent.id
        WHERE child.cycle_detected=0
      ), roots AS (
        SELECT * FROM session_ancestry WHERE replacement_for_session_id IS NULL AND cycle_detected=0
      )
      SELECT leaf.id,root.id root_session_id,root.running_class_id root_running_class_id,
        leaf.center_id,leaf.local_date,leaf.scheduled_starts_local,leaf.scheduled_ends_local,leaf.status
      FROM sessions leaf
      JOIN roots root ON 1=1
      WHERE leaf.id=?
        AND (SELECT count(*) FROM roots)=1
        AND NOT EXISTS (
          SELECT 1 FROM session_ancestry node
          WHERE node.cycle_detected=1
             OR node.center_id<>leaf.center_id
             OR node.local_date<>leaf.local_date
             OR (node.id<>leaf.id AND node.status<>'CANCELLED')
        )
      LIMIT 1
    `).bind(sessionId, sessionId).first<{
      id:string;root_session_id:string;root_running_class_id:string|null;center_id:string;local_date:string;
      scheduled_starts_local:string;scheduled_ends_local:string;status:SessionStatus;
    }>();
    return row ? {
      id:parseCanonicalId<"session">(row.id),rootSessionId:parseCanonicalId<"session">(row.root_session_id),
      runningClassId:row.root_running_class_id?parseCanonicalId<"running_class">(row.root_running_class_id):null,
      centerId:parseCanonicalId<"center">(row.center_id),localDate:row.local_date,scheduledStartsLocal:row.scheduled_starts_local,
      scheduledEndsLocal:row.scheduled_ends_local,status:row.status,
    } : null;
  }

  async listForRunningClassWorkDate(
    runningClassId: RunningClassId,
    localDate: string,
  ): Promise<readonly OperationalResponsibilitySessionSnapshot[]> {
    const date = canonicalLocalDate(localDate);
    const rows = await this.db.prepare(`
      WITH RECURSIVE responsibility_session_lineage AS (
        SELECT
          s.id,s.id root_session_id,s.replacement_for_session_id,0 replacement_depth,
          s.center_id,s.running_class_id,s.learning_space_id,s.local_date,
          s.scheduled_starts_local,s.scheduled_ends_local,s.status
        FROM sessions s
        WHERE s.running_class_id=? AND s.local_date=? AND s.replacement_for_session_id IS NULL
        UNION ALL
        SELECT
          child.id,parent.root_session_id,child.replacement_for_session_id,parent.replacement_depth+1,
          child.center_id,child.running_class_id,child.learning_space_id,child.local_date,
          child.scheduled_starts_local,child.scheduled_ends_local,child.status
        FROM sessions child
        JOIN responsibility_session_lineage parent ON child.replacement_for_session_id=parent.id
      )
      SELECT * FROM responsibility_session_lineage
      ORDER BY root_session_id,replacement_depth,scheduled_starts_local,scheduled_ends_local,id
    `).bind(runningClassId, date).all<Row>();
    return rows.results.map(mapRow);
  }
}

function mapRow(row: Row): OperationalResponsibilitySessionSnapshot {
  return {
    id: parseCanonicalId<"session">(row.id),
    rootSessionId: parseCanonicalId<"session">(row.root_session_id),
    replacementForSessionId: row.replacement_for_session_id
      ? parseCanonicalId<"session">(row.replacement_for_session_id)
      : null,
    replacementDepth: row.replacement_depth,
    centerId: parseCanonicalId<"center">(row.center_id),
    runningClassId: row.running_class_id ? parseCanonicalId<"running_class">(row.running_class_id) : null,
    learningSpaceId: row.learning_space_id ? parseCanonicalId<"learning_space">(row.learning_space_id) : null,
    localDate: row.local_date,
    scheduledStartsLocal: row.scheduled_starts_local,
    scheduledEndsLocal: row.scheduled_ends_local,
    status: row.status,
  };
}
