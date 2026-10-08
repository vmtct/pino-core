import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

const BATCH_ID = "PAP-LEGACY-IMPORT-20260923";
const SOURCE_DIGEST = "fd0d69c8e6026ddaf2909fc379c435efd19408d09697f29fa6972c0765348220";
const AS_OF = "2026-09-23";
const SOURCE_SCOPE = "pino-crm-pap21-2026-09-23";
const EXPECTED_SOURCE = {
  "Parent ": { rows: 205, sha256: "d6acb4f289be5ffed3862ee708cf3f4ff031db015163965a2517dd16efea8e6f" },
  "Student ": { rows: 119, sha256: "5f5bedf979f01f226ff4ed1c10037d2ad1572558a544ea1e7fe5daea814d7924" },
  "Path Programs ": { rows: 12, sha256: "c0336a1124cd2913a1556558e5b6b543b6f3c7a59010403b05f8b2903cf4beaa" },
  "Subscription ": { rows: 90, sha256: "3a6d7a1ffd84525f3cf1b6015a3f0c18ed8267a2a0f0d2f8b8e3d26a055aab58" },
  "Bills ": { rows: 90, sha256: "ed7c8d686da398f9d7be598db626e2b03ac127e4f1e1981c45c62ac5b6a6a4c6" },
} as const;

type Row = Record<string, string>;
type Args = { sourceDir: string; bundleDir: string; output: string };

function parseCsv(csv: string): Row[] {
  const text = csv.replace(/^\uFEFF/, "");
  if (!text.trim()) return [];
  const matrix: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n") { row.push(field.replace(/\r$/, "")); matrix.push(row); row = []; field = ""; }
    else field += char;
  }
  if (quoted) throw new Error("PAP21_IMPORT_CSV_UNTERMINATED_QUOTE");
  if (field || row.length) { row.push(field.replace(/\r$/, "")); matrix.push(row); }
  const headers = matrix[0]?.map((value) => value.trim());
  if (!headers?.length) return [];
  return matrix.slice(1).filter((values) => values.some((value) => value.trim())).map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""])));
}

function args(): Args {
  const values = new Map<string, string>();
  for (let index = 2; index < process.argv.length; index += 2) values.set(process.argv[index]!, process.argv[index + 1]!);
  const sourceDir = values.get("--source-dir"), bundleDir = values.get("--bundle-dir"), output = values.get("--output");
  if (!sourceDir || !bundleDir || !output) throw new Error("Usage: --source-dir <attested csv dir> --bundle-dir <reviewed bundle dir> --output <json>");
  return { sourceDir: resolve(sourceDir), bundleDir: resolve(bundleDir), output: resolve(output) };
}

async function sourceFile(root: string, prefix: keyof typeof EXPECTED_SOURCE): Promise<{ name: string; text: string; rows: Row[] }> {
  const names = (await readdir(root)).filter((name) => name.startsWith(prefix) && name.toLowerCase().endsWith(".csv"));
  if (names.length !== 1) throw new Error(`PAP21_SOURCE_FILE_CARDINALITY:${prefix}:${names.length}`);
  const name = names[0]!, text = await readFile(join(root, name), "utf8"), rows = parseCsv(text), expected = EXPECTED_SOURCE[prefix];
  const sha256 = createHash("sha256").update(text).digest("hex");
  if (rows.length !== expected.rows || sha256 !== expected.sha256) throw new Error(`PAP21_SOURCE_ATTESTATION_FAILED:${prefix}:${rows.length}:${sha256}`);
  return { name, text, rows };
}

function stable(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  const row = value as Record<string, unknown>;
  return `{${Object.keys(row).sort().map((key) => `${JSON.stringify(key)}:${stable(row[key])}`).join(",")}}`;
}
function digest(value: unknown): string { return createHash("sha256").update(stable(value)).digest("hex"); }
function n(value: string | undefined): number { const parsed = Number(value); if (!value || !Number.isInteger(parsed)) throw new Error(`PAP21_INTEGER_REQUIRED:${value ?? ""}`); return parsed; }
function split(value: string | undefined): string[] { return value ? value.split("|").map((item) => item.trim()).filter(Boolean) : []; }
function sourceId(row: Row, ...keys: string[]): string {
  for (const key of keys) {
    const value = row[key]?.trim();
    if (value) return value;
  }
  throw new Error(`PAP21_LEGACY_ID_REQUIRED:${keys.join("|")}`);
}

async function main() {
  const input = args();
  const [parentsSource, studentsSource, pathsSource, subscriptionsSource, billsSource] = await Promise.all([
    sourceFile(input.sourceDir, "Parent "), sourceFile(input.sourceDir, "Student "), sourceFile(input.sourceDir, "Path Programs "), sourceFile(input.sourceDir, "Subscription "), sourceFile(input.sourceDir, "Bills "),
  ]);
  const reviewedNames = ["canonical_students.csv","canonical_parents.csv","canonical_guardian_relationships.csv","canonical_paths.csv","canonical_subscriptions.csv","canonical_service_unit_movements.csv","blocker_report.csv"];
  const reviewed = Object.fromEntries(await Promise.all(reviewedNames.map(async (name) => [name, parseCsv(await readFile(join(input.bundleDir, name), "utf8"))]))) as Record<string, Row[]>;
  const manifest = JSON.parse(await readFile(join(input.bundleDir, "manifest.json"), "utf8")) as Record<string, unknown>;
  if (manifest.asOfLocalDate !== AS_OF || (manifest.findings as { blockers?: number } | undefined)?.blockers !== 0) throw new Error("PAP21_REVIEWED_BUNDLE_NOT_READY");

  const canonicalSubscriptions = reviewed["canonical_subscriptions.csv"]!;
  const acceptedSubscriptions = canonicalSubscriptions.filter((row) => row.cadence_basis !== "SCHEDULE_FALLBACK_FOR_LEGACY_PLAN");
  const blockedCadence = canonicalSubscriptions.filter((row) => row.cadence_basis === "SCHEDULE_FALLBACK_FOR_LEGACY_PLAN");
  const movements = new Map(reviewed["canonical_service_unit_movements.csv"]!.map((row) => [row.subscription_source_key, row]));
  const canonicalPathSourceIds = new Set(reviewed["canonical_paths.csv"]!.flatMap((row) => split(row.source_path_program_page_ids)));
  const deferredPathRows = pathsSource.rows.filter((row) => !canonicalPathSourceIds.has(sourceId(row, "Legacy page id")));
  const planFile = (await readdir(input.sourceDir)).find((name) => name.startsWith("Product Plan PAP21 reconstructed") && name.toLowerCase().endsWith(".csv"));
  if (!planFile) throw new Error("PAP21_RECONSTRUCTED_PLAN_FACTS_MISSING");
  const planRows = parseCsv(await readFile(join(input.sourceDir, planFile), "utf8"));

  const blocked = [
    ...blockedCadence.map((row) => ({ sourceKind: "subscription", legacyId: row.source_key, code: "AMBIGUOUS_CADENCE", detail: "Schedule fallback is not accepted as cadence evidence under PAP-21." })),
    ...billsSource.rows.map((row) => ({ sourceKind: "bill", legacyId: sourceId(row, "Legacy page id"), code: "PAYMENT_HISTORY_DEFERRED", detail: "Bill/payment history is not coerced into the current billing ledger without a complete deterministic payment contract." })),
    ...acceptedSubscriptions.map((row) => ({ sourceKind: "running_class_placement", legacyId: row.source_key, code: "RUNNING_CLASS_PLACEMENT_DEFERRED", detail: "No running-class placement is inferred from legacy schedule text." })),
    ...deferredPathRows.map((row) => ({ sourceKind: "path_variant", legacyId: sourceId(row, "Legacy page id"), code: "PATH_VARIANT_DEFERRED", detail: "Legacy variant is not one of the four reviewed canonical Path mappings." })),
    ...planRows.map((row) => ({ sourceKind: "product_plan_relation", legacyId: sourceId(row, "Legacy page id"), code: "COMMERCIAL_SNAPSHOT_DEFERRED", detail: "Legacy Product Plan relation is retained as evidence but is not coerced into the current commercial ProductPlan matrix." })),
  ].sort((a,b) => `${a.sourceKind}:${a.legacyId}`.localeCompare(`${b.sourceKind}:${b.legacyId}`));

  const payload = {
    schemaVersion: "pap21-legacy-import/v1",
    issueKey: "PAP-21",
    batchId: BATCH_ID,
    contractVersion: 1,
    sourceScope: SOURCE_SCOPE,
    sourceDigest: SOURCE_DIGEST,
    asOfLocalDate: AS_OF,
    parents: reviewed["canonical_parents.csv"]!.map((row) => ({ legacyId: row.source_page_id, displayName: row.display_name, status: row.status, normalizedPhone: row.normalized_phone || null })),
    students: reviewed["canonical_students.csv"]!.map((row) => ({ legacyId: row.source_page_id, displayName: row.display_name, birthYear: row.birth_year ? n(row.birth_year) : null, birthPrecision: row.birth_precision, status: row.status })),
    guardians: reviewed["canonical_guardian_relationships.csv"]!.map((row) => ({ legacyKey: row.source_key, studentLegacyId: row.student_source_page_id, parentLegacyId: row.parent_source_page_id, relationshipType: row.relationship_role, isPrimary: n(row.is_primary) })),
    paths: reviewed["canonical_paths.csv"]!.map((row) => ({ code: row.code, sourceLegacyIds: split(row.source_path_program_page_ids) })),
    subscriptions: acceptedSubscriptions.map((row) => {
      const movement = movements.get(row.source_key); if (!movement) throw new Error(`PAP21_MOVEMENT_MISSING:${row.source_key}`);
      return { legacyKey: row.source_key, sourcePageId: row.source_page_id, displayName: row.display_name, studentLegacyId: row.student_source_page_id, pathCode: row.path_code, weeklySessionCommitment: n(row.weekly_session_commitment), serviceStartsOn: row.service_starts_on, sourceStartDate: row.source_start_date, sourceEndDate: row.source_end_date, openingServiceUnits: n(row.opening_service_units), cadenceBasis: row.cadence_basis, movementProvenance: movement.provenance };
    }),
    blocked,
    sourceEvidence: Object.entries(EXPECTED_SOURCE).map(([prefix, expected]) => ({ prefix, ...expected })),
    reconstructionEvidence: { reviewedSourceChecksum: manifest.sourceChecksum, reviewedManifestSchema: manifest.schemaVersion, sourceFiles: [parentsSource.name, studentsSource.name, pathsSource.name, subscriptionsSource.name, billsSource.name, basename(planFile)] },
  };
  const envelope = { bundleDigest: digest(payload), payload };
  const acceptedOpeningUnits = payload.subscriptions.reduce((sum, row) => sum + row.openingServiceUnits, 0);
  if (payload.parents.length !== 92 || payload.students.length !== 118 || payload.guardians.length !== 117 || payload.paths.length !== 4 || payload.subscriptions.length !== 20 || acceptedOpeningUnits !== 111) throw new Error("PAP21_ACCEPTED_CONTRACT_COUNT_DRIFT");
  await mkdir(resolve(input.output, ".."), { recursive: true });
  await writeFile(input.output, `${JSON.stringify(envelope, null, 2)}\n`, "utf8");
  process.stdout.write(`${JSON.stringify({ bundleDigest: envelope.bundleDigest, sourceDigest: SOURCE_DIGEST, accepted: { parents: 92, students: 118, guardians: 117, paths: 4, subscriptions: 20, openingServiceUnits: 111 }, blockedCount: blocked.length, blockedByCode: Object.fromEntries([...new Set(blocked.map((row) => row.code))].sort().map((code) => [code, blocked.filter((row) => row.code === code).length])) }, null, 2)}\n`);
}

await main();
