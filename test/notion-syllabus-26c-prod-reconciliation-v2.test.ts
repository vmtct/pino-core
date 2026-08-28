import { env } from "cloudflare:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import sourceSnapshot from "../docs/migrations/notion-syllabus-26c-source.json";
import {
  buildPreflightSql,
  classifySyllabus26c,
  loadExpectedSyllabus26c,
  type Syllabus26cPreflightRow,
} from "../ops/notion-syllabus-26c-prod-reconciliation";
import {
  buildMutationSql,
  buildMutationStatements,
} from "../ops/notion-syllabus-26c-prod-reconciliation-v2";

const occurredAt = "2026-08-28T14:00:00.000Z";
const coreSha = "000000f5a863cb2c92d84f606c11e84b95574861";
const roots: string[] = [];

async function sourceFixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "notion-syllabus-26c-prod-v2-"));
  roots.push(root);
  const sourcePath = join(root, "source.json");
  await writeFile(sourcePath, JSON.stringify(sourceSnapshot), "utf8");
  return sourcePath;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("Notion Syllabus 26C production reconciliation v2", () => {
  it("uses an aggregate CTE final guard instead of a deeply nested expression tree", async () => {
    const sourcePath = await sourceFixture();
    const statements = await buildMutationStatements(occurredAt, coreSha, sourcePath);
    const sql = await buildMutationSql(occurredAt, coreSha, sourcePath);
    const audit = statements.at(-1)!;

    expect(statements).toHaveLength(73);
    expect(statements.filter((statement) => statement.startsWith("INSERT INTO syllabi"))).toHaveLength(36);
    expect(statements.filter((statement) => statement.startsWith("INSERT INTO legacy_id_mappings"))).toHaveLength(36);
    expect(audit).toMatch(/^WITH expected_final/);
    expect(audit).toContain("exact_rows AS");
    expect(audit).toContain("(SELECT COUNT(*) FROM exact_rows)=36");
    expect(audit.match(/EXISTS\(/g) ?? []).toHaveLength(0);
    expect(new TextEncoder().encode(sql).byteLength).toBeLessThan(80000);
    expect(sql).not.toMatch(/\b(?:UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\b/i);
    expect(sql).not.toMatch(/\b(?:sessions|session_learning_owners|attendance_records|classroom_diaries)\b/i);
  });

  it("executes all 73 statements as a D1 batch and converges to the exact reviewed state", async () => {
    const sourcePath = await sourceFixture();
    const expected = await loadExpectedSyllabus26c(sourcePath);
    const before = await env.DB.prepare(buildPreflightSql(expected)).all<Syllabus26cPreflightRow>();
    expect(classifySyllabus26c(before.results)).toBe("READY");

    const statements = await buildMutationStatements(occurredAt, coreSha, sourcePath);
    const results = await env.DB.batch(statements.map((statement) => env.DB.prepare(statement)));
    expect(results).toHaveLength(73);
    expect(results.every((result) => result.success)).toBe(true);

    const after = await env.DB.prepare(buildPreflightSql(expected)).all<Syllabus26cPreflightRow>();
    expect(classifySyllabus26c(after.results)).toBe("ALREADY_APPLIED");

    const audit = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM audit_events WHERE action='catalog.syllabus_26c_identity_reconciled'",
    ).first<{ n: number }>();
    expect(audit?.n).toBe(1);
  });
});
