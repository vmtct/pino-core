import { DomainError } from "../../../../platform/errors/domain-error";
import { ErrorCode } from "../../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../../platform/ids/canonical-id";
import type { SqlExecutor } from "../../../../platform/persistence/sql-executor";
import type { Center, CenterId, CenterStatus } from "../../domain/center";
import type { CenterRepository } from "../../domain/center-repository";

interface CenterRow {
  id: string;
  center_key: string;
  display_name: string;
  time_zone: string;
  status: CenterStatus;
  created_at: string;
  updated_at: string;
}

export class D1CenterRepository implements CenterRepository {
  constructor(private readonly executor: SqlExecutor) {}

  async findById(id: CenterId): Promise<Center | null> {
    try {
      const row = await this.executor.prepare("SELECT * FROM centers WHERE id = ?").bind(id).first<CenterRow>();
      return row ? mapRow(row) : null;
    } catch (cause) {
      persistenceUnavailable(cause);
    }
  }

  async findByKey(key: string): Promise<Center | null> {
    try {
      const row = await this.executor.prepare("SELECT * FROM centers WHERE center_key = ?").bind(key).first<CenterRow>();
      return row ? mapRow(row) : null;
    } catch (cause) {
      persistenceUnavailable(cause);
    }
  }

  async listActive(): Promise<Center[]> {
    try {
      const rows = await this.executor.prepare("SELECT * FROM centers WHERE status = 'active' ORDER BY display_name, id").all<CenterRow>();
      return rows.results.map(mapRow);
    } catch (cause) {
      persistenceUnavailable(cause);
    }
  }

  prepareInsert(center: Center): D1PreparedStatement {
    return this.executor.prepare(`
      INSERT INTO centers(id, center_key, display_name, time_zone, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(center.id, center.key, center.displayName, center.timeZone, center.status, center.createdAt, center.updatedAt);
  }

  prepareInsertIfMissing(center: Center): D1PreparedStatement {
    return this.executor.prepare(`
      INSERT INTO centers(id, center_key, display_name, time_zone, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(center_key) DO NOTHING
    `).bind(center.id, center.key, center.displayName, center.timeZone, center.status, center.createdAt, center.updatedAt);
  }

  async insertIfMissing(center: Center): Promise<void> {
    try {
      await this.prepareInsertIfMissing(center).run();
    } catch (cause) {
      persistenceUnavailable(cause);
    }
  }
}

function mapRow(row: CenterRow): Center {
  return {
    id: parseCanonicalId<"center">(row.id),
    key: row.center_key,
    displayName: row.display_name,
    timeZone: row.time_zone,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function persistenceUnavailable(cause: unknown): never {
  throw new DomainError({
    code: ErrorCode.DatabaseUnavailable,
    message: "Center persistence is unavailable",
    category: "infrastructure",
    httpStatus: 503,
    retryable: true,
    cause,
  });
}
