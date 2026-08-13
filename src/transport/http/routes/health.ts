import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { jsonResponse } from "../response";

export function live(): Response {
  return jsonResponse({ status: "ok" });
}

export async function ready(database: D1Database): Promise<Response> {
  try {
    const result = await database.prepare(`
      SELECT COUNT(*) AS count
      FROM sqlite_master
      WHERE type = 'table' AND name IN ('legacy_id_mappings', 'audit_events')
    `).first<{ count: number }>();

    if (result?.count !== 2) throw new Error("Foundation tables are missing");
    return jsonResponse({ status: "ready" });
  } catch (cause) {
    throw new DomainError({
      code: ErrorCode.DatabaseUnavailable,
      message: "Database is not ready",
      category: "infrastructure",
      httpStatus: 503,
      retryable: true,
      cause,
    });
  }
}

