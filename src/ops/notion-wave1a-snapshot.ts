import {
  dryRunNotionWave1A,
  inventoryNotionWave1A,
  planNotionWave1A,
  type NotionBillSourceRecord,
  type NotionLocationSourceRecord,
  type NotionParentSourceRecord,
  type NotionPathProgramSourceRecord,
  type NotionProductPlanSourceRecord,
  type NotionRootPath,
  type NotionRunningClassSourceRecord,
  type NotionStudioSourceRecord,
  type NotionStudentSourceRecord,
  type NotionSubscriptionSourceRecord,
  type NotionWave1APlan,
  type NotionWave1ASource,
  type Wave1ATargetSnapshot,
} from "./notion-wave1a-planner";

export const NOTION_WAVE1A_SNAPSHOT_SCHEMA_VERSION = "notion-wave1a/v1" as const;

export interface NotionWave1ASnapshotV1 {
  schemaVersion: typeof NOTION_WAVE1A_SNAPSHOT_SCHEMA_VERSION;
  sourceScope: string;
  asOfLocalDate: string;
  exportedAt: string;
  source: NotionWave1ASource;
}

export function parseNotionWave1ASnapshot(input: unknown): NotionWave1ASnapshotV1 {
  const root = objectValue(input, "ROOT");
  if (root.schemaVersion !== NOTION_WAVE1A_SNAPSHOT_SCHEMA_VERSION) invalid("SCHEMA_VERSION");

  const sourceScope = stringValue(root.sourceScope, "SOURCE_SCOPE");
  const asOfLocalDate = stringValue(root.asOfLocalDate, "AS_OF_LOCAL_DATE");
  const exportedAt = stringValue(root.exportedAt, "EXPORTED_AT");
  if (Number.isNaN(Date.parse(exportedAt))) invalid("EXPORTED_AT");

  const rawSource = objectValue(root.source, "SOURCE");
  const source: NotionWave1ASource = {
    parents: dataset(rawSource.parents, "PARENTS", parseParent),
    students: dataset(rawSource.students, "STUDENTS", parseStudent),
    pathPrograms: dataset(rawSource.pathPrograms, "PATH_PROGRAMS", parsePathProgram),
    locations: dataset(rawSource.locations, "LOCATIONS", parseLocation),
    studios: dataset(rawSource.studios, "STUDIOS", parseStudio),
    runningClasses: dataset(rawSource.runningClasses, "RUNNING_CLASSES", parseRunningClass),
    productPlans: dataset(rawSource.productPlans, "PRODUCT_PLANS", parseProductPlan),
    bills: dataset(rawSource.bills, "BILLS", parseBill),
    subscriptions: dataset(rawSource.subscriptions, "SUBSCRIPTIONS", parseSubscription),
  };

  return {
    schemaVersion: NOTION_WAVE1A_SNAPSHOT_SCHEMA_VERSION,
    sourceScope,
    asOfLocalDate,
    exportedAt,
    source,
  };
}

export async function dryRunNotionWave1ASnapshot(
  input: unknown,
  target: Wave1ATargetSnapshot,
): Promise<NotionWave1APlan> {
  const snapshot = parseNotionWave1ASnapshot(input);
  const inventory = await inventoryNotionWave1A(snapshot.sourceScope, snapshot.asOfLocalDate, snapshot.source);
  return dryRunNotionWave1A(planNotionWave1A(inventory, target));
}

function parseParent(value: unknown, label: string): NotionParentSourceRecord {
  const row = objectValue(value, label);
  return {
    ...sourceBase(row, label),
    name: stringValue(row.name, `${label}_NAME`),
    mobile: nullableString(row.mobile, `${label}_MOBILE`),
    phoneNormalized: nullableString(row.phoneNormalized, `${label}_PHONE_NORMALIZED`),
    identityStatus: nullableString(row.identityStatus, `${label}_IDENTITY_STATUS`),
    studentPageIds: stringArray(row.studentPageIds, `${label}_STUDENT_PAGE_IDS`),
    billPageIds: stringArray(row.billPageIds, `${label}_BILL_PAGE_IDS`),
    contractPageIds: stringArray(row.contractPageIds, `${label}_CONTRACT_PAGE_IDS`),
  };
}

function parseStudent(value: unknown, label: string): NotionStudentSourceRecord {
  const row = objectValue(value, label);
  return {
    ...sourceBase(row, label),
    name: stringValue(row.name, `${label}_NAME`),
    birthDate: nullableString(row.birthDate, `${label}_BIRTH_DATE`),
    parentPageIds: stringArray(row.parentPageIds, `${label}_PARENT_PAGE_IDS`),
    subscriptionPageIds: stringArray(row.subscriptionPageIds, `${label}_SUBSCRIPTION_PAGE_IDS`),
  };
}

function parsePathProgram(value: unknown, label: string): NotionPathProgramSourceRecord {
  const row = objectValue(value, label);
  return {
    ...sourceBase(row, label),
    name: stringValue(row.name, `${label}_NAME`),
    rootPath: rootPathValue(row.rootPath, `${label}_ROOT_PATH`),
    active: booleanValue(row.active, `${label}_ACTIVE`),
  };
}

function parseLocation(value: unknown, label: string): NotionLocationSourceRecord {
  const row = objectValue(value, label);
  return {
    ...sourceBase(row, label),
    name: stringValue(row.name, `${label}_NAME`),
    code: nullableString(row.code, `${label}_CODE`),
    city: nullableString(row.city, `${label}_CITY`),
    address: nullableString(row.address, `${label}_ADDRESS`),
    status: nullableString(row.status, `${label}_STATUS`),
  };
}

function parseStudio(value: unknown, label: string): NotionStudioSourceRecord {
  const row = objectValue(value, label);
  return {
    ...sourceBase(row, label),
    name: stringValue(row.name, `${label}_NAME`),
    locationPageIds: stringArray(row.locationPageIds, `${label}_LOCATION_PAGE_IDS`),
    status: nullableString(row.status, `${label}_STATUS`),
  };
}

function parseRunningClass(value: unknown, label: string): NotionRunningClassSourceRecord {
  const row = objectValue(value, label);
  return {
    ...sourceBase(row, label),
    name: stringValue(row.name, `${label}_NAME`),
    classId: nullableString(row.classId, `${label}_CLASS_ID`),
    pathProgramPageIds: stringArray(row.pathProgramPageIds, `${label}_PATH_PROGRAM_PAGE_IDS`),
    dayLabels: stringArray(row.dayLabels, `${label}_DAY_LABELS`),
    startTime: numberValue(row.startTime, `${label}_START_TIME`),
    endTime: numberValue(row.endTime, `${label}_END_TIME`),
    capacity: nullableNumber(row.capacity, `${label}_CAPACITY`),
    locationPageIds: stringArray(row.locationPageIds, `${label}_LOCATION_PAGE_IDS`),
    studioPageIds: stringArray(row.studioPageIds, `${label}_STUDIO_PAGE_IDS`),
  };
}

function parseProductPlan(value: unknown, label: string): NotionProductPlanSourceRecord {
  const row = objectValue(value, label);
  return {
    ...sourceBase(row, label),
    name: stringValue(row.name, `${label}_NAME`),
    lengthWeeks: nullableNumber(row.lengthWeeks, `${label}_LENGTH_WEEKS`),
    sessionPerWeek: nullableNumber(row.sessionPerWeek, `${label}_SESSION_PER_WEEK`),
    sessionUnits: nullableNumber(row.sessionUnits, `${label}_SESSION_UNITS`),
    price: nullableNumber(row.price, `${label}_PRICE`),
  };
}

function parseBill(value: unknown, label: string): NotionBillSourceRecord {
  const row = objectValue(value, label);
  return {
    ...sourceBase(row, label),
    detail: stringValue(row.detail, `${label}_DETAIL`),
    parentPageIds: stringArray(row.parentPageIds, `${label}_PARENT_PAGE_IDS`),
    studentPageIds: stringArray(row.studentPageIds, `${label}_STUDENT_PAGE_IDS`),
    subscriptionPageIds: stringArray(row.subscriptionPageIds, `${label}_SUBSCRIPTION_PAGE_IDS`),
    productPlanPageIds: stringArray(row.productPlanPageIds, `${label}_PRODUCT_PLAN_PAGE_IDS`),
    revenue: nullableNumber(row.revenue, `${label}_REVENUE`),
    paymentDate: nullableString(row.paymentDate, `${label}_PAYMENT_DATE`),
    paymentMethod: nullableString(row.paymentMethod, `${label}_PAYMENT_METHOD`),
  };
}

function parseSubscription(value: unknown, label: string): NotionSubscriptionSourceRecord {
  const row = objectValue(value, label);
  return {
    ...sourceBase(row, label),
    name: stringValue(row.name, `${label}_NAME`),
    studentPageIds: stringArray(row.studentPageIds, `${label}_STUDENT_PAGE_IDS`),
    learningPathPageIds: stringArray(row.learningPathPageIds, `${label}_LEARNING_PATH_PAGE_IDS`),
    billPageIds: stringArray(row.billPageIds, `${label}_BILL_PAGE_IDS`),
    scheduleLabels: stringArray(row.scheduleLabels, `${label}_SCHEDULE_LABELS`),
    startTime: numberValue(row.startTime, `${label}_START_TIME`),
    endTime: numberValue(row.endTime, `${label}_END_TIME`),
    startDate: nullableString(row.startDate, `${label}_START_DATE`),
    endDate: nullableString(row.endDate, `${label}_END_DATE`),
    actionLabel: nullableString(row.actionLabel, `${label}_ACTION_LABEL`),
    remainingUnits: nullableNumber(row.remainingUnits, `${label}_REMAINING_UNITS`),
  };
}

function sourceBase(row: Record<string, unknown>, label: string) {
  return {
    pageId: stringValue(row.pageId, `${label}_PAGE_ID`),
    createdTime: nullableString(row.createdTime, `${label}_CREATED_TIME`),
    updatedTime: nullableString(row.updatedTime, `${label}_UPDATED_TIME`),
  };
}

function dataset<T>(value: unknown, label: string, parser: (row: unknown, label: string) => T): T[] {
  if (!Array.isArray(value)) invalid(label);
  return value.map((row, index) => parser(row, `${label}_${index}`));
}

function objectValue(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid(label);
  return value as Record<string, unknown>;
}

function stringValue(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) invalid(label);
  return value;
}

function nullableString(value: unknown, label: string): string | null {
  if (value === null) return null;
  return stringValue(value, label);
}

function stringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) invalid(label);
  return value.map((item, index) => stringValue(item, `${label}_${index}`));
}

function numberValue(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) invalid(label);
  return value;
}

function nullableNumber(value: unknown, label: string): number | null {
  if (value === null) return null;
  return numberValue(value, label);
}

function booleanValue(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") invalid(label);
  return value;
}

function rootPathValue(value: unknown, label: string): NotionRootPath | null {
  if (value === null) return null;
  if (value === "Little Piner") return null;
  if (value === "Little Piner Art" || value === "Little Piner Piano" || value === "Architect" || value === "PianoHouse") return value;
  invalid(label);
}

function invalid(label: string): never {
  throw new Error(`NOTION_WAVE1A_SNAPSHOT_${label}_INVALID`);
}
