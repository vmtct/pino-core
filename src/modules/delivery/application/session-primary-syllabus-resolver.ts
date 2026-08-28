import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import type { SyllabusId } from "../../catalog/domain/catalog";
import { canonicalLocalDate } from "../domain/calendar-exclusion";

interface WindowRow { syllabus_id: string }

export class SessionPrimarySyllabusResolver {
  constructor(private readonly db: D1Database) {}

  async resolve(
    pathProgramId: CanonicalId<"path_program">,
    localDateValue: string,
  ): Promise<SyllabusId | null> {
    const localDate = canonicalLocalDate(localDateValue);
    const rows = await this.db.prepare(
      `SELECT syllabus_id FROM syllabus_delivery_windows
       WHERE path_program_id=? AND status='ACTIVE'
         AND starts_on_local_date<=? AND ?<ends_before_local_date
       ORDER BY starts_on_local_date,id LIMIT 2`,
    ).bind(pathProgramId, localDate, localDate).all<WindowRow>();
    if (rows.results.length > 1) throw new Error("SYLLABUS_DELIVERY_WINDOW_OVERLAP");
    return rows.results[0]
      ? parseCanonicalId<"syllabus">(rows.results[0].syllabus_id)
      : null;
  }
}
