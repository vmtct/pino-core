import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const disposableTables = [
  "parents",
  "students",
  "lead_public_registrations",
  "identity_promotions",
  "student_trials",
  "running_class_weekdays",
  "session_access_offers",
  "booking_access_decisions",
  "weekly_explore_claims",
  "upgrade_intents",
  "capacity_holds",
] as const;

describe("learner/delivery greenfield A0 schema boundary", () => {
  it("keeps retired prototype-only tables absent and receipt coupling removed", async () => {
    const names = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name IN (${disposableTables.map(() => "?").join(",")})`,
    ).bind(...disposableTables).all<{ name: string }>();
    expect(names.results).toEqual([]);
    expect(await env.DB.prepare(`SELECT count(*) count FROM enrollments`).first<{count:number}>()).toMatchObject({count:0});

    const contactColumns = await env.DB.prepare(`SELECT name FROM pragma_table_info('parent_contact_identifiers')`).all<{name:string}>();
    const guardianColumns = await env.DB.prepare(`SELECT name FROM pragma_table_info('guardian_relationships')`).all<{name:string}>();
    expect(contactColumns.results.map(row=>row.name)).toContain("parent_user_id");
    expect(guardianColumns.results.map(row=>row.name)).toContain("student_id");
    expect(await env.DB.prepare("SELECT count(*) count FROM sqlite_master WHERE type='table' AND name IN ('parent_auth_challenges','parent_auth_sessions')").first())
      .toEqual({ count: 2 });

    const coupling = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE name IN ('command_receipt_registration_state','idx_command_receipts_one_subject_command')`,
    ).all<{ name: string }>();
    expect(coupling.results).toEqual([]);
  });

  it("retains preserved foundation tables and immutable history guards", async () => {
    const expected = [
      "access_users",
      "access_roles",
      "access_permissions",
      "access_role_assignments",
      "audit_events",
      "centers",
      "command_receipts",
      "legacy_id_mappings",
      "media_assets",
      "policy_streams",
      "workforce_staff_members",
      "terms",
      "term_weeks",
      "workforce_shift_templates",
    ];
    const rows = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name IN (${expected.map(() => "?").join(",")}) ORDER BY name`,
    ).bind(...expected).all<{ name: string }>();
    expect(rows.results.map((row) => row.name)).toEqual([...expected].sort());

    const triggers = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type='trigger' AND name IN ('audit_events_immutable_delete','legacy_id_mappings_immutable_delete','access_permission_registry_revision_immutable_delete') ORDER BY name`,
    ).all<{ name: string }>();
    expect(triggers.results.map((row) => row.name)).toEqual([
      "access_permission_registry_revision_immutable_delete",
      "audit_events_immutable_delete",
      "legacy_id_mappings_immutable_delete",
    ]);
  });

  it("keeps receipts generic with scope-and-key uniqueness only", async () => {
    const subjectId = createCanonicalId();
    const now = new Date().toISOString();
    const first = createCanonicalId<"command_receipt">();
    const second = createCanonicalId<"command_receipt">();
    await env.DB.batch([
      receipt(first, "workforce.shift.publish", "a".repeat(64), subjectId, now),
      receipt(second, "workforce.shift.publish", "b".repeat(64), subjectId, now),
    ]);

    const count = await env.DB.prepare(
      "SELECT count(*) count FROM command_receipts WHERE subject_id=?",
    ).bind(subjectId).first<{ count: number }>();
    expect(Number(count?.count)).toBe(2);
    await expect(receipt(createCanonicalId<"command_receipt">(), "workforce.shift.publish", "a".repeat(64), subjectId, now).run())
      .rejects.toThrow(/UNIQUE/);
  });
});

function receipt(id: string, scope: string, keyHash: string, subjectId: string, completedAt: string) {
  return env.DB.prepare(
    `INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
     VALUES(?,?,?,?,?,'{}',?)`,
  ).bind(id, scope, keyHash, "f".repeat(64), subjectId, completedAt);
}
