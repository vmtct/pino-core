/** PAP-2459: unmounted read-only own Person projection for the existing Piner session. */
import { isCanonicalId } from "../../../platform/ids/canonical-id";
import type { ParentAuthService } from "./parent-auth-service";

type Auth = Pick<ParentAuthService, "validateParentSession" | "getParentSessionSummary">;
type Identity = { parentUserId: string; personId: string | null; personVersion: number | null; parentStatus: string; displayName: string | null };
export type PinerOwnProfile = Readonly<{ displayName: string | null; code: null }>;

// No subject selector: the only lookup key is the authenticated Parent principal.
// Person currently has no canonical human-facing profile code; do not invent one.
// Mounting and program admission are separate from this source-only candidate.
export function createPinerOwnProfileReader(db: D1Database, auth: Auth, bearer: string, clock: () => Date = () => new Date()) {
  async function identity(parentUserId: string): Promise<Identity | null> {
    const rows = (await db.prepare(
      "SELECT id parentUserId, person_id personId, person_version personVersion, status parentStatus, display_name displayName FROM parent_user_identity_view WHERE id=? LIMIT 2",
    ).bind(parentUserId).all<Identity>()).results;
    const row = rows[0];
    if (rows.length !== 1 || !row || row.parentUserId !== parentUserId || row.parentStatus !== "ACTIVE" ||
      typeof row.personId !== "string" || !isCanonicalId(row.personId) || typeof row.personVersion !== "number" ||
      !Number.isSafeInteger(row.personVersion) || row.personVersion < 1 ||
      (row.displayName !== null && (typeof row.displayName !== "string" || row.displayName.trim().length < 1 || row.displayName.trim().length > 160))) return null;
    return row;
  }
  return async (): Promise<PinerOwnProfile | null> => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(bearer)) return null;
    const at = clock().toISOString();
    const principal = await auth.validateParentSession(bearer, at);
    if (principal.principalType !== "PARENT_USER" || !isCanonicalId(principal.parentUserId) || !isCanonicalId(principal.sessionId)) return null;
    const summary = await auth.getParentSessionSummary(principal);
    const issued = Date.parse(summary.issuedAt), expires = Date.parse(summary.expiresAt), now = Date.parse(at);
    if (summary.parentUserId !== principal.parentUserId || summary.sessionId !== principal.sessionId ||
      !Number.isFinite(issued) || !Number.isFinite(expires) || issued > now || expires <= now || expires <= issued) return null;
    const before = await identity(principal.parentUserId);
    if (!before) return null;
    const freshAt = clock().toISOString();
    const fresh = await auth.validateParentSession(bearer, freshAt);
    if (fresh.principalType !== principal.principalType || fresh.parentUserId !== principal.parentUserId ||
      fresh.sessionId !== principal.sessionId || Date.parse(freshAt) >= expires) return null;
    const after = await identity(fresh.parentUserId);
    if (!after || after.personId !== before.personId || after.personVersion !== before.personVersion ||
      after.displayName !== before.displayName) return null;
    return Object.freeze({ displayName: after.displayName, code: null });
  };
}
