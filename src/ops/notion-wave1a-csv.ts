import type {
  NotionBillSourceRecord,
  NotionParentSourceRecord,
  NotionPathProgramSourceRecord,
  NotionProductPlanSourceRecord,
  NotionRootPath,
  NotionStudentSourceRecord,
  NotionSubscriptionSourceRecord,
  NotionWave1ASource,
} from "./notion-wave1a-planner";

export type CanonicalPathCode = "little-piner-art" | "little-piner-piano" | "artchitect" | "pianohouse";

export interface NotionWave1ACsvBundle {
  studentsCsv: string;
  parentsCsv: string;
  subscriptionsCsv: string;
  billsCsv: string;
  pathProgramsCsv: string;
  productPlansCsv?: string;
}

export interface NotionWave1ACanonicalCrosswalk {
  asOfLocalDate: string;
  pathPrograms?: Readonly<Record<string, CanonicalPathCode | null>>;
  productPlans: Readonly<Record<string, {
    displayName: string;
    weeklySessionCommitment: number | null;
    originalPurchasedUnits: number | null;
    lengthWeeks?: number | null;
    price?: number | null;
  }>>;
  subscriptionCutoverUnits?: Readonly<Record<string, number | null>>;
  subscriptionCadenceOverrides?: Readonly<Record<string, number | null>>;
  studentBirthDateOverrides?: Readonly<Record<string, string | null>>;
}

export interface NotionWave1ACsvAudit {
  counts: {
    students: number;
    parents: number;
    subscriptions: number;
    bills: number;
    pathPrograms: number;
    productPlanFacts: number;
  };
  unresolvedPathProgramPageIds: readonly string[];
  unresolvedProductPlanPageIds: readonly string[];
  subscriptionsMissingCutoverUnits: readonly string[];
  studentYearOnlyBirthPageIds: readonly string[];
  discardedLeadOnlyParentPageIds: readonly string[];
}

export interface NotionWave1ACsvBuildResult {
  source: NotionWave1ASource;
  audit: NotionWave1ACsvAudit;
}

type CsvRow = Readonly<Record<string, string>>;

const CANONICAL_PATH_TO_SOURCE: Readonly<Record<CanonicalPathCode, NotionRootPath>> = {
  "little-piner-art": "Little Piner Art",
  "little-piner-piano": "Little Piner Piano",
  artchitect: "Architect",
  pianohouse: "PianoHouse",
};

const LEGACY_ID_HEADERS = ["Legacy Page ID", "Legacy page id", "Legacy Page Id", "Legacy page ID"] as const;

/**
 * Converts immutable Notion CSV exports into the existing Wave 1A legacy-source
 * contract. Canonical meaning comes from the explicit crosswalk, never from
 * Notion table names, Path labels, Product Plan labels, or formula values.
 *
 * Delivery topology is intentionally absent: locations, studios, and running
 * classes are emitted as empty datasets for the commercial/identity cutover.
 */
export function buildNotionWave1ASourceFromCsv(
  bundle: NotionWave1ACsvBundle,
  crosswalk: NotionWave1ACanonicalCrosswalk,
): NotionWave1ACsvBuildResult {
  const studentRows = parseCsv(bundle.studentsCsv);
  const parentRows = parseCsv(bundle.parentsCsv);
  const subscriptionRows = parseCsv(bundle.subscriptionsCsv);
  const billRows = parseCsv(bundle.billsCsv);
  const pathRows = parseCsv(bundle.pathProgramsCsv);
  const productPlanRows = bundle.productPlansCsv ? parseCsv(bundle.productPlansCsv) : [];

  const studentYearOnlyBirthPageIds: string[] = [];
  const discardedLeadOnlyParentPageIds: string[] = [];
  const students = studentRows.map((row) => parseStudent(row, crosswalk, studentYearOnlyBirthPageIds));
  const referencedParentIds = new Set(students.flatMap((row) => row.parentPageIds).map(compactId));
  const parents = parentRows
    .filter((row) => keepParentRow(row, referencedParentIds, discardedLeadOnlyParentPageIds))
    .map(parseParent);
  const pathPrograms = pathRows.map((row) => parsePathProgram(row, crosswalk));
  const bills = billRows.map(parseBill);
  const referencedProductPlanIds = distinct(bills.flatMap((row) => row.productPlanPageIds));
  const productPlans = productPlanFacts(productPlanRows, crosswalk, referencedProductPlanIds);
  const subscriptions = subscriptionRows.map((row) => parseSubscription(row, crosswalk, bills, productPlans));

  const unresolvedProductPlanPageIds = referencedProductPlanIds
    .filter((pageId) => crosswalk.productPlans[compactId(pageId)] === undefined)
    .sort();

  const unresolvedPathProgramPageIds = pathPrograms
    .filter((row) => row.rootPath === null)
    .map((row) => row.pageId)
    .sort();

  const subscriptionsMissingCutoverUnits = subscriptions
    .filter((row) => row.remainingUnits === null)
    .map((row) => row.pageId)
    .sort();

  return {
    source: {
      parents,
      students,
      pathPrograms,
      locations: [],
      studios: [],
      runningClasses: [],
      productPlans,
      bills,
      subscriptions,
    },
    audit: {
      counts: {
        students: students.length,
        parents: parents.length,
        subscriptions: subscriptions.length,
        bills: bills.length,
        pathPrograms: pathPrograms.length,
        productPlanFacts: productPlans.length,
      },
      unresolvedPathProgramPageIds,
      unresolvedProductPlanPageIds,
      subscriptionsMissingCutoverUnits,
      studentYearOnlyBirthPageIds: studentYearOnlyBirthPageIds.sort(),
      discardedLeadOnlyParentPageIds: discardedLeadOnlyParentPageIds.sort(),
    },
  };
}

function parseStudent(
  row: CsvRow,
  crosswalk: NotionWave1ACanonicalCrosswalk,
  yearOnly: string[],
): NotionStudentSourceRecord {
  const pageId = legacyPageId(row);
  const rawBirthDate = optionalField(row, "Date of Birth");
  const override = crosswalk.studentBirthDateOverrides?.[compactId(pageId)];
  let birthDate: string | null;
  if (override !== undefined) {
    birthDate = override === null ? null : yearOnlyDate(parseDate(override, "STUDENT_BIRTH_DATE_OVERRIDE"));
  } else if (rawBirthDate) {
    birthDate = yearOnlyDate(parseDate(rawBirthDate, "STUDENT_BIRTH_DATE"));
  } else {
    birthDate = null;
  }
  if (birthDate) yearOnly.push(pageId);

  return {
    pageId,
    createdTime: parseExportInstant(optionalField(row, "Created Time")),
    updatedTime: null,
    name: requiredField(row, "Student Name"),
    birthDate,
    birthPrecision: birthDate ? "YEAR_ONLY" : undefined,
    parentPageIds: relationIds(optionalField(row, "Parents ", "Parents")),
    subscriptionPageIds: relationIds(optionalField(row, "Subscription Plan")),
  };
}

function keepParentRow(
  row: CsvRow,
  referencedParentIds: ReadonlySet<string>,
  discarded: string[],
): boolean {
  const pageId = legacyPageId(row);
  if (optionalField(row, "Name").trim()) return true;
  const hasCanonicalEvidence = referencedParentIds.has(compactId(pageId))
    || relationIds(optionalField(row, "Students")).length > 0
    || relationIds(optionalField(row, "Bills")).length > 0
    || relationIds(optionalField(row, "Contract History")).length > 0;
  if (hasCanonicalEvidence) throw new Error("NOTION_WAVE1A_CSV_PARENT_NAME_REQUIRED");
  discarded.push(pageId);
  return false;
}

function parseParent(row: CsvRow): NotionParentSourceRecord {
  return {
    pageId: legacyPageId(row),
    createdTime: parseExportInstant(optionalField(row, "Created Time")),
    updatedTime: parseExportInstant(optionalField(row, "Last edited time", "Modified Time")),
    name: requiredField(row, "Name"),
    mobile: nullablePhone(optionalField(row, "Mobile")),
    phoneNormalized: nullablePhone(optionalField(row, "Phone Normalized")),
    identityStatus: nullable(optionalField(row, "Identity Status")),
    studentPageIds: relationIds(optionalField(row, "Students")),
    billPageIds: relationIds(optionalField(row, "Bills")),
    contractPageIds: relationIds(optionalField(row, "Contract History")),
  };
}

function parsePathProgram(
  row: CsvRow,
  crosswalk: NotionWave1ACanonicalCrosswalk,
): NotionPathProgramSourceRecord {
  const pageId = legacyPageId(row);
  const mapping = canonicalPathForRow(row, crosswalk.pathPrograms?.[compactId(pageId)]);
  return {
    pageId,
    createdTime: null,
    updatedTime: null,
    name: requiredField(row, "Name"),
    rootPath: mapping ? CANONICAL_PATH_TO_SOURCE[mapping] : null,
    active: parseBoolean(optionalField(row, "Active")),
  };
}

function parseBill(row: CsvRow): NotionBillSourceRecord {
  return {
    pageId: legacyPageId(row),
    createdTime: null,
    updatedTime: null,
    detail: requiredField(row, "Detail"),
    parentPageIds: relationIds(optionalField(row, "Parent ", "Parent")),
    studentPageIds: relationIds(optionalField(row, "Student")),
    subscriptionPageIds: relationIds(optionalField(row, "Subscription")),
    productPlanPageIds: relationIds(optionalField(row, "Product Plan")),
    revenue: parseNumber(optionalField(row, "Revenue")),
    paymentDate: parseNullableDate(optionalField(row, "Payment Date"), "BILL_PAYMENT_DATE"),
    paymentMethod: nullable(optionalField(row, "Payment Method")),
  };
}

function parseSubscription(
  row: CsvRow,
  crosswalk: NotionWave1ACanonicalCrosswalk,
  bills: readonly NotionBillSourceRecord[],
  productPlans: readonly NotionProductPlanSourceRecord[],
): NotionSubscriptionSourceRecord {
  const pageId = legacyPageId(row);
  const explicitUnits = crosswalk.subscriptionCutoverUnits?.[compactId(pageId)];
  const billIds = relationIds(optionalField(row, "Bills"));
  const cadenceOverride = crosswalk.subscriptionCadenceOverrides?.[compactId(pageId)];
  const cadence = cadenceOverride ?? commercialCadence(billIds, bills, productPlans);
  const scheduleLabels = splitLabels(optionalField(row, "Schedule"));
  const endDate = parseNullableDate(optionalField(row, "End Date"), "SUBSCRIPTION_END_DATE");
  const derivedUnits = explicitUnits === undefined
    ? deriveRemainingUnits(crosswalk.asOfLocalDate, endDate, scheduleLabels, cadence)
    : explicitUnits;
  return {
    pageId,
    createdTime: null,
    updatedTime: parseExportInstant(optionalField(row, "Modified Time", "Last edited time")),
    name: requiredField(row, "Name"),
    studentPageIds: relationIds(optionalField(row, "Student")),
    learningPathPageIds: relationIds(optionalField(row, "Learning Path")),
    billPageIds: billIds,
    scheduleLabels,
    startTime: parseClockNumber(optionalField(row, "Start time")),
    endTime: parseClockNumber(optionalField(row, "End time")),
    startDate: parseNullableDate(optionalField(row, "Start Date"), "SUBSCRIPTION_START_DATE"),
    endDate,
    actionLabel: nullable(optionalField(row, "Action")),
    // Notion `Remaining` is a date-derived formula in the current workspace.
    // It is deliberately ignored. Only an explicitly reviewed cutover balance
    // may become canonical Service Units.
    remainingUnits: derivedUnits,
    weeklySessionCommitmentOverride: cadenceOverride,
  };
}

function productPlanFacts(
  rows: readonly CsvRow[],
  crosswalk: NotionWave1ACanonicalCrosswalk,
  referencedPageIds: readonly string[],
): NotionProductPlanSourceRecord[] {
  const rowById = new Map(rows.map((row) => [legacyPageId(row), row]));
  const ids = distinct([
    ...rowById.keys(),
    ...Object.keys(crosswalk.productPlans).map(notionPageId),
    ...referencedPageIds.map(notionPageId),
  ]);
  return ids.map((pageId) => {
    const mapping = crosswalk.productPlans[compactId(pageId)];
    const row = rowById.get(pageId);
    const lengthWeeks = mapping?.lengthWeeks ?? parseNumber(optionalField(row ?? {}, "Length (Week)"));
    const sourceCadence = parseNumber(optionalField(row ?? {}, "Session/Week"));
    return {
      pageId,
      createdTime: null,
      updatedTime: null,
      name: mapping?.displayName ?? (optionalField(row ?? {}, "Name") || pageId),
      lengthWeeks,
      sessionPerWeek: mapping?.weeklySessionCommitment ?? sourceCadence ?? (lengthWeeks === 12 ? 2 : null),
      sessionUnits: mapping?.originalPurchasedUnits ?? null,
      price: mapping?.price ?? parseNumber(optionalField(row ?? {}, "Price")),
    };
  });
}

export function parseCsv(csv: string): CsvRow[] {
  const matrix: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const text = csv.replace(/^\uFEFF/, "");

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field.replace(/\r$/, ""));
      matrix.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error("NOTION_WAVE1A_CSV_UNTERMINATED_QUOTE");
  if (field || row.length) {
    row.push(field.replace(/\r$/, ""));
    matrix.push(row);
  }
  if (!matrix.length) throw new Error("NOTION_WAVE1A_CSV_EMPTY");

  const headers = matrix[0]!.map((value) => value.trim());
  if (headers.some((value) => !value)) throw new Error("NOTION_WAVE1A_CSV_HEADER_INVALID");
  return matrix.slice(1)
    .filter((values) => values.some((value) => value.trim()))
    .map((values, rowIndex) => {
      if (values.length > headers.length) throw new Error(`NOTION_WAVE1A_CSV_ROW_${rowIndex + 2}_TOO_WIDE`);
      const result: Record<string, string> = {};
      headers.forEach((header, columnIndex) => {
        result[header] = values[columnIndex] ?? "";
      });
      return result;
    });
}

function legacyPageId(row: CsvRow): string {
  for (const header of LEGACY_ID_HEADERS) {
    const value = optionalField(row, header);
    if (value) return notionPageId(value);
  }
  throw new Error("NOTION_WAVE1A_CSV_LEGACY_PAGE_ID_REQUIRED");
}

function relationIds(value: string): string[] {
  const matches = value.match(/[0-9a-f]{32}/gi) ?? [];
  return distinct(matches.map(notionPageId));
}

function notionPageId(value: string): string {
  const compact = value.trim().toLowerCase().replace(/-/g, "");
  const match = compact.match(/[0-9a-f]{32}/);
  if (!match) throw new Error("NOTION_WAVE1A_CSV_PAGE_ID_INVALID");
  const id = match[0];
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
}

function compactId(value: string): string {
  return notionPageId(value).replace(/-/g, "");
}

function parseNullableDate(value: string, label: string): string | null {
  return value.trim() ? parseDate(value, label) : null;
}

function parseDate(value: string, label: string): string {
  const trimmed = value.trim();
  let year: number;
  let month: number;
  let day: number;
  let match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    year = Number(match[1]); month = Number(match[2]); day = Number(match[3]);
  } else {
    match = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (match) {
      day = Number(match[1]); month = Number(match[2]); year = Number(match[3]);
    } else {
      match = trimmed.match(/^([A-Za-z]+) (\d{1,2}), (\d{4})$/);
      if (!match) throw new Error(`NOTION_WAVE1A_CSV_${label}_INVALID`);
      month = monthNumber(match[1]!); day = Number(match[2]); year = Number(match[3]);
    }
  }
  const normalized = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const date = new Date(`${normalized}T00:00:00.000Z`);
  if (Number.isNaN(date.valueOf()) || !date.toISOString().startsWith(normalized)) {
    throw new Error(`NOTION_WAVE1A_CSV_${label}_INVALID`);
  }
  return normalized;
}

function parseExportInstant(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const iso = Date.parse(trimmed);
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed) && !Number.isNaN(iso)) return new Date(iso).toISOString();

  const match = trimmed.match(/^([A-Za-z]+) (\d{1,2}), (\d{4}) (\d{1,2}):(\d{2}) (AM|PM)$/i);
  if (!match) throw new Error("NOTION_WAVE1A_CSV_TIMESTAMP_INVALID");
  const month = monthNumber(match[1]!);
  const day = Number(match[2]);
  const year = Number(match[3]);
  let hour = Number(match[4]);
  const minute = Number(match[5]);
  const meridiem = match[6]!.toUpperCase();
  if (hour < 1 || hour > 12 || minute > 59) throw new Error("NOTION_WAVE1A_CSV_TIMESTAMP_INVALID");
  if (meridiem === "AM") hour = hour === 12 ? 0 : hour;
  else hour = hour === 12 ? 12 : hour + 12;
  const local = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+07:00`;
  const parsed = new Date(local);
  if (Number.isNaN(parsed.valueOf())) throw new Error("NOTION_WAVE1A_CSV_TIMESTAMP_INVALID");
  return parsed.toISOString();
}

function monthNumber(value: string): number {
  const months: Readonly<Record<string, number>> = {
    january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
    july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  };
  const month = months[value.toLowerCase()];
  if (!month) throw new Error("NOTION_WAVE1A_CSV_MONTH_INVALID");
  return month;
}

function parseNumber(value: string): number | null {
  const normalized = value.trim().replace(/,/g, "");
  if (!normalized) return null;
  const number = Number(normalized);
  if (!Number.isFinite(number)) throw new Error("NOTION_WAVE1A_CSV_NUMBER_INVALID");
  return number;
}

function parseClockNumber(value: string): number {
  const normalized = value.trim();
  if (!normalized) return 0;
  const number = Number(normalized.replace(":", ""));
  if (!Number.isInteger(number)) throw new Error("NOTION_WAVE1A_CSV_CLOCK_INVALID");
  return number;
}

function parseBoolean(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === "yes" || normalized === "true" || normalized === "1" || normalized === "checked";
}

function splitLabels(value: string): string[] {
  return distinct(value.split(",").map((part) => part.trim()).filter(Boolean));
}

function requiredField(row: CsvRow, ...headers: string[]): string {
  const value = optionalField(row, ...headers).trim();
  if (!value) throw new Error(`NOTION_WAVE1A_CSV_FIELD_REQUIRED_${headers[0]!.replace(/\W+/g, "_").toUpperCase()}`);
  return value;
}

function optionalField(row: CsvRow, ...headers: string[]): string {
  for (const header of headers) {
    if (header in row) return row[header] ?? "";
  }
  return "";
}

function nullable(value: string): string | null {
  return value.trim() || null;
}

function nullablePhone(value: string): string | null {
  const normalized = value.trim();
  return !normalized || /^0(?:\.0+)?$/.test(normalized) ? null : normalized;
}

function yearOnlyDate(value: string): string {
  return `${value.slice(0, 4)}-01-01`;
}

function canonicalPathForRow(row: CsvRow, reviewed: CanonicalPathCode | null | undefined): CanonicalPathCode | null {
  const family = optionalField(row, "Path").trim();
  const name = optionalField(row, "Name").trim().toLocaleLowerCase("vi-VN").replace(/\s+/g, " ");
  let derived: CanonicalPathCode | null = null;
  if (family === "Architect") derived = "artchitect";
  else if (family === "PianoHouse") derived = "pianohouse";
  else if (family === "Little Piner" && name === "mầm non - hội họa") derived = "little-piner-art";
  else if (family === "Little Piner" && name === "mầm non - piano") derived = "little-piner-piano";
  if (reviewed !== undefined && reviewed !== derived) throw new Error("NOTION_WAVE1A_CSV_PATH_REVIEW_CONFLICT");
  return derived;
}

function commercialCadence(
  billIds: readonly string[],
  bills: readonly NotionBillSourceRecord[],
  productPlans: readonly NotionProductPlanSourceRecord[],
): number | null {
  if (billIds.length !== 1) return null;
  const bill = bills.find((candidate) => candidate.pageId === billIds[0]);
  if (!bill || bill.productPlanPageIds.length !== 1) return null;
  return productPlans.find((candidate) => candidate.pageId === bill.productPlanPageIds[0])?.sessionPerWeek ?? null;
}

export function deriveRemainingUnits(
  asOfLocalDate: string,
  endDate: string | null,
  scheduleLabels: readonly string[],
  weeklySessionCommitment: number | null,
): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfLocalDate) || !endDate) return null;
  if (!Number.isInteger(weeklySessionCommitment) || weeklySessionCommitment === null || weeklySessionCommitment <= 0) return null;
  const weekdays = distinct(scheduleLabels.map((label) => WEEKDAY[label] ?? 0));
  if (weekdays.includes(0) || weekdays.length !== weeklySessionCommitment) return null;
  const start = new Date(`${asOfLocalDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);
  if (Number.isNaN(start.valueOf()) || Number.isNaN(end.valueOf()) || end < start) return null;
  let remaining = 0;
  for (const date = new Date(start); date <= end; date.setUTCDate(date.getUTCDate() + 1)) {
    const isoWeekday = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
    if (weekdays.includes(isoWeekday)) remaining += 1;
  }
  return remaining;
}

const WEEKDAY: Readonly<Record<string, number>> = {
  Monday: 1, "Thứ 2": 1,
  Tuesday: 2, "Thứ 3": 2,
  Wednesday: 3, "Thứ 4": 3,
  Thursday: 4, "Thứ 5": 4,
  Friday: 5, "Thứ 6": 5,
  Saturday: 6, "Thứ 7": 6,
  Sunday: 7, "Chủ Nhật": 7,
};

function distinct<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}
