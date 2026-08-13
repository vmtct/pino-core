import { parseCanonicalId, type CanonicalId } from "../../../../platform/ids/canonical-id";
import type { SqlExecutor } from "../../../../platform/persistence/sql-executor";
import type { ParentAuthSession } from "../../domain/parent-auth-session";

interface SessionRow { id: string; parent_id: string; expires_at: string; revoked_at: string | null }

export class ParentAuthRepository {
  constructor(readonly executor: SqlExecutor) {}

  prepareCreate(values: { id: CanonicalId<"parent_auth_session">; phone: string; childDob: string; tokenHash: string; createdAt: string; expiresAt: string; requestId: CanonicalId<"request"> }): D1PreparedStatement {
    return this.executor.prepare(`
      WITH matches AS (
        SELECT DISTINCT p.id FROM parents p
        JOIN parent_contact_identifiers c ON c.parent_id = p.id AND c.kind = 'phone' AND c.normalized_value = ?
        JOIN guardian_relationships g ON g.parent_id = p.id AND g.revoked_at IS NULL
        JOIN students s ON s.id = g.student_id AND s.date_of_birth = ? AND s.status = 'active'
        WHERE p.status = 'active'
      )
      INSERT INTO parent_auth_sessions (id, parent_id, token_hash, created_at, expires_at, created_request_id)
      SELECT ?, id, ?, ?, ?, ? FROM matches WHERE (SELECT COUNT(*) FROM matches) = 1
    `).bind(values.phone, values.childDob, values.id, values.tokenHash, values.createdAt, values.expiresAt, values.requestId);
  }

  async get(id: CanonicalId<"parent_auth_session">): Promise<ParentAuthSession | null> {
    return this.read(`SELECT id, parent_id, expires_at, revoked_at FROM parent_auth_sessions WHERE id = ?`, id);
  }

  async getActiveByHash(hash: string, now: string): Promise<ParentAuthSession | null> {
    return this.read(`SELECT id, parent_id, expires_at, revoked_at FROM parent_auth_sessions WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?`, hash, now);
  }

  prepareRevoke(id: CanonicalId<"parent_auth_session">, parentId: CanonicalId<"parent">, now: string, requestId: CanonicalId<"request">): D1PreparedStatement {
    return this.executor.prepare(`UPDATE parent_auth_sessions SET revoked_at = ?, revoked_request_id = ? WHERE id = ? AND parent_id = ? AND revoked_at IS NULL`).bind(now, requestId, id, parentId);
  }

  private async read(sql: string, ...bindings: unknown[]): Promise<ParentAuthSession | null> {
    const row = await this.executor.prepare(sql).bind(...bindings).first<SessionRow>();
    return row === null ? null : { id: parseCanonicalId<"parent_auth_session">(row.id), parentId: parseCanonicalId<"parent">(row.parent_id), expiresAt: row.expires_at, revokedAt: row.revoked_at };
  }
}
