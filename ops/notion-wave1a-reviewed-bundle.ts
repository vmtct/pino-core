import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parsePhoneNumberFromString } from "libphonenumber-js";

type CsvRow = Record<string, string>;
type PathCode = "little-piner-art" | "little-piner-piano" | "artchitect" | "pianohouse";

export interface SplitDecision {
  suffix: string;
  displayName: string;
  pathCode: PathCode | null;
  scheduleLabels: string[];
  weeklySessionCommitment: number;
  basis: string;
}

export interface ReviewConfig {
  asOfLocalDate: string;
  cadenceOverrides: Record<string, { weeklySessionCommitment: number; basis: string }>;
  subscriptionSplits: Record<string, SplitDecision[]>;
  deferredSubscriptionPageIds: Record<string, string>;
  deferredStudentPageIds: Record<string, string>;
  deferredParentPageIds: Record<string, string>;
  reviewFindings: BlockerRow[];
}

interface SourceFiles {
  students: string;
  parents: string;
  subscriptions: string;
  bills: string;
  productPlans: string;
  pathPrograms: string;
}

export interface BlockerRow {
  severity: "BLOCKER" | "WARNING" | "INFO";
  entityKind: string;
  sourceKey: string;
  sourceName: string;
  code: string;
  detail: string;
  resolution: string;
}

export interface ReviewedBundleResult {
  manifest: Record<string, unknown>;
  students: Record<string, string | number | null>[];
  parents: Record<string, string | number | null>[];
  guardianRelationships: Record<string, string | number | null>[];
  paths: Record<string, string | number | null>[];
  subscriptions: Record<string, string | number | null>[];
  serviceUnitMovements: Record<string, string | number | null>[];
  blockers: BlockerRow[];
}

const WEEKDAY: Record<string, number> = {
  Monday: 1, "Thứ 2": 1,
  Tuesday: 2, "Thứ 3": 2,
  Wednesday: 3, "Thứ 4": 3,
  Thursday: 4, "Thứ 5": 4,
  Friday: 5, "Thứ 6": 5,
  Saturday: 6, "Thứ 7": 6,
  Sunday: 7, "Chủ Nhật": 7,
};

const PATH_DISPLAY: Record<PathCode, string> = {
  "little-piner-art": "Little Piner Art",
  "little-piner-piano": "Little Piner Piano",
  artchitect: "Artchitect",
  pianohouse: "PianoHouse",
};

export async function buildReviewedBundle(inputDir: string, config: ReviewConfig): Promise<ReviewedBundleResult> {
  validIsoDate(config.asOfLocalDate, "AS_OF_DATE");
  const files = await discoverSourceFiles(inputDir);
  const [studentsCsv, parentsCsv, subscriptionsCsv, billsCsv, productPlansCsv, pathsCsv] = await Promise.all([
    readFile(files.students, "utf8"), readFile(files.parents, "utf8"), readFile(files.subscriptions, "utf8"),
    readFile(files.bills, "utf8"), readFile(files.productPlans, "utf8"), readFile(files.pathPrograms, "utf8"),
  ]);
  const sourceChecksum = createHash("sha256")
    .update([studentsCsv, parentsCsv, subscriptionsCsv, billsCsv, productPlansCsv, pathsCsv].join("\n--DATASET--\n"))
    .digest("hex");
  const studentRows = parseCsv(studentsCsv);
  const parentRows = parseCsv(parentsCsv);
  const subscriptionRows = parseCsv(subscriptionsCsv);
  const billRows = parseCsv(billsCsv);
  const planRows = parseCsv(productPlansCsv);
  const pathRows = parseCsv(pathsCsv);
  const blockers: BlockerRow[] = [...config.reviewFindings];

  const students: Record<string, string | number | null>[] = [];
  const readyStudentIds = new Set<string>();
  const studentNameById = new Map<string, string>();
  for (const row of studentRows) {
    const id = pageId(row, "Legacy Page ID", "Legacy page id");
    const name = required(row, "Student Name");
    studentNameById.set(id, name);
    const deferred = config.deferredStudentPageIds[id];
    if (deferred) {
      blockers.push(finding("INFO", "student_profile", id, name, "NON_PRODUCTION_FIXTURE_DEFERRED", deferred, "Exclude from migration bundle."));
      continue;
    }
    const rawDob = optional(row, "Date of Birth");
    const year = birthYear(rawDob);
    students.push({
      source_page_id: id, display_name: name, birth_year: year, birth_month: null, birth_day: null,
      birth_precision: year ? "YEAR_ONLY" : "UNKNOWN", status: "ACTIVE", source_registration_id: null,
    });
    if (!year) blockers.push(finding("WARNING", "student_profile", id, name, "STUDENT_BIRTH_YEAR_RECONCILIATION_REQUIRED", "Student is canonical with unknown DOB; no year was fabricated.", "Reconcile a verified birth year in the future manual workflow."));
    readyStudentIds.add(id);
  }

  const referencedParentIds = new Set(studentRows.flatMap((row) => relationIds(optional(row, "Parents ", "Parents"))));
  const parentCandidates = parentRows.filter((row) => {
    const id = pageId(row, "Legacy page id", "Legacy Page ID");
    return referencedParentIds.has(id) || relationIds(optional(row, "Students")).length > 0
      || relationIds(optional(row, "Bills")).length > 0 || relationIds(optional(row, "Contract History")).length > 0
      || optional(row, "Identity Status") === "Member";
  });
  const reviewedParentCandidates = parentCandidates.filter((row) => {
    const id = pageId(row, "Legacy page id", "Legacy Page ID");
    const deferred = config.deferredParentPageIds[id];
    if (!deferred) return true;
    blockers.push(finding("INFO", "parent_user", id, optional(row, "Name"), "NON_PRODUCTION_FIXTURE_DEFERRED", deferred, "Exclude from migration bundle."));
    return false;
  });
  const phoneByParent = new Map<string, string | null>();
  const phoneOwners = new Map<string, string[]>();
  for (const row of reviewedParentCandidates) {
    const id = pageId(row, "Legacy page id", "Legacy Page ID");
    const name = required(row, "Name");
    const rawPhone = phoneOrNull(optional(row, "Phone Normalized")) ?? phoneOrNull(optional(row, "Mobile"));
    let phone: string | null = null;
    if (rawPhone) {
      const parsed = parsePhoneNumberFromString(rawPhone, "VN");
      if (parsed?.isValid()) phone = parsed.number;
      else blockers.push(finding("BLOCKER", "parent_user", id, name, "PARENT_PHONE_INVALID", `Phone cannot be normalized: ${rawPhone}`, "Review the phone before importing its contact identifier."));
    } else {
      blockers.push(finding("WARNING", "parent_user", id, name, "PARENT_PHONE_MISSING", "Parent remains canonical but has no usable phone.", "Import Parent without a contact identifier."));
    }
    phoneByParent.set(id, phone);
    if (phone) phoneOwners.set(phone, [...(phoneOwners.get(phone) ?? []), id]);
  }
  const duplicateParentIds = new Set([...phoneOwners.values()].filter((ids) => ids.length > 1).flat());
  const parents: Record<string, string | number | null>[] = [];
  for (const row of reviewedParentCandidates) {
    const id = pageId(row, "Legacy page id", "Legacy Page ID");
    const name = required(row, "Name");
    const phone = phoneByParent.get(id) ?? null;
    if (duplicateParentIds.has(id)) {
      blockers.push(finding("BLOCKER", "parent_user", id, name, "PARENT_PHONE_DUPLICATE", `Phone ${phone} belongs to multiple source Parents.`, "Resolve the survivor before import."));
      continue;
    }
    parents.push({ source_page_id: id, display_name: name, status: optional(row, "Identity Status") === "Inactive" ? "INACTIVE" : "ACTIVE", normalized_phone: phone });
  }
  const readyParentIds = new Set(parents.map((row) => String(row.source_page_id)));

  const guardianRelationships: Record<string, string | number | null>[] = [];
  for (const row of studentRows) {
    const studentId = pageId(row, "Legacy Page ID", "Legacy page id");
    if (!readyStudentIds.has(studentId)) continue;
    for (const parentId of relationIds(optional(row, "Parents ", "Parents"))) {
      if (!readyParentIds.has(parentId)) {
        blockers.push(finding("BLOCKER", "guardian_relationship", `${studentId}#${parentId}`, studentNameById.get(studentId) ?? studentId, "GUARDIAN_PARENT_NOT_READY", "Related Parent is not ready for canonical import.", "Resolve the Parent identity conflict first."));
        continue;
      }
      guardianRelationships.push({ source_key: `${studentId}#${parentId}`, student_source_page_id: studentId, parent_source_page_id: parentId, relationship_role: "GUARDIAN", is_primary: 0 });
    }
  }

  const pathCodeBySourceId = new Map<string, PathCode>();
  const pathSourceIds = new Map<PathCode, string[]>();
  for (const row of pathRows) {
    const id = pageId(row, "Legacy page id", "Legacy Page ID");
    const code = canonicalPath(optional(row, "Path"), optional(row, "Name"));
    if (!code) {
      blockers.push(finding("INFO", "catalog_source_variant", id, optional(row, "Name"), "PATH_VARIANT_DEFERRED", "Source row is outside the four canonical Path families.", "Retain as legacy provenance only."));
      continue;
    }
    pathCodeBySourceId.set(id, code);
    pathSourceIds.set(code, [...(pathSourceIds.get(code) ?? []), id]);
  }
  const paths = (Object.keys(PATH_DISPLAY) as PathCode[]).map((code) => ({
    code, display_name: PATH_DISPLAY[code], status: "ACTIVE", source_path_program_page_ids: (pathSourceIds.get(code) ?? []).join("|"),
  }));

  const billsById = new Map(billRows.map((row) => [pageId(row, "Legacy page id", "Legacy Page ID"), row]));
  const plansById = new Map(planRows.map((row) => [pageId(row, "Legacy page id", "Legacy Page ID"), row]));
  const subscriptions: Record<string, string | number | null>[] = [];
  const serviceUnitMovements: Record<string, string | number | null>[] = [];
  const currentSourceRows = subscriptionRows.filter((row) => isCurrentSubscription(row, config.asOfLocalDate));
  for (const row of currentSourceRows) {
    const sourceId = pageId(row, "Legacy page id", "Legacy Page ID");
    const name = required(row, "Name");
    const deferred = config.deferredSubscriptionPageIds[sourceId];
    if (deferred) {
      blockers.push(finding("INFO", "subscription", sourceId, name, "NON_PRODUCTION_FIXTURE_DEFERRED", deferred, "Exclude from migration bundle."));
      continue;
    }
    const splits = config.subscriptionSplits[sourceId];
    const decisions = splits?.length ? splits : [defaultSubscriptionDecision(row, sourceId, billsById, plansById, pathCodeBySourceId, config)];
    for (const decision of decisions) {
      const sourceKey = splits?.length ? `${sourceId}#${decision.suffix}` : sourceId;
      const sourceName = splits?.length ? decision.displayName : name;
      const studentIds = relationIds(optional(row, "Student"));
      if (studentIds.length !== 1) {
        blockers.push(finding("BLOCKER", "subscription", sourceKey, sourceName, "SUBSCRIPTION_STUDENT_REQUIRED", "Subscription must resolve to exactly one Student.", "Repair the source relation."));
        continue;
      }
      const studentId = studentIds[0]!;
      if (!readyStudentIds.has(studentId)) {
        blockers.push(finding("BLOCKER", "subscription", sourceKey, sourceName, "SUBSCRIPTION_STUDENT_NOT_READY", "Student is deferred or otherwise unavailable for import.", "Resolve the Student import blocker first."));
        continue;
      }
      if (!decision.pathCode) {
        blockers.push(finding("BLOCKER", "subscription", sourceKey, sourceName, "SUBSCRIPTION_PATH_REQUIRED", "Subscription does not resolve to one of the four canonical Paths.", "Review the Learning Path relation."));
        continue;
      }
      const scheduleIso = decision.scheduleLabels.map((label) => WEEKDAY[label] ?? 0);
      if (scheduleIso.includes(0) || new Set(scheduleIso).size !== decision.weeklySessionCommitment) {
        blockers.push(finding("BLOCKER", "subscription", sourceKey, sourceName, "SUBSCRIPTION_CADENCE_SCHEDULE_MISMATCH", `Cadence ${decision.weeklySessionCommitment}/week does not match schedule ${decision.scheduleLabels.join(", ")}.`, "Review cadence and weekday allocation."));
        continue;
      }
      const endDate = parseDate(required(row, "End Date"));
      const lastSessionDate = lastScheduledDate(endDate, scheduleIso);
      const remainingUnits = countScheduledDates(config.asOfLocalDate, lastSessionDate, scheduleIso);
      const startDate = parseDate(required(row, "Start Date"));
      subscriptions.push({
        source_key: sourceKey, source_page_id: sourceId, display_name: sourceName, student_source_page_id: studentId,
        path_code: decision.pathCode, weekly_session_commitment: decision.weeklySessionCommitment,
        schedule_weekdays_iso: [...new Set(scheduleIso)].sort().join("|"), schedule_labels: decision.scheduleLabels.join("|"),
        service_starts_on: config.asOfLocalDate, source_start_date: startDate, source_end_date: endDate,
        last_session_date: lastSessionDate, opening_service_units: remainingUnits, status: "ACTIVE", cadence_basis: decision.basis,
      });
      serviceUnitMovements.push({
        source_key: `${sourceKey}#opening-balance`, subscription_source_key: sourceKey, movement_type: "PURCHASED",
        quantity: remainingUnits, effective_on: config.asOfLocalDate, reason_code: "NOTION_WAVE1A_CUTOVER",
        provenance: `End Date ${endDate}; last scheduled session ${lastSessionDate}; cadence ${decision.weeklySessionCommitment}/week; Notion Remaining ignored`,
      });
    }
  }

  const blockerCount = blockers.filter((row) => row.severity === "BLOCKER").length;
  const manifest = {
    schemaVersion: "notion-wave1a-reviewed-canonical/v1",
    generatedAt: new Date().toISOString(), asOfLocalDate: config.asOfLocalDate, sourceChecksum,
    productionMutation: false,
    sourceCounts: { students: studentRows.length, parents: parentRows.length, subscriptions: subscriptionRows.length, currentSubscriptionRows: currentSourceRows.length, bills: billRows.length, productPlans: planRows.length, pathPrograms: pathRows.length },
    canonicalCounts: { students: students.length, parents: parents.length, guardianRelationships: guardianRelationships.length, paths: paths.length, subscriptions: subscriptions.length, serviceUnitMovements: serviceUnitMovements.length },
    findings: { blockers: blockerCount, warnings: blockers.filter((row) => row.severity === "WARNING").length, info: blockers.filter((row) => row.severity === "INFO").length },
    policies: ["DOB_YEAR_ONLY_OR_UNKNOWN", "MISSING_BIRTH_YEAR_NON_BLOCKING_RECONCILIATION", "PARENT_ZERO_PHONE_MISSING", "FOUR_CANONICAL_PATHS", "LEGACY_12_WEEK_2_PER_WEEK", "XUAN_THAO_3_PER_WEEK", "BAO_TRAN_SPLIT_2_PLUS_1", "END_DATE_SCHEDULE_DERIVED_REMAINING"],
    sourceFiles: {
      students: fileName(files.students), parents: fileName(files.parents), subscriptions: fileName(files.subscriptions),
      bills: fileName(files.bills), productPlans: fileName(files.productPlans), pathPrograms: fileName(files.pathPrograms),
    },
  };
  return { manifest, students, parents, guardianRelationships, paths, subscriptions, serviceUnitMovements, blockers: blockers.sort(compareFindings) };
}

function defaultSubscriptionDecision(
  row: CsvRow,
  sourceId: string,
  billsById: ReadonlyMap<string, CsvRow>,
  plansById: ReadonlyMap<string, CsvRow>,
  pathCodeBySourceId: ReadonlyMap<string, PathCode>,
  config: ReviewConfig,
): SplitDecision {
  const scheduleLabels = labels(optional(row, "Schedule"));
  const override = config.cadenceOverrides[sourceId];
  const planFacts = relationIds(optional(row, "Bills")).flatMap((billId) => {
    const bill = billsById.get(billId);
    return bill ? relationIds(optional(bill, "Product Plan")).map((planId) => plansById.get(planId)).filter((plan): plan is CsvRow => Boolean(plan)) : [];
  });
  const explicitCadences = [...new Set(planFacts.map((plan) => numberOrNull(optional(plan, "Session/Week"))).filter((value): value is number => value !== null))];
  const legacyTwelveWeek = numberOrNull(optional(row, "Number of Weeks")) === 12
    || planFacts.some((plan) => numberOrNull(optional(plan, "Length (Week)")) === 12 || normalize(optional(plan, "Name")).includes("12 tuan"));
  let weeklySessionCommitment: number;
  let basis: string;
  if (override) {
    weeklySessionCommitment = override.weeklySessionCommitment;
    basis = override.basis;
  } else if (explicitCadences.length === 1) {
    weeklySessionCommitment = explicitCadences[0]!;
    basis = "PRODUCT_PLAN_EVIDENCE";
  } else if (legacyTwelveWeek) {
    weeklySessionCommitment = 2;
    basis = "FOUNDER_LEGACY_12_WEEK_POLICY";
  } else {
    weeklySessionCommitment = scheduleLabels.length;
    basis = "SCHEDULE_FALLBACK_FOR_LEGACY_PLAN";
  }
  const pathIds = relationIds(optional(row, "Learning Path"));
  const pathCodes = [...new Set(pathIds.map((id) => pathCodeBySourceId.get(id)).filter((code): code is PathCode => Boolean(code)))];
  return { suffix: "default", displayName: required(row, "Name"), pathCode: pathCodes.length === 1 ? pathCodes[0]! : null, scheduleLabels, weeklySessionCommitment, basis };
}

function finding(severity: BlockerRow["severity"], entityKind: string, sourceKey: string, sourceName: string, code: string, detail: string, resolution: string): BlockerRow {
  return { severity, entityKind, sourceKey, sourceName, code, detail, resolution };
}

function compareFindings(left: BlockerRow, right: BlockerRow): number {
  const rank = { BLOCKER: 0, WARNING: 1, INFO: 2 };
  return rank[left.severity] - rank[right.severity] || left.entityKind.localeCompare(right.entityKind) || left.sourceKey.localeCompare(right.sourceKey);
}

function canonicalPath(family: string, name: string): PathCode | null {
  const normalizedFamily = normalize(family);
  const normalizedName = normalize(name);
  if (normalizedFamily === "architect") return "artchitect";
  if (normalizedFamily === "pianohouse") return "pianohouse";
  if (normalizedFamily === "little piner" && normalizedName === "mam non - hoi hoa") return "little-piner-art";
  if (normalizedFamily === "little piner" && normalizedName === "mam non - piano") return "little-piner-piano";
  return null;
}

function isCurrentSubscription(row: CsvRow, asOf: string): boolean {
  const action = optional(row, "Action");
  if (action === "Attrition" || action === "Success") return false;
  const endDate = optional(row, "End Date");
  return Boolean(endDate) && parseDate(endDate) >= asOf;
}

function birthYear(value: string): number | null {
  const match = value.match(/(?:^|\D)((?:19|20)\d{2})(?:\D|$)/);
  return match ? Number(match[1]) : null;
}

function phoneOrNull(value: string): string | null {
  const trimmed = value.trim();
  return !trimmed || /^0(?:\.0+)?$/.test(trimmed) ? null : trimmed;
}

function labels(value: string): string[] {
  return [...new Set(value.split(",").map((part) => part.trim()).filter(Boolean))];
}

function lastScheduledDate(endDate: string, weekdays: readonly number[]): string {
  const date = new Date(`${endDate}T00:00:00.000Z`);
  for (let offset = 0; offset < 7; offset += 1) {
    const iso = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
    if (weekdays.includes(iso)) return date.toISOString().slice(0, 10);
    date.setUTCDate(date.getUTCDate() - 1);
  }
  throw new Error("NOTION_WAVE1A_LAST_SESSION_NOT_FOUND");
}

export function countScheduledDates(asOfDate: string, lastSessionDate: string, weekdays: readonly number[]): number {
  const start = new Date(`${validIsoDate(asOfDate, "AS_OF_DATE")}T00:00:00.000Z`);
  const end = new Date(`${validIsoDate(lastSessionDate, "LAST_SESSION_DATE")}T00:00:00.000Z`);
  if (end < start) return 0;
  let count = 0;
  for (const date = new Date(start); date <= end; date.setUTCDate(date.getUTCDate() + 1)) {
    const iso = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
    if (weekdays.includes(iso)) count += 1;
  }
  return count;
}

function parseDate(value: string): string {
  const trimmed = value.trim();
  let match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  let year: number, month: number, day: number;
  if (match) {
    year = Number(match[1]); month = Number(match[2]); day = Number(match[3]);
  } else {
    match = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!match) throw new Error(`NOTION_WAVE1A_DATE_INVALID:${value}`);
    day = Number(match[1]); month = Number(match[2]); year = Number(match[3]);
  }
  const result = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return validIsoDate(result, "SOURCE_DATE");
}

function validIsoDate(value: string, label: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !new Date(`${value}T00:00:00.000Z`).toISOString().startsWith(value)) throw new Error(`NOTION_WAVE1A_${label}_INVALID`);
  return value;
}

function numberOrNull(value: string): number | null {
  const normalized = value.trim().replace(/,/g, "");
  if (!normalized) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

function normalize(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").trim().toLowerCase().replace(/\s+/g, " ");
}

function pageId(row: CsvRow, ...headers: string[]): string {
  const value = optional(row, ...headers).trim().toLowerCase().replace(/-/g, "");
  const match = value.match(/[0-9a-f]{32}/);
  if (!match) throw new Error("NOTION_WAVE1A_PAGE_ID_REQUIRED");
  return match[0];
}

function relationIds(value: string): string[] {
  return [...new Set((value.match(/[0-9a-f]{32}/gi) ?? []).map((id) => id.toLowerCase()))];
}

function optional(row: CsvRow, ...headers: string[]): string {
  for (const header of headers) if (header in row) return row[header] ?? "";
  return "";
}

function required(row: CsvRow, ...headers: string[]): string {
  const value = optional(row, ...headers).trim();
  if (!value) throw new Error(`NOTION_WAVE1A_FIELD_REQUIRED:${headers[0]}`);
  return value;
}

export function parseCsv(csv: string): CsvRow[] {
  const matrix: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  const text = csv.replace(/^\uFEFF/, "");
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
  if (quoted) throw new Error("NOTION_WAVE1A_CSV_UNTERMINATED_QUOTE");
  if (field || row.length) { row.push(field.replace(/\r$/, "")); matrix.push(row); }
  const headers = matrix[0]?.map((value) => value.trim());
  if (!headers?.length) throw new Error("NOTION_WAVE1A_CSV_EMPTY");
  return matrix.slice(1).filter((values) => values.some((value) => value.trim())).map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""])));
}

async function discoverSourceFiles(root: string): Promise<SourceFiles> {
  const files = await recursiveFiles(resolve(root));
  const pick = async (prefix: string): Promise<string> => {
    const matches = files.filter((path) => fileName(path).toLowerCase().startsWith(prefix.toLowerCase()) && path.toLowerCase().endsWith(".csv"));
    if (!matches.length) throw new Error(`NOTION_WAVE1A_SOURCE_FILE_MISSING:${prefix}:${files.map(fileName).join("|")}`);
    const preferred = matches.filter((path) => /_all\.csv$/i.test(path));
    const candidates = preferred.length ? preferred : matches;
    const hashes = await Promise.all(candidates.map(async (path) => createHash("sha256").update(await readFile(path)).digest("hex")));
    if (new Set(hashes).size > 1) throw new Error(`NOTION_WAVE1A_SOURCE_FILE_CONFLICT:${prefix}`);
    return candidates.sort()[0]!;
  };
  return {
    students: await pick("Student "), parents: await pick("Parent "), subscriptions: await pick("Subscription "),
    bills: await pick("Bills "), productPlans: await pick("Product Plan "), pathPrograms: await pick("Path Programs "),
  };
}

async function recursiveFiles(root: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) found.push(...await recursiveFiles(path));
    else found.push(path);
  }
  return found;
}

export function toCsv<T extends object>(rows: readonly T[]): string {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]!);
  const quote = (value: unknown) => {
    if (value !== null && value !== undefined && typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") throw new Error("NOTION_WAVE1A_CSV_VALUE_INVALID");
    const text = value === null || value === undefined ? "" : `${value}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return `${[headers.join(","), ...rows.map((row) => headers.map((header) => quote((row as Record<string, unknown>)[header])).join(","))].join("\n")}\n`;
}

function fileName(path: string): string {
  const value = path.split(/[\\/]/).at(-1) ?? path;
  try { return decodeURIComponent(value); } catch { return value; }
}

async function main() {
  const args = new Map<string, string>();
  for (let index = 2; index < process.argv.length; index += 2) args.set(process.argv[index]!, process.argv[index + 1]!);
  const inputDir = args.get("--input-dir");
  const outputDir = args.get("--output-dir");
  const configPath = args.get("--config");
  if (!inputDir || !outputDir || !configPath) throw new Error("Usage: --input-dir <dir> --output-dir <dir> --config <json>");
  const config = JSON.parse(await readFile(configPath, "utf8")) as ReviewConfig;
  const result = await buildReviewedBundle(inputDir, config);
  await mkdir(outputDir, { recursive: true });
  await Promise.all([
    writeFile(join(outputDir, "manifest.json"), `${JSON.stringify(result.manifest, null, 2)}\n`),
    writeFile(join(outputDir, "canonical_students.csv"), toCsv(result.students)),
    writeFile(join(outputDir, "canonical_parents.csv"), toCsv(result.parents)),
    writeFile(join(outputDir, "canonical_guardian_relationships.csv"), toCsv(result.guardianRelationships)),
    writeFile(join(outputDir, "canonical_paths.csv"), toCsv(result.paths)),
    writeFile(join(outputDir, "canonical_subscriptions.csv"), toCsv(result.subscriptions)),
    writeFile(join(outputDir, "canonical_service_unit_movements.csv"), toCsv(result.serviceUnitMovements)),
    writeFile(join(outputDir, "blocker_report.csv"), toCsv(result.blockers)),
  ]);
  process.stdout.write(`${JSON.stringify(result.manifest, null, 2)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/(?:[A-Za-z]:)/, (value) => value.slice(1)))) {
  await main();
}
