import type { CanonicalId } from "../../../platform/ids/canonical-id";

export interface CenterHouseClosureReader {
  isClosed(centerId: CanonicalId<"center">, localDate: string): Promise<boolean>;
}

export class D1CenterHouseClosureReader implements CenterHouseClosureReader {
  constructor(private readonly db: D1Database) {}

  async isClosed(centerId: CanonicalId<"center">, localDate: string): Promise<boolean> {
    const row = await this.db.prepare(`
      SELECT 1 AS closed
      FROM calendar_exclusions
      WHERE center_id=? AND scope_type='HOUSE' AND status='ACTIVE'
        AND starts_on_local_date<=? AND ?<ends_before_local_date
      LIMIT 1
    `).bind(centerId, localDate, localDate).first<{ closed: number }>();
    return Boolean(row);
  }
}
