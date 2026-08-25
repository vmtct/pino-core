import { normalizeParentContact } from "../modules/identity/domain/parent-user";

export type Wave1AAction = "CREATE" | "REUSE" | "DEFER" | "BLOCKED" | "CONFLICT";
export type Wave1AIssueSeverity = "INFO" | "WARNING" | "BLOCKER";
export type NotionRootPath = "Little Piner" | "Architect" | "PianoHouse";

export interface Wave1AIssue {
  code: string;
  severity: Wave1AIssueSeverity;
  detail: string;
}

export interface Wave1APlanItem {
  planKey: string;
  entityKind: string;
  sourceLegacyId: string;
  action: Wave1AAction;
  canonicalId: string | null;
  naturalKey: string;
  dependencies: readonly string[];
  issues: readonly Wave1AIssue[];
  payload: Readonly<Record<string, unknown>>;
}

export interface LegacyMappingSnapshot {
  sourceSystem: string;
  sourceScope: string;
  legacyId: string;
  entityKind: string;
  canonicalId: string;
}

export interface Wave1ATargetSnapshot {
  legacyMappings: readonly LegacyMappingSnapshot[];
}

interface NotionSourceBase {
  pageId: string;
  createdTime: string | null;
  updatedTime: string | null;
}

export interface NotionParentSourceRecord extends NotionSourceBase {
  name: string;
  mobile: string | null;
  phoneNormalized: string | null;
  identityStatus: string | null;
  studentPageIds: readonly string[];
  billPageIds: readonly string[];
  contractPageIds: readonly string[];
}

export interface NotionStudentSourceRecord extends NotionSourceBase {
  name: string;
  birthDate: string | null;
  parentPageIds: readonly string[];
  subscriptionPageIds: readonly string[];
}

export interface NotionPathProgramSourceRecord extends NotionSourceBase {
  name: string;
  rootPath: NotionRootPath;
  active: boolean;
}

export interface NotionLocationSourceRecord extends NotionSourceBase {
  name: string;
  code: string | null;
  city: string | null;
  address: string | null;
  status: string | null;
}

export interface NotionStudioSourceRecord extends NotionSourceBase {
  name: string;
  locationPageIds: readonly string[];
  status: string | null;
}

export interface NotionRunningClassSourceRecord extends NotionSourceBase {
  name: string;
  classId: string | null;
  pathProgramPageIds: readonly string[];
  dayLabels: readonly string[];
  startTime: number;
  endTime: number;
  capacity: number | null;
  locationPageIds: readonly string[];
  studioPageIds: readonly string[];
}

export interface NotionProductPlanSourceRecord extends NotionSourceBase {
  name: string;
  lengthWeeks: number | null;
  sessionPerWeek: number | null;
  sessionUnits: number | null;
  price: number | null;
}

export interface NotionBillSourceRecord extends NotionSourceBase {
  detail: string;
  parentPageIds: readonly string[];
  studentPageIds: readonly string[];
  subscriptionPageIds: readonly string[];
  productPlanPageIds: readonly string[];
  revenue: number | null;
  paymentDate: string | null;
  paymentMethod: string | null;
}

export interface NotionSubscriptionSourceRecord extends NotionSourceBase {
  name: string;
  studentPageIds: readonly string[];
  learningPathPageIds: readonly string[];
  billPageIds: readonly string[];
  scheduleLabels: readonly string[];
  startTime: number;
  endTime: number;
  startDate: string | null;
  endDate: string | null;
  actionLabel: string | null;
  remainingUnits: number | null;
}

export interface NotionWave1ASource {
  parents: readonly NotionParentSourceRecord[];
  students: readonly NotionStudentSourceRecord[];
  pathPrograms: readonly NotionPathProgramSourceRecord[];
  locations: readonly NotionLocationSourceRecord[];
  studios: readonly NotionStudioSourceRecord[];
  runningClasses: readonly NotionRunningClassSourceRecord[];
  productPlans: readonly NotionProductPlanSourceRecord[];
  bills: readonly NotionBillSourceRecord[];
  subscriptions: readonly NotionSubscriptionSourceRecord[];
}

export interface NotionWave1AInventory {
  sourceScope: string;
  asOfLocalDate: string;
  inventoryChecksum: string;
  counts: Readonly<Record<keyof NotionWave1ASource, number>>;
  source: NotionWave1ASource;
}

export interface NotionWave1APlan {
  sourceScope: string;
  asOfLocalDate: string;
  inventoryChecksum: string;
  items: readonly Wave1APlanItem[];
  summary: Readonly<Record<Wave1AAction, number>>;
  blockers: number;
}

const SOURCE_SYSTEM = "notion";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUID_COMPACT = /^[0-9a-f]{32}$/;

const ROOTS: Readonly<Record<NotionRootPath, { code: string; displayName: string }>> = {
  "Little Piner": { code: "little-piner", displayName: "Little Piner" },
  Architect: { code: "artchitect", displayName: "Artchitect" },
  PianoHouse: { code: "pianohouse", displayName: "PianoHouse" },
};

const DAY: Readonly<Record<string, number>> = {
  Monday: 1,
  "Thứ 2": 1,
  Tuesday: 2,
  "Thứ 3": 2,
  Wednesday: 3,
  "Thứ 4": 3,
  Thursday: 4,
  "Thứ 5": 4,
  Friday: 5,
  "Thứ 6": 5,
  Saturday: 6,
  "Thứ 7": 6,
  Sunday: 7,
  "Chủ Nhật": 7,
};

export async function inventoryNotionWave1A(
  sourceScope: string,
  asOfLocalDate: string,
  source: NotionWave1ASource,
): Promise<NotionWave1AInventory> {
  const scope = sourceScope.trim();
  if (!scope) throw new Error("NOTION_WAVE1A_SOURCE_SCOPE_REQUIRED");
  if (!validDate(asOfLocalDate)) throw new Error("NOTION_WAVE1A_AS_OF_DATE_INVALID");
  const normalized: NotionWave1ASource = {
    parents: normalizeDataset("parents", source.parents, normalizeParent),
    students: normalizeDataset("students", source.students, normalizeStudent),
    pathPrograms: normalizeDataset("pathPrograms", source.pathPrograms, normalizePathProgram),
    locations: normalizeDataset("locations", source.locations, normalizeLocation),
    studios: normalizeDataset("studios", source.studios, normalizeStudio),
    runningClasses: normalizeDataset("runningClasses", source.runningClasses, normalizeRunningClass),
    productPlans: normalizeDataset("productPlans", source.productPlans, normalizeProductPlan),
    bills: normalizeDataset("bills", source.bills, normalizeBill),
    subscriptions: normalizeDataset("subscriptions", source.subscriptions, normalizeSubscription),
  };
  assertCrossDatasetRelations(normalized);
  const counts = {
    parents: normalized.parents.length,
    students: normalized.students.length,
    pathPrograms: normalized.pathPrograms.length,
    locations: normalized.locations.length,
    studios: normalized.studios.length,
    runningClasses: normalized.runningClasses.length,
    productPlans: normalized.productPlans.length,
    bills: normalized.bills.length,
    subscriptions: normalized.subscriptions.length,
  } as const;
  return {
    sourceScope: scope,
    asOfLocalDate,
    inventoryChecksum: await checksumOf({ sourceScope: scope, asOfLocalDate, source: normalized }),
    counts,
    source: normalized,
  };
}

export function planNotionWave1A(inventory: NotionWave1AInventory, target: Wave1ATargetSnapshot): NotionWave1APlan {
  const mappings = new MappingIndex(target.legacyMappings, inventory.sourceScope);
  const source = inventory.source;
  const items: Wave1APlanItem[] = [];
  const parentPlans = new Map<string, Wave1APlanItem>();
  const studentPlans = new Map<string, Wave1APlanItem>();
  const pathRootPlans = new Map<NotionRootPath, Wave1APlanItem>();
  const studioPlans = new Map<string, Wave1APlanItem>();
  const runningClassPlans: Wave1APlanItem[] = [];

  for (const rootPath of distinct(source.pathPrograms.map((row) => row.rootPath))) {
    const root = ROOTS[rootPath];
    const mapping = mappings.find(`path-root:${root.code}`, "path_program");
    const item = basePlanItem({
      planKey: `path-root:${root.code}`,
      entityKind: "path_program",
      sourceLegacyId: `path-root:${root.code}`,
      naturalKey: root.code,
      mapping,
      payload: { code: root.code, displayName: root.displayName, status: "ACTIVE" },
    });
    items.push(item);
    pathRootPlans.set(rootPath, item);
  }

  for (const row of source.pathPrograms) {
    const root = ROOTS[row.rootPath];
    items.push({
      planKey: `path-variant:${row.pageId}`,
      entityKind: "catalog_source_variant",
      sourceLegacyId: row.pageId,
      action: "DEFER",
      canonicalId: null,
      naturalKey: row.name,
      dependencies: [`path-root:${root.code}`],
      issues: [issue("PATH_VARIANT_NOT_ROOT", "INFO", "Notion Path Program row is retained as source catalog provenance; the canonical Path is the umbrella root." )],
      payload: { name: row.name, rootPath: row.rootPath, active: row.active },
    });
  }

  for (const row of source.locations) {
    const code = row.code?.trim().toLowerCase() ?? "";
    const mapping = mappings.find(row.pageId, "center");
    const issues: Wave1AIssue[] = [];
    let action: Wave1AAction = mapping ? "REUSE" : "CREATE";
    if (!code) {
      action = "BLOCKED";
      issues.push(issue("LOCATION_CODE_REQUIRED", "BLOCKER", "Notion Location must have an explicit Code before it can become a canonical Center."));
    }
    items.push({
      planKey: `center:${row.pageId}`,
      entityKind: "center",
      sourceLegacyId: row.pageId,
      action,
      canonicalId: mapping?.canonicalId ?? null,
      naturalKey: code || row.name,
      dependencies: [],
      issues,
      payload: { centerKey: code || null, displayName: row.name, timeZone: "Asia/Ho_Chi_Minh", sourceCity: row.city, sourceAddress: row.address, sourceStatus: row.status },
    });
  }

  for (const row of source.studios) {
    const mapping = mappings.find(row.pageId, "learning_space");
    const issues: Wave1AIssue[] = [];
    const location = single(row.locationPageIds);
    let action: Wave1AAction = mapping ? "REUSE" : "BLOCKED";
    if (!location) issues.push(issue("STUDIO_LOCATION_REQUIRED", "BLOCKER", "Studio must resolve to exactly one Notion Location."));
    if (!mapping) issues.push(issue("LEARNING_SPACE_CAPACITY_REQUIRED", "BLOCKER", "Core Learning Space requires explicit optimal capacity; Studio source does not own that fact."));
    const item: Wave1APlanItem = {
      planKey: `learning-space:${row.pageId}`,
      entityKind: "learning_space",
      sourceLegacyId: row.pageId,
      action,
      canonicalId: mapping?.canonicalId ?? null,
      naturalKey: row.name,
      dependencies: location ? [`center:${location}`] : [],
      issues,
      payload: { displayName: row.name, sourceStatus: row.status, sourceLocationPageId: location },
    };
    items.push(item);
    studioPlans.set(row.pageId, item);
  }

  const duplicatePhones = duplicateParentPhones(source.parents);
  for (const row of source.parents) {
    const mapping = mappings.find(row.pageId, "parent_user");
    const candidate = isCanonicalParentCandidate(row);
    const issues: Wave1AIssue[] = [];
    let phone: string | null = null;
    let action: Wave1AAction = mapping ? "REUSE" : "CREATE";
    if (!candidate) {
      action = "DEFER";
      issues.push(issue("LEAD_NOT_CANONICAL_PARENT", "INFO", "Lead-only Parent rows stay in acquisition history until they have guardian/member/commercial evidence."));
    }
    if (row.identityStatus === "Merged") {
      action = "DEFER";
      issues.push(issue("MERGED_PARENT_DEFERRED", "WARNING", "Merged source identity requires explicit survivor resolution; no canonical Parent is created from this row."));
    }
    const rawPhone = row.phoneNormalized || row.mobile;
    if (candidate && rawPhone) {
      try {
        phone = normalizeParentContact("PHONE", rawPhone);
      } catch {
        action = "BLOCKED";
        issues.push(issue("PARENT_PHONE_INVALID", "BLOCKER", "Source phone is present but cannot be normalized as a valid VN phone number."));
      }
    } else if (candidate && !rawPhone) {
      issues.push(issue("PARENT_PHONE_MISSING", "WARNING", "Canonical Parent can be created, but member authentication will not work until a contact identifier is added."));
    }
    if (phone && duplicatePhones.has(phone)) {
      action = "CONFLICT";
      issues.push(issue("PARENT_PHONE_DUPLICATE", "BLOCKER", `Multiple Notion Parent rows resolve to ${phone}.`));
    }
    const item: Wave1APlanItem = {
      planKey: `parent:${row.pageId}`,
      entityKind: "parent_user",
      sourceLegacyId: row.pageId,
      action,
      canonicalId: mapping?.canonicalId ?? null,
      naturalKey: phone ?? row.pageId,
      dependencies: [],
      issues,
      payload: { displayName: row.name, status: row.identityStatus === "Inactive" ? "INACTIVE" : "ACTIVE", normalizedPhone: phone, sourceIdentityStatus: row.identityStatus },
    };
    items.push(item);
    parentPlans.set(row.pageId, item);
  }

  for (const row of source.students) {
    const mapping = mappings.find(row.pageId, "student_profile");
    const issues: Wave1AIssue[] = [];
    let action: Wave1AAction = mapping ? "REUSE" : "CREATE";
    const birth = row.birthDate ? parseBirthDate(row.birthDate, inventory.asOfLocalDate) : null;
    if (!birth) {
      action = "BLOCKED";
      issues.push(issue("STUDENT_BIRTH_DATE_REQUIRED", "BLOCKER", "Core Student Profile requires at least birth year and month; age is not used to fabricate a DOB."));
    }
    const item: Wave1APlanItem = {
      planKey: `student:${row.pageId}`,
      entityKind: "student_profile",
      sourceLegacyId: row.pageId,
      action,
      canonicalId: mapping?.canonicalId ?? null,
      naturalKey: row.pageId,
      dependencies: [],
      issues,
      payload: { displayName: row.name, ...(birth ?? {}), status: "ACTIVE" },
    };
    items.push(item);
    studentPlans.set(row.pageId, item);
  }

  for (const student of source.students) {
    for (const parentId of student.parentPageIds) {
      const parentPlan = parentPlans.get(parentId);
      const studentPlan = studentPlans.get(student.pageId)!;
      const relationLegacyId = `${student.pageId}:${parentId}`;
      const mapping = mappings.find(relationLegacyId, "guardian_relationship", "guardian");
      const issues: Wave1AIssue[] = [issue("PRIMARY_GUARDIAN_NOT_INFERRED", "INFO", "Notion relation proves guardianship but not primary-guardian authority; migration keeps isPrimaryGuardian=false." )];
      let action: Wave1AAction = mapping ? "REUSE" : "CREATE";
      if (!parentPlan || parentPlan.action === "DEFER" || parentPlan.action === "BLOCKED" || parentPlan.action === "CONFLICT") {
        action = "BLOCKED";
        issues.push(issue("GUARDIAN_PARENT_UNRESOLVED", "BLOCKER", "Guardian relationship cannot be created until the related Parent resolves canonically."));
      }
      if (studentPlan.action === "BLOCKED" || studentPlan.action === "CONFLICT") {
        action = "BLOCKED";
        issues.push(issue("GUARDIAN_STUDENT_UNRESOLVED", "BLOCKER", "Guardian relationship cannot be created until the related Student resolves canonically."));
      }
      items.push({
        planKey: `guardian:${relationLegacyId}`,
        entityKind: "guardian_relationship",
        sourceLegacyId: relationLegacyId,
        action,
        canonicalId: mapping?.canonicalId ?? null,
        naturalKey: relationLegacyId,
        dependencies: [`student:${student.pageId}`, `parent:${parentId}`],
        issues,
        payload: { relationshipType: "PARENT", isPrimaryGuardian: false, effectiveFrom: student.createdTime },
      });
    }
  }

  for (const row of source.runningClasses) {
    const pathSourceId = single(row.pathProgramPageIds);
    const pathSource = pathSourceId ? source.pathPrograms.find((candidate) => candidate.pageId === pathSourceId) : undefined;
    const studioId = single(row.studioPageIds);
    const studioPlan = studioId ? studioPlans.get(studioId) : undefined;
    const weekdays = row.dayLabels.map((label) => DAY[label] ?? 0);
    const timeStart = toClock(row.startTime);
    const timeEnd = toClock(row.endTime);
    for (const weekdayIso of weekdays.length ? weekdays : [0]) {
      const derivedLegacyId = `${row.pageId}#weekday:${weekdayIso}`;
      const mapping = mappings.find(derivedLegacyId, "running_class", "running-class");
      const issues: Wave1AIssue[] = [];
      let action: Wave1AAction = mapping ? "REUSE" : "CREATE";
      if (!pathSourceId || !pathSource) {
        action = "BLOCKED";
        issues.push(issue("RUNNING_CLASS_PATH_REQUIRED", "BLOCKER", "Running Class must resolve to exactly one Notion Path Program."));
      }
      if (!studioId || !studioPlan || studioPlan.action === "BLOCKED" || studioPlan.action === "CONFLICT") {
        action = "BLOCKED";
        issues.push(issue("RUNNING_CLASS_SPACE_UNRESOLVED", "BLOCKER", "Running Class cannot be created until its Learning Space resolves."));
      }
      if (!weekdayIso) {
        action = "BLOCKED";
        issues.push(issue("RUNNING_CLASS_WEEKDAY_INVALID", "BLOCKER", "Running Class contains an unsupported or missing day label."));
      }
      if (!timeStart || !timeEnd || timeEnd <= timeStart) {
        action = "BLOCKED";
        issues.push(issue("RUNNING_CLASS_TIME_INVALID", "BLOCKER", "Running Class start/end time is invalid."));
      }
      if (!Number.isInteger(row.capacity) || row.capacity === null || row.capacity <= 0) {
        action = "BLOCKED";
        issues.push(issue("RUNNING_CLASS_CAPACITY_REQUIRED", "BLOCKER", "Running Class Capacity must be a positive integer."));
      } else if (!mapping) {
        action = "BLOCKED";
        issues.push(issue("RUNNING_CLASS_CAPACITY_SEMANTICS_REQUIRED", "BLOCKER", "Notion has one Capacity value while Core distinguishes optimal and hard capacity; migration requires an explicit interpretation before create."));
      }
      const root = pathSource ? ROOTS[pathSource.rootPath] : null;
      const plan: Wave1APlanItem = {
        planKey: `running-class:${derivedLegacyId}`,
        entityKind: "running_class",
        sourceLegacyId: derivedLegacyId,
        action,
        canonicalId: mapping?.canonicalId ?? null,
        naturalKey: `${root?.code ?? "unknown"}|${weekdayIso}|${timeStart ?? "?"}-${timeEnd ?? "?"}|${row.name}`,
        dependencies: [root ? `path-root:${root.code}` : "path-root:unresolved", studioId ? `learning-space:${studioId}` : "learning-space:unresolved"],
        issues,
        payload: { operationalName: row.name, weekdayIso, windowStartsLocal: timeStart, windowEndsLocal: timeEnd, sourceCapacity: row.capacity, deliveryTopology: "FIXED_COHORT", sourceClassId: row.classId },
      };
      items.push(plan);
      runningClassPlans.push(plan);
    }
  }

  for (const bill of source.bills) {
    items.push({
      planKey: `bill:${bill.pageId}`,
      entityKind: "billing_source_record",
      sourceLegacyId: bill.pageId,
      action: "DEFER",
      canonicalId: null,
      naturalKey: bill.detail || bill.pageId,
      dependencies: [],
      issues: [issue("BILLING_DOMAIN_DEFERRED", "INFO", "Bills remain immutable source evidence in Wave 1A because Core does not yet own payment/invoice accounting." )],
      payload: { revenue: bill.revenue, paymentDate: bill.paymentDate, paymentMethod: bill.paymentMethod, productPlanPageIds: bill.productPlanPageIds },
    });
  }

  const productPlans = new Map(source.productPlans.map((row) => [row.pageId, row]));
  const bills = new Map(source.bills.map((row) => [row.pageId, row]));
  const pathPrograms = new Map(source.pathPrograms.map((row) => [row.pageId, row]));

  for (const row of source.subscriptions) {
    const isHistorical = isHistoricalSubscription(row, inventory.asOfLocalDate);
    const mapping = mappings.find(row.pageId, "subscription");
    const issues: Wave1AIssue[] = [];
    let action: Wave1AAction = mapping ? "REUSE" : "CREATE";
    if (isHistorical) {
      action = "DEFER";
      issues.push(issue("HISTORICAL_SUBSCRIPTION_DEFERRED", "INFO", "Wave 1A migrates current operational entitlement; ended legacy agreements remain source history."));
    }
    const studentId = single(row.studentPageIds);
    const pathSourceId = single(row.learningPathPageIds);
    const pathSource = pathSourceId ? pathPrograms.get(pathSourceId) : undefined;
    if (!isHistorical && !studentId) {
      action = "BLOCKED";
      issues.push(issue("SUBSCRIPTION_STUDENT_REQUIRED", "BLOCKER", "Current Subscription must resolve to exactly one Student."));
    }
    if (!isHistorical && (!pathSourceId || !pathSource)) {
      action = "BLOCKED";
      issues.push(issue("SUBSCRIPTION_PATH_REQUIRED", "BLOCKER", "Current Subscription must resolve to exactly one Notion Path Program/root Path."));
    }
    const billId = single(row.billPageIds);
    const bill = billId ? bills.get(billId) : undefined;
    const productPlanId = bill ? single(bill.productPlanPageIds) : null;
    const productPlan = productPlanId ? productPlans.get(productPlanId) : undefined;
    const scheduleWeekdays = row.scheduleLabels.map((label) => DAY[label] ?? 0);
    const commercialCadence = productPlan?.sessionPerWeek ?? null;
    if (!isHistorical && (!Number.isInteger(commercialCadence) || commercialCadence === null || commercialCadence <= 0)) {
      action = "BLOCKED";
      issues.push(issue("SUBSCRIPTION_COMMERCIAL_CADENCE_REQUIRED", "BLOCKER", "Product Plan Session/Week is required as commercial cadence authority."));
    }
    if (!isHistorical && commercialCadence !== null && scheduleWeekdays.length !== commercialCadence) {
      action = "CONFLICT";
      issues.push(issue("SUBSCRIPTION_CADENCE_MISMATCH", "BLOCKER", `Operational schedule has ${scheduleWeekdays.length} weekday(s) but Product Plan commits ${commercialCadence}.`));
    }
    if (!isHistorical && (!Number.isInteger(row.remainingUnits) || row.remainingUnits === null || row.remainingUnits < 0)) {
      action = "BLOCKED";
      issues.push(issue("SUBSCRIPTION_REMAINING_UNITS_REQUIRED", "BLOCKER", "Cutover Subscription requires an explicit non-negative remaining-unit balance; history is not fabricated from dates."));
    }
    const root = pathSource ? ROOTS[pathSource.rootPath] : null;
    const subscriptionPlan: Wave1APlanItem = {
      planKey: `subscription:${row.pageId}`,
      entityKind: "subscription",
      sourceLegacyId: row.pageId,
      action,
      canonicalId: mapping?.canonicalId ?? null,
      naturalKey: row.pageId,
      dependencies: [studentId ? `student:${studentId}` : "student:unresolved", root ? `path-root:${root.code}` : "path-root:unresolved"],
      issues,
      payload: {
        lifecycle: "DRAFT",
        serviceStartsOn: inventory.asOfLocalDate,
        weeklySessionCommitment: commercialCadence,
        cutoverPurchasedUnits: row.remainingUnits,
        commercialReference: billId ? `notion-bill:${billId}` : `notion-subscription:${row.pageId}`,
        sourceStartDate: row.startDate,
        sourceEndDate: row.endDate,
        sourceAction: row.actionLabel,
      },
    };
    items.push(subscriptionPlan);

    if (isHistorical) continue;
    const timeStart = toClock(row.startTime);
    const timeEnd = toClock(row.endTime);
    for (const weekdayIso of scheduleWeekdays) {
      const matching = runningClassPlans.filter((candidate) => {
        const payload = candidate.payload;
        return payload.weekdayIso === weekdayIso && payload.windowStartsLocal === timeStart && payload.windowEndsLocal === timeEnd && candidate.naturalKey.startsWith(`${root?.code ?? "unknown"}|`);
      });
      const relationLegacyId = `${row.pageId}#weekday:${weekdayIso}`;
      const enrollmentMapping = mappings.find(relationLegacyId, "enrollment", "enrollment");
      const enrollmentIssues: Wave1AIssue[] = [];
      let enrollmentAction: Wave1AAction = enrollmentMapping ? "REUSE" : "CREATE";
      if (subscriptionPlan.action === "BLOCKED" || subscriptionPlan.action === "CONFLICT") {
        enrollmentAction = "BLOCKED";
        enrollmentIssues.push(issue("ENROLLMENT_SUBSCRIPTION_UNRESOLVED", "BLOCKER", "Enrollment waits for a conflict-free cutover Subscription."));
      }
      if (matching.length === 0) {
        enrollmentAction = "BLOCKED";
        enrollmentIssues.push(issue("ENROLLMENT_RUNNING_CLASS_NOT_FOUND", "BLOCKER", "No Running Class matches Path, weekday, and time."));
      } else if (matching.length > 1) {
        enrollmentAction = "CONFLICT";
        enrollmentIssues.push(issue("ENROLLMENT_RUNNING_CLASS_AMBIGUOUS", "BLOCKER", "More than one Running Class matches Path, weekday, and time; Studio cannot be guessed."));
      } else if (matching[0]!.action === "BLOCKED" || matching[0]!.action === "CONFLICT") {
        enrollmentAction = "BLOCKED";
        enrollmentIssues.push(issue("ENROLLMENT_RUNNING_CLASS_UNRESOLVED", "BLOCKER", "Matched Running Class is not yet safe to create/reuse."));
      }
      items.push({
        planKey: `enrollment:${relationLegacyId}`,
        entityKind: "enrollment",
        sourceLegacyId: relationLegacyId,
        action: enrollmentAction,
        canonicalId: enrollmentMapping?.canonicalId ?? null,
        naturalKey: relationLegacyId,
        dependencies: [`subscription:${row.pageId}`, ...(matching.length === 1 ? [matching[0]!.planKey] : [])],
        issues: enrollmentIssues,
        payload: { effectiveFromLocalDate: inventory.asOfLocalDate, weekdayIso, plannedEntryLocalTime: null, plannedDurationMinutes: null },
      });
    }

    items.push({
      planKey: `house-membership:${studentId ?? row.pageId}`,
      entityKind: "house_membership",
      sourceLegacyId: studentId ?? row.pageId,
      action: "DEFER",
      canonicalId: null,
      naturalKey: studentId ?? row.pageId,
      dependencies: studentId ? [`student:${studentId}`] : [],
      issues: [issue("HOUSE_MEMBERSHIP_ATTENDANCE_PROVENANCE_REQUIRED", "BLOCKER", "Core House Membership requires qualifying Attendance provenance; Wave 1A does not fabricate an Attendance row." )],
      payload: { sourceSubscriptionPageId: row.pageId },
    });
  }

  const summary: Record<Wave1AAction, number> = { CREATE: 0, REUSE: 0, DEFER: 0, BLOCKED: 0, CONFLICT: 0 };
  for (const item of items) summary[item.action] += 1;
  return {
    sourceScope: inventory.sourceScope,
    asOfLocalDate: inventory.asOfLocalDate,
    inventoryChecksum: inventory.inventoryChecksum,
    items: items.sort((a, b) => a.planKey.localeCompare(b.planKey)),
    summary,
    blockers: summary.BLOCKED + summary.CONFLICT,
  };
}

export function dryRunNotionWave1A(plan: NotionWave1APlan): NotionWave1APlan {
  return structuredClone(plan);
}

class MappingIndex {
  private readonly mappings: readonly LegacyMappingSnapshot[];
  constructor(mappings: readonly LegacyMappingSnapshot[], private readonly sourceScope: string) {
    this.mappings = mappings;
  }
  find(legacyId: string, entityKind: string, scopeSuffix: string | null = null): LegacyMappingSnapshot | null {
    const scope = scopeSuffix ? `${this.sourceScope}/${scopeSuffix}` : this.sourceScope;
    const matches = this.mappings.filter((mapping) => mapping.sourceSystem === SOURCE_SYSTEM && mapping.sourceScope === scope && mapping.legacyId === legacyId);
    if (matches.length > 1) throw new Error("NOTION_WAVE1A_MAPPING_DUPLICATE");
    const mapping = matches[0] ?? null;
    if (mapping && mapping.entityKind !== entityKind) throw new Error("NOTION_WAVE1A_MAPPING_KIND_CONFLICT");
    return mapping;
  }
}

function basePlanItem(input: { planKey: string; entityKind: string; sourceLegacyId: string; naturalKey: string; mapping: LegacyMappingSnapshot | null; payload: Readonly<Record<string, unknown>> }): Wave1APlanItem {
  return { planKey: input.planKey, entityKind: input.entityKind, sourceLegacyId: input.sourceLegacyId, action: input.mapping ? "REUSE" : "CREATE", canonicalId: input.mapping?.canonicalId ?? null, naturalKey: input.naturalKey, dependencies: [], issues: [], payload: input.payload };
}

function normalizeDataset<T extends NotionSourceBase>(name: string, rows: readonly T[], normalize: (row: T) => T): T[] {
  const result = rows.map(normalize).sort((a, b) => a.pageId.localeCompare(b.pageId));
  const seen = new Set<string>();
  for (const row of result) {
    if (seen.has(row.pageId)) throw new Error(`NOTION_WAVE1A_DUPLICATE_${name.toUpperCase()}`);
    seen.add(row.pageId);
  }
  return result;
}

function normalizeBase<T extends NotionSourceBase>(row: T): T {
  return { ...row, pageId: notionPageId(row.pageId), createdTime: nullableText(row.createdTime), updatedTime: nullableText(row.updatedTime) };
}

function normalizeParent(row: NotionParentSourceRecord): NotionParentSourceRecord {
  const base = normalizeBase(row);
  return { ...base, name: requiredText(row.name, "PARENT_NAME"), mobile: nullableText(row.mobile), phoneNormalized: nullableText(row.phoneNormalized), identityStatus: nullableText(row.identityStatus), studentPageIds: relationIds(row.studentPageIds), billPageIds: relationIds(row.billPageIds), contractPageIds: relationIds(row.contractPageIds) };
}
function normalizeStudent(row: NotionStudentSourceRecord): NotionStudentSourceRecord {
  const base = normalizeBase(row);
  return { ...base, name: requiredText(row.name, "STUDENT_NAME"), birthDate: nullableDate(row.birthDate), parentPageIds: relationIds(row.parentPageIds), subscriptionPageIds: relationIds(row.subscriptionPageIds) };
}
function normalizePathProgram(row: NotionPathProgramSourceRecord): NotionPathProgramSourceRecord {
  const base = normalizeBase(row);
  if (!(row.rootPath in ROOTS)) throw new Error("NOTION_WAVE1A_PATH_ROOT_INVALID");
  return { ...base, name: requiredText(row.name, "PATH_NAME"), rootPath: row.rootPath, active: Boolean(row.active) };
}
function normalizeLocation(row: NotionLocationSourceRecord): NotionLocationSourceRecord {
  const base = normalizeBase(row);
  return { ...base, name: requiredText(row.name, "LOCATION_NAME"), code: nullableText(row.code), city: nullableText(row.city), address: nullableText(row.address), status: nullableText(row.status) };
}
function normalizeStudio(row: NotionStudioSourceRecord): NotionStudioSourceRecord {
  const base = normalizeBase(row);
  return { ...base, name: requiredText(row.name, "STUDIO_NAME"), locationPageIds: relationIds(row.locationPageIds), status: nullableText(row.status) };
}
function normalizeRunningClass(row: NotionRunningClassSourceRecord): NotionRunningClassSourceRecord {
  const base = normalizeBase(row);
  return { ...base, name: requiredText(row.name, "RUNNING_CLASS_NAME"), classId: nullableText(row.classId), pathProgramPageIds: relationIds(row.pathProgramPageIds), dayLabels: distinct(row.dayLabels.map((value) => requiredText(value, "RUNNING_CLASS_DAY"))), locationPageIds: relationIds(row.locationPageIds), studioPageIds: relationIds(row.studioPageIds), startTime: row.startTime, endTime: row.endTime, capacity: row.capacity };
}
function normalizeProductPlan(row: NotionProductPlanSourceRecord): NotionProductPlanSourceRecord {
  const base = normalizeBase(row);
  return { ...base, name: requiredText(row.name, "PRODUCT_PLAN_NAME"), lengthWeeks: nullableNumber(row.lengthWeeks), sessionPerWeek: nullableNumber(row.sessionPerWeek), sessionUnits: nullableNumber(row.sessionUnits), price: nullableNumber(row.price) };
}
function normalizeBill(row: NotionBillSourceRecord): NotionBillSourceRecord {
  const base = normalizeBase(row);
  return { ...base, detail: requiredText(row.detail, "BILL_DETAIL"), parentPageIds: relationIds(row.parentPageIds), studentPageIds: relationIds(row.studentPageIds), subscriptionPageIds: relationIds(row.subscriptionPageIds), productPlanPageIds: relationIds(row.productPlanPageIds), revenue: nullableNumber(row.revenue), paymentDate: nullableDate(row.paymentDate), paymentMethod: nullableText(row.paymentMethod) };
}
function normalizeSubscription(row: NotionSubscriptionSourceRecord): NotionSubscriptionSourceRecord {
  const base = normalizeBase(row);
  return { ...base, name: requiredText(row.name, "SUBSCRIPTION_NAME"), studentPageIds: relationIds(row.studentPageIds), learningPathPageIds: relationIds(row.learningPathPageIds), billPageIds: relationIds(row.billPageIds), scheduleLabels: distinct(row.scheduleLabels.map((value) => requiredText(value, "SUBSCRIPTION_SCHEDULE"))), startDate: nullableDate(row.startDate), endDate: nullableDate(row.endDate), actionLabel: nullableText(row.actionLabel), remainingUnits: nullableNumber(row.remainingUnits), startTime: row.startTime, endTime: row.endTime };
}

function assertCrossDatasetRelations(source: NotionWave1ASource): void {
  const ids = {
    parents: new Set(source.parents.map((row) => row.pageId)),
    students: new Set(source.students.map((row) => row.pageId)),
    pathPrograms: new Set(source.pathPrograms.map((row) => row.pageId)),
    locations: new Set(source.locations.map((row) => row.pageId)),
    studios: new Set(source.studios.map((row) => row.pageId)),
    productPlans: new Set(source.productPlans.map((row) => row.pageId)),
    bills: new Set(source.bills.map((row) => row.pageId)),
    subscriptions: new Set(source.subscriptions.map((row) => row.pageId)),
  };
  for (const row of source.students) for (const id of row.parentPageIds) if (!ids.parents.has(id)) throw new Error("NOTION_WAVE1A_STUDENT_PARENT_MISSING");
  for (const row of source.studios) for (const id of row.locationPageIds) if (!ids.locations.has(id)) throw new Error("NOTION_WAVE1A_STUDIO_LOCATION_MISSING");
  for (const row of source.runningClasses) {
    for (const id of row.pathProgramPageIds) if (!ids.pathPrograms.has(id)) throw new Error("NOTION_WAVE1A_CLASS_PATH_MISSING");
    for (const id of row.locationPageIds) if (!ids.locations.has(id)) throw new Error("NOTION_WAVE1A_CLASS_LOCATION_MISSING");
    for (const id of row.studioPageIds) if (!ids.studios.has(id)) throw new Error("NOTION_WAVE1A_CLASS_STUDIO_MISSING");
  }
  for (const row of source.bills) {
    for (const id of row.productPlanPageIds) if (!ids.productPlans.has(id)) throw new Error("NOTION_WAVE1A_BILL_PRODUCT_PLAN_MISSING");
    for (const id of row.subscriptionPageIds) if (!ids.subscriptions.has(id)) throw new Error("NOTION_WAVE1A_BILL_SUBSCRIPTION_MISSING");
  }
  for (const row of source.subscriptions) {
    for (const id of row.studentPageIds) if (!ids.students.has(id)) throw new Error("NOTION_WAVE1A_SUBSCRIPTION_STUDENT_MISSING");
    for (const id of row.learningPathPageIds) if (!ids.pathPrograms.has(id)) throw new Error("NOTION_WAVE1A_SUBSCRIPTION_PATH_MISSING");
    for (const id of row.billPageIds) if (!ids.bills.has(id)) throw new Error("NOTION_WAVE1A_SUBSCRIPTION_BILL_MISSING");
  }
}

function isCanonicalParentCandidate(row: NotionParentSourceRecord): boolean {
  return row.identityStatus === "Member" || row.studentPageIds.length > 0 || row.billPageIds.length > 0 || row.contractPageIds.length > 0;
}

function duplicateParentPhones(rows: readonly NotionParentSourceRecord[]): Set<string> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!isCanonicalParentCandidate(row) || row.identityStatus === "Merged") continue;
    const raw = row.phoneNormalized || row.mobile;
    if (!raw) continue;
    try {
      const normalized = normalizeParentContact("PHONE", raw);
      counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
    } catch {
      continue;
    }
  }
  return new Set([...counts.entries()].filter(([, count]) => count > 1).map(([phone]) => phone));
}

function isHistoricalSubscription(row: NotionSubscriptionSourceRecord, asOfLocalDate: string): boolean {
  if (row.actionLabel === "Attrition" || row.actionLabel === "Success") return true;
  return row.endDate !== null && row.endDate < asOfLocalDate;
}

function parseBirthDate(value: string, asOfLocalDate: string): Readonly<Record<string, unknown>> | null {
  if (!validDate(value) || value > asOfLocalDate) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  return { birthYear: year, birthMonth: month, birthDay: day, birthPrecision: "FULL_DATE" };
}

function relationIds(values: readonly string[]): string[] {
  return distinct(values.map(notionPageId));
}

function notionPageId(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (UUID.test(trimmed)) return trimmed;
  if (UUID_COMPACT.test(trimmed)) return hyphenateUuid(trimmed);
  const match = trimmed.match(/([0-9a-f]{32})(?:\?|$)/);
  if (match?.[1]) return hyphenateUuid(match[1]);
  throw new Error("NOTION_WAVE1A_PAGE_ID_INVALID");
}

function hyphenateUuid(value: string): string {
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

function toClock(value: number): string | null {
  if (!Number.isInteger(value) || value < 0 || value > 2359) return null;
  const hour = Math.floor(value / 100), minute = value % 100;
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function validDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().startsWith(value);
}

function nullableDate(value: string | null): string | null {
  const normalized = nullableText(value);
  if (normalized === null) return null;
  if (!validDate(normalized)) throw new Error("NOTION_WAVE1A_DATE_INVALID");
  return normalized;
}

function nullableText(value: string | null): string | null {
  if (value === null) return null;
  const normalized = value.trim();
  return normalized || null;
}

function requiredText(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error(`NOTION_WAVE1A_${field}_REQUIRED`);
  return normalized;
}

function nullableNumber(value: number | null): number | null {
  return value === null || Number.isNaN(value) ? null : value;
}

function single(values: readonly string[]): string | null {
  return values.length === 1 ? values[0]! : null;
}

function distinct<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function issue(code: string, severity: Wave1AIssueSeverity, detail: string): Wave1AIssue {
  return { code, severity, detail };
}

async function checksumOf(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stableJson(value)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
