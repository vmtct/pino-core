import { normalizeParentContact } from "../modules/identity/domain/parent-user";
import type { CanonicalPathCode, NotionWave1ACsvBuildResult } from "./notion-wave1a-csv";
import type {
  NotionBillSourceRecord,
  NotionParentSourceRecord,
  NotionPathProgramSourceRecord,
  NotionProductPlanSourceRecord,
  NotionSubscriptionSourceRecord,
} from "./notion-wave1a-planner";

export type ReconciledStatus = "READY" | "BLOCKED" | "DEFER" | "EVIDENCE_ONLY" | "TARGET_PENDING";

export interface ReconciledIssue {
  entityKind: string;
  sourceLegacyId: string;
  entityName: string;
  code: string;
  severity: "BLOCKER" | "WARNING" | "TARGET";
  detail: string;
}

export interface NotionWave1AReconcileOptions {
  sourceScope: string;
  asOfLocalDate: string;
  canonicalPathIds?: Partial<Record<CanonicalPathCode, string>>;
  cutoverUnits?: Readonly<Record<string, number | null>>;
}

export interface NotionWave1AReconciledBundle {
  tables: {
    pathCrosswalk: readonly Record<string, string>[];
    productPlanCrosswalk: readonly Record<string, string>[];
    parentUsers: readonly Record<string, string>[];
    parentContactIdentifiers: readonly Record<string, string>[];
    studentProfiles: readonly Record<string, string>[];
    guardianRelationships: readonly Record<string, string>[];
    subscriptions: readonly Record<string, string>[];
    serviceUnitMovements: readonly Record<string, string>[];
    billsEvidence: readonly Record<string, string>[];
    legacyIdMappingsPlan: readonly Record<string, string>[];
    migrationBlockers: readonly Record<string, string>[];
    reconciliationSummary: readonly Record<string, string>[];
  };
  issues: readonly ReconciledIssue[];
}

const ROOT_TO_CODE = {
  "Little Piner Art": "little-piner-art",
  "Little Piner Piano": "little-piner-piano",
  Architect: "artchitect",
  PianoHouse: "pianohouse",
} as const;

const ROOT_DISPLAY: Readonly<Record<CanonicalPathCode, string>> = {
  "little-piner-art": "Little Piner Art",
  "little-piner-piano": "Little Piner Piano",
  artchitect: "Artchitect",
  pianohouse: "PianoHouse",
};

export function reconcileNotionWave1AForCanonicalCsv(
  build: NotionWave1ACsvBuildResult,
  options: NotionWave1AReconcileOptions,
): NotionWave1AReconciledBundle {
  if (!options.sourceScope.trim()) throw new Error("NOTION_WAVE1A_RECONCILE_SOURCE_SCOPE_REQUIRED");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(options.asOfLocalDate)) throw new Error("NOTION_WAVE1A_RECONCILE_AS_OF_DATE_INVALID");

  const issues: ReconciledIssue[] = [];
  const source = build.source;
  const yearOnlyDob = new Set(build.audit.studentYearOnlyBirthPageIds.map(compactId));
  const pathById = new Map(source.pathPrograms.map((row) => [row.pageId, row]));
  const planById = new Map(source.productPlans.map((row) => [row.pageId, row]));
  const billById = new Map(source.bills.map((row) => [row.pageId, row]));

  const pathCrosswalk = source.pathPrograms.map((row) => reconcilePath(row, options, issues));
  const productPlanCrosswalk = source.productPlans.map(reconcileProductPlan);

  const parentSourceStatus = new Map<string, ReconciledStatus>();
  const duplicatePhones = duplicateParentPhones(source.parents);
  const parentUsers = source.parents.map((row) => {
    const candidate = isCanonicalParentCandidate(row);
    const issueCodes: string[] = [];
    const warningCodes: string[] = [];
    let status: ReconciledStatus = candidate ? "READY" : "DEFER";
    let normalizedPhone = "";
    const rawPhone = row.phoneNormalized ?? row.mobile;

    if (!candidate) warningCodes.push("LEAD_NOT_CANONICAL_PARENT");
    if (candidate && rawPhone) {
      try {
        normalizedPhone = normalizeParentContact("PHONE", rawPhone);
      } catch {
        status = "BLOCKED";
        issueCodes.push("PARENT_PHONE_INVALID");
        pushIssue(issues, "parent_user", row.pageId, row.name, "PARENT_PHONE_INVALID", "BLOCKER", "Source phone cannot be normalized as a valid canonical phone identifier.");
      }
    } else if (candidate) {
      warningCodes.push("PARENT_PHONE_MISSING");
    }
    if (normalizedPhone && duplicatePhones.has(normalizedPhone)) {
      status = "BLOCKED";
      issueCodes.push("PARENT_PHONE_DUPLICATE");
      pushIssue(issues, "parent_user", row.pageId, row.name, "PARENT_PHONE_DUPLICATE", "BLOCKER", `Multiple source Parent rows normalize to ${normalizedPhone}.`);
    }
    parentSourceStatus.set(row.pageId, status);
    return {
      source_legacy_id: row.pageId,
      id: "",
      display_name: row.name,
      status: row.identityStatus === "Inactive" ? "INACTIVE" : "ACTIVE",
      created_at: "",
      updated_at: "",
      version: "1",
      migration_status: status,
      blocker_codes: issueCodes.join(";"),
      warning_codes: warningCodes.join(";"),
      normalized_phone: normalizedPhone,
    };
  });

  const parentContactIdentifiers = parentUsers
    .filter((row) => row.migration_status === "READY" && row.normalized_phone)
    .map((row) => ({
      source_parent_legacy_id: row.source_legacy_id,
      id: "",
      parent_user_id: "",
      identifier_type: "PHONE",
      normalized_value: row.normalized_phone,
      is_primary: "1",
      verified_at: "",
      created_at: "",
      retired_at: "",
      migration_status: "READY",
      blocker_codes: "",
    }));

  const studentSourceStatus = new Map<string, ReconciledStatus>();
  const studentProfiles = source.students.map((row) => {
    const codes: string[] = [];
    let birthYear = "";
    let birthMonth = "";
    let birthDay = "";
    let birthPrecision: string;
    if (!row.birthDate) {
      birthPrecision = "UNKNOWN";
      pushIssue(issues, "student_profile", row.pageId, row.name, "STUDENT_BIRTH_YEAR_RECONCILIATION_REQUIRED", "WARNING", "Student is canonical with UNKNOWN birth precision; reconcile a verified year later.");
    } else {
      const [year] = row.birthDate.split("-");
      birthYear = year ?? "";
      birthPrecision = yearOnlyDob.has(compactId(row.pageId)) || row.birthPrecision === "YEAR_ONLY" ? "YEAR_ONLY" : "FULL_DATE";
      if (birthPrecision === "FULL_DATE") {
        const [, month, day] = row.birthDate.split("-");
        birthMonth = String(Number(month));
        birthDay = String(Number(day));
      }
    }
    const status: ReconciledStatus = codes.length ? "BLOCKED" : "READY";
    studentSourceStatus.set(row.pageId, status);
    return {
      source_legacy_id: row.pageId,
      id: "",
      display_name: row.name,
      birth_year: birthYear,
      birth_month: birthMonth,
      birth_day: birthDay,
      birth_precision: birthPrecision,
      status: "ACTIVE",
      source_registration_id: "",
      created_at: "",
      updated_at: "",
      version: "1",
      migration_status: status,
      blocker_codes: codes.join(";"),
      source_dob: row.birthDate ?? "",
    };
  });

  const guardianRelationships = source.students.flatMap((student) => student.parentPageIds.map((parentId) => {
    const codes: string[] = [];
    if (studentSourceStatus.get(student.pageId) !== "READY") codes.push("GUARDIAN_STUDENT_UNRESOLVED");
    if (parentSourceStatus.get(parentId) !== "READY") codes.push("GUARDIAN_PARENT_UNRESOLVED");
    if (!student.createdTime) codes.push("GUARDIAN_EFFECTIVE_FROM_REQUIRED");
    for (const code of codes) pushIssue(issues, "guardian_relationship", `${student.pageId}:${parentId}`, student.name, code, "BLOCKER", "Guardian row waits for both canonical identity endpoints and effective-from evidence.");
    return {
      source_legacy_id: `${student.pageId}:${parentId}`,
      id: "",
      student_id: "",
      parent_user_id: "",
      relationship_type: "PARENT",
      is_primary_guardian: "0",
      status: "ACTIVE",
      effective_from: student.createdTime ?? "",
      effective_until_exclusive: "",
      source_registration_id: "",
      created_at: "",
      updated_at: "",
      version: "1",
      migration_status: codes.length ? "BLOCKED" : "READY",
      blocker_codes: codes.join(";"),
    };
  }));

  const billsEvidence = source.bills.map((row) => ({
    source_legacy_id: row.pageId,
    detail: row.detail,
    parent_legacy_ids: row.parentPageIds.join(";"),
    student_legacy_ids: row.studentPageIds.join(";"),
    subscription_legacy_ids: row.subscriptionPageIds.join(";"),
    product_plan_legacy_ids: row.productPlanPageIds.join(";"),
    revenue_vnd: row.revenue === null ? "" : String(row.revenue),
    payment_date: row.paymentDate ?? "",
    payment_method: row.paymentMethod ?? "",
    migration_status: "EVIDENCE_ONLY",
    notes: "Finance domain deferred; source Bill remains migration evidence only.",
  }));

  const subscriptions = source.subscriptions.map((row) => reconcileSubscription(
    row,
    options,
    pathById,
    planById,
    billById,
    studentSourceStatus,
    issues,
  ));

  const serviceUnitMovements = subscriptions
    .filter((row) => row.source_scope === "CURRENT")
    .map((row) => ({
      source_subscription_legacy_id: row.source_legacy_id ?? "",
      id: "",
      subscription_id: "",
      movement_type: "PURCHASED",
      quantity_delta: row.cutover_remaining_units ?? "",
      source_subscription_id: "",
      session_id: "",
      reason_code: "",
      reason_detail: "",
      actor_user_id: "",
      created_at: "",
      migration_status: row.migration_status === "READY" ? "READY" : "BLOCKED",
      blocker_codes: row.blocker_codes ?? "",
      notes: "Cutover balance only; historical CONSUME replay is intentionally not reconstructed.",
    }));

  const legacyIdMappingsPlan = buildLegacyMappingPlan(
    options.sourceScope,
    parentUsers,
    studentProfiles,
    guardianRelationships,
    subscriptions,
    options.canonicalPathIds,
  );

  const tableMap = {
    pathCrosswalk,
    productPlanCrosswalk,
    parentUsers,
    parentContactIdentifiers,
    studentProfiles,
    guardianRelationships,
    subscriptions,
    serviceUnitMovements,
    billsEvidence,
    legacyIdMappingsPlan,
  };
  const migrationBlockers = issues.map((item) => ({
    entity_kind: item.entityKind,
    source_legacy_id: item.sourceLegacyId,
    entity_name: item.entityName,
    blocker_code: item.code,
    severity: item.severity,
    detail: item.detail,
  }));
  const reconciliationSummary = Object.entries(tableMap).map(([dataset, rows]) => {
    const statuses = countStatuses(rows);
    return {
      dataset,
      row_count: String(rows.length),
      READY: String(statuses.READY ?? 0),
      BLOCKED: String(statuses.BLOCKED ?? 0),
      DEFER: String(statuses.DEFER ?? 0),
      TARGET_PENDING: String(statuses.TARGET_PENDING ?? 0),
      EVIDENCE_ONLY: String(statuses.EVIDENCE_ONLY ?? 0),
    };
  });

  return {
    tables: { ...tableMap, migrationBlockers, reconciliationSummary },
    issues,
  };
}

export function serializeReconciledCsv(rows: readonly Record<string, string>[]): string {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]!);
  const line = (values: readonly string[]) => values.map(csvCell).join(",");
  return `${line(headers)}\n${rows.map((row) => line(headers.map((header) => row[header] ?? ""))).join("\n")}\n`;
}

function reconcilePath(
  row: NotionPathProgramSourceRecord,
  options: NotionWave1AReconcileOptions,
  issues: ReconciledIssue[],
): Record<string, string> {
  if (!row.rootPath) {
    pushIssue(issues, "path_crosswalk", row.pageId, row.name, "PATH_ROOT_REQUIRED", "BLOCKER", "Notion Path variant lacks an explicit umbrella Path classification.");
    return {
      source_legacy_id: row.pageId,
      source_name: row.name,
      canonical_path_code: "",
      canonical_path_id: "",
      migration_status: "BLOCKED",
      blocker_codes: "PATH_ROOT_REQUIRED",
      notes: "Source variant/provenance only; never creates canonical Path.",
    };
  }
  const code = ROOT_TO_CODE[row.rootPath];
  const targetId = options.canonicalPathIds?.[code] ?? "";
  if (!targetId) pushIssue(issues, "path_crosswalk", row.pageId, row.name, "TARGET_PATH_ID_UNVERIFIED", "TARGET", "Canonical Path UUID must be read from target D1 and is never guessed.");
  return {
    source_legacy_id: row.pageId,
    source_name: row.name,
    canonical_path_code: code,
    canonical_path_id: targetId,
    migration_status: targetId ? "READY" : "TARGET_PENDING",
    blocker_codes: targetId ? "" : "TARGET_PATH_ID_UNVERIFIED",
    notes: "Source variant/provenance only; never creates canonical Path.",
  };
}

function reconcileProductPlan(row: NotionProductPlanSourceRecord): Record<string, string> {
  const nominal = row.lengthWeeks !== null && row.sessionPerWeek !== null
    ? row.lengthWeeks * row.sessionPerWeek
    : null;
  return {
    source_legacy_id: row.pageId,
    source_name: row.name,
    length_weeks: row.lengthWeeks === null ? "" : String(row.lengthWeeks),
    session_per_week: row.sessionPerWeek === null ? "" : String(row.sessionPerWeek),
    nominal_package_units: nominal === null ? "" : String(nominal),
    price_vnd: row.price === null ? "" : String(row.price),
    migration_status: "EVIDENCE_ONLY",
    cutover_balance_authority: "false",
    notes: "Commercial template/source evidence only; never a canonical D1 ProductPlan entity.",
  };
}

function reconcileSubscription(
  row: NotionSubscriptionSourceRecord,
  options: NotionWave1AReconcileOptions,
  pathById: ReadonlyMap<string, NotionPathProgramSourceRecord>,
  planById: ReadonlyMap<string, NotionProductPlanSourceRecord>,
  billById: ReadonlyMap<string, NotionBillSourceRecord>,
  studentSourceStatus: ReadonlyMap<string, ReconciledStatus>,
  issues: ReconciledIssue[],
): Record<string, string> {
  const historical = isHistoricalSubscription(row, options.asOfLocalDate);
  const studentId = single(row.studentPageIds) ?? "";
  const rootCodes = new Set<CanonicalPathCode>();
  for (const pathId of row.learningPathPageIds) {
    const root = pathById.get(pathId)?.rootPath;
    if (root) rootCodes.add(ROOT_TO_CODE[root]);
  }
  const pathCode = rootCodes.size === 1 ? [...rootCodes][0]! : null;
  const pathTargetId = pathCode ? options.canonicalPathIds?.[pathCode] ?? "" : "";
  const productPlanIds = distinct(row.billPageIds.flatMap((billId) => billById.get(billId)?.productPlanPageIds ?? []));
  const weekly = resolveWeeklyCommitment(productPlanIds, planById);
  const derivedUnits = row.remainingUnits;
  const codes: string[] = [];

  if (!historical) {
    if (row.name.includes("E2E Mock")) codes.push("TEST_DATA_CANDIDATE");
    if (!studentId) codes.push("SUBSCRIPTION_STUDENT_REQUIRED");
    else if (studentSourceStatus.get(studentId) !== "READY") codes.push("SUBSCRIPTION_STUDENT_UNRESOLVED");
    if (!pathCode) codes.push("SUBSCRIPTION_PATH_ROOT_REQUIRED");
    else if (!pathTargetId) codes.push("TARGET_PATH_ID_UNVERIFIED");
    if (weekly === null) codes.push("SUBSCRIPTION_WEEKLY_COMMITMENT_REQUIRED");
    if (derivedUnits === null || derivedUnits <= 0) codes.push("CUTOVER_REMAINING_UNITS_REQUIRED");
    for (const code of codes) pushIssue(issues, "subscription", row.pageId, row.name, code, code === "TARGET_PATH_ID_UNVERIFIED" ? "TARGET" : "BLOCKER", subscriptionIssueDetail(code));
  }

  return {
    source_legacy_id: row.pageId,
    id: "",
    student_profile_id: "",
    source_student_legacy_id: studentId,
    path_program_id: pathTargetId,
    canonical_path_code: pathCode ?? "",
    lifecycle: historical ? "" : "DRAFT",
    service_starts_on: "",
    weekly_session_commitment: weekly === null ? "" : String(weekly),
    predecessor_subscription_id: "",
    transition_kind: "",
    commercial_reference: row.name.slice(0, 200),
    activated_at: "",
    completed_at: "",
    superseded_at: "",
    cancelled_by_user_id: "",
    cancelled_at: "",
    cancellation_reason: "",
    created_at: "",
    updated_at: "",
    version: "1",
    cutover_remaining_units: derivedUnits === null ? "" : String(derivedUnits),
    source_product_plan_legacy_ids: productPlanIds.join(";"),
    source_scope: historical ? "HISTORICAL" : "CURRENT",
    migration_status: historical ? "DEFER" : (codes.length ? "BLOCKED" : "READY"),
    blocker_codes: codes.join(";"),
  };
}

function buildLegacyMappingPlan(
  sourceScope: string,
  parents: readonly Record<string, string>[],
  students: readonly Record<string, string>[],
  guardians: readonly Record<string, string>[],
  subscriptions: readonly Record<string, string>[],
  pathIds: Partial<Record<CanonicalPathCode, string>> | undefined,
): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  const push = (scope: string, legacyId: string, entityKind: string, canonicalId: string, status: string) => rows.push({
    source_system: "notion",
    source_scope: scope,
    legacy_id: legacyId,
    entity_kind: entityKind,
    canonical_id: canonicalId,
    migration_status: status,
  });
  for (const row of parents) if (row.migration_status !== "DEFER") push(sourceScope, row.source_legacy_id!, "parent_user", "", row.migration_status === "READY" ? "TARGET_PENDING" : "BLOCKED");
  for (const row of students) push(sourceScope, row.source_legacy_id!, "student_profile", "", row.migration_status === "READY" ? "TARGET_PENDING" : "BLOCKED");
  for (const row of guardians) push(`${sourceScope}/guardian`, row.source_legacy_id!, "guardian_relationship", "", row.migration_status === "READY" ? "TARGET_PENDING" : "BLOCKED");
  for (const row of subscriptions) if (row.source_scope === "CURRENT") push(sourceScope, row.source_legacy_id!, "subscription", "", row.migration_status === "READY" ? "TARGET_PENDING" : "BLOCKED");
  for (const code of ["little-piner-art", "little-piner-piano", "artchitect", "pianohouse"] as const) push(sourceScope, `path-root:${code}`, "path_program", pathIds?.[code] ?? "", pathIds?.[code] ? "READY" : "TARGET_PENDING");
  return rows;
}

function isCanonicalParentCandidate(row: NotionParentSourceRecord): boolean {
  return row.identityStatus === "Member" || row.studentPageIds.length > 0 || row.billPageIds.length > 0 || row.contractPageIds.length > 0;
}

function duplicateParentPhones(rows: readonly NotionParentSourceRecord[]): Set<string> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!isCanonicalParentCandidate(row)) continue;
    const raw = row.phoneNormalized ?? row.mobile;
    if (!raw) continue;
    try {
      const normalized = normalizeParentContact("PHONE", raw);
      counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
    } catch { /* surfaced per row */ }
  }
  return new Set([...counts].filter(([, count]) => count > 1).map(([phone]) => phone));
}

function resolveWeeklyCommitment(
  productPlanIds: readonly string[],
  planById: ReadonlyMap<string, NotionProductPlanSourceRecord>,
): number | null {
  if (!productPlanIds.length) return null;
  const values: number[] = [];
  for (const id of productPlanIds) {
    const value = planById.get(id)?.sessionPerWeek;
    if (value === null || value === undefined) return null;
    values.push(value);
  }
  return new Set(values).size === 1 ? values[0]! : null;
}

function isHistoricalSubscription(row: NotionSubscriptionSourceRecord, asOfLocalDate: string): boolean {
  return row.actionLabel === "Attrition" || row.actionLabel === "Success" || (row.endDate !== null && row.endDate < asOfLocalDate);
}

function subscriptionIssueDetail(code: string): string {
  const detail: Readonly<Record<string, string>> = {
    TEST_DATA_CANDIDATE: "Record is an E2E/test candidate and must not enter production automatically.",
    SUBSCRIPTION_STUDENT_REQUIRED: "Subscription must resolve to exactly one source Student.",
    SUBSCRIPTION_STUDENT_UNRESOLVED: "Canonical StudentProfile is blocked, usually by DOB precision.",
    SUBSCRIPTION_PATH_ROOT_REQUIRED: "Subscription source Path does not resolve to one explicit canonical root.",
    TARGET_PATH_ID_UNVERIFIED: "Canonical Path UUID must be read from target D1 and is never guessed.",
    SUBSCRIPTION_WEEKLY_COMMITMENT_REQUIRED: "Commercial cadence cannot be resolved from Product Plan source facts.",
    CUTOVER_REMAINING_UNITS_REQUIRED: "Remaining Service Units could not be derived from End Date, schedule, and reviewed cadence; Notion Remaining is not authority.",
  };
  return detail[code] ?? "Subscription source fact is unresolved.";
}

function pushIssue(
  issues: ReconciledIssue[],
  entityKind: string,
  sourceLegacyId: string,
  entityName: string,
  code: string,
  severity: ReconciledIssue["severity"],
  detail: string,
): void {
  issues.push({ entityKind, sourceLegacyId, entityName, code, severity, detail });
}

function countStatuses(rows: readonly Record<string, string>[]): Partial<Record<ReconciledStatus, number>> {
  const counts: Partial<Record<ReconciledStatus, number>> = {};
  for (const row of rows) {
    const status = row.migration_status as ReconciledStatus | undefined;
    if (status) counts[status] = (counts[status] ?? 0) + 1;
  }
  return counts;
}

function single(values: readonly string[]): string | null {
  return values.length === 1 ? values[0]! : null;
}

function compactId(value: string): string {
  return value.toLowerCase().replace(/-/g, "");
}

function distinct<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export const CANONICAL_PATH_DISPLAY_NAMES = ROOT_DISPLAY;
