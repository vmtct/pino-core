/**
 * PAP-1839 / PNR-IDENTITY: one-time internal-only Staging diagnostic.
 * No inputs, public route, writes, OTP, external request or private values in output.
 */
export type PAP1839AllowlistStatus =
  | "MATCH"
  | "MISMATCH"
  | "INVALID_ALLOWLIST"
  | "NO_EVIDENCE"
  | "NOT_AVAILABLE";

interface DiagnosticEnv {
  APP_ENV: string;
  DB: D1Database;
  PINER_ZBS_AUTH_TEST_PHONE?: string | undefined;
}

interface EvidenceCount {
  challenge_count: number;
  contact_count: number;
  matching_count: number;
  eligible_count: number;
}

const START = "2026-11-11T23:40:00.000Z";
const END = "2026-11-12T00:00:00.000Z";

export async function inspectPAP1839Allowlist(
  env: DiagnosticEnv,
): Promise<{ status: PAP1839AllowlistStatus }> {
  if (env.APP_ENV !== "staging") return { status: "NOT_AVAILABLE" };
  const secret = env.PINER_ZBS_AUTH_TEST_PHONE;
  if (typeof secret !== "string" || !/^\+84[35789]\d{8}$/.test(secret)) {
    return { status: "INVALID_ALLOWLIST" };
  }
  // The database evaluates equality. A raw phone value never crosses the RPC boundary.
  const sql = [
    "SELECT COUNT(*) AS challenge_count,",
    "COUNT(DISTINCT ch.parent_contact_identifier_id) AS contact_count,",
    "COALESCE(SUM(CASE WHEN c.normalized_value = ? THEN 1 ELSE 0 END), 0) AS matching_count,",
    "COALESCE(SUM(CASE WHEN p.status = 'ACTIVE' AND c.retired_at IS NULL THEN 1 ELSE 0 END), 0) AS eligible_count",
    "FROM parent_auth_challenges ch",
    "JOIN parent_contact_identifiers c ON c.id = ch.parent_contact_identifier_id",
    "JOIN parent_users p ON p.id = ch.parent_user_id",
    "WHERE ch.cancellation_reason = 'DELIVERY_FAILED' AND ch.issued_at >= ? AND ch.issued_at < ?",
  ].join(" ");
  const row = await env.DB.prepare(sql).bind(secret, START, END).first<EvidenceCount>();
  if (row?.challenge_count !== 2 || row.contact_count !== 1 || row.eligible_count !== 2) {
    return { status: "NO_EVIDENCE" };
  }
  if (row.matching_count === 2) return { status: "MATCH" };
  if (row.matching_count === 0) return { status: "MISMATCH" };
  return { status: "NO_EVIDENCE" };
}
