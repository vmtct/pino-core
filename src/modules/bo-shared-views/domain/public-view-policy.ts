/**
 * PAP-886: registry for public BO table-view metadata.
 * Modules not explicitly registered here are NOT authorized for public view
 * persistence. Extend it with the audited Team OS domain adapter for each module.
 */
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

const MODULE_FIELDS = {
  "students": { readPermission: "student.profile.view", columns: ["id", "name", "birth", "paths", "learning", "member", "attention"] },
  "classes": { readPermission: "delivery.schedule.view", columns: ["id", "class", "program", "pattern", "capacity", "status"] },
  // PAP-1033: organization-wide Subscription View metadata; the route requires an explicit GLOBAL read grant.
  // These are display/selection fields only, never entity values or a replacement for Core query authorization.
  "subscriptions": { readPermission: "membership.subscription.view", columns: ["id", "pathDisplayName", "pathProgramId", "studentDisplayName", "lifecycle", "weeklyCommitment", "serviceStartsOn", "contractualEndsOn", "effectiveAvailableUnits", "finalAmountMinor"] },
  "staff": { readPermission: "staff.record.view", columns: ["id", "name", "status", "center", "role", "email", "start", "tags"] },
  "training-library": { readPermission: "workforce.training.view", columns: ["id", "name", "code", "role", "status", "level", "tags", "updatedAt"] },
  "training-register": { readPermission: "workforce.training.view", columns: ["id", "staff", "training", "status", "completedAt", "registeredAt"] },
  "audit": { readPermission: "access.audit.view", columns: ["id", "actor", "action", "entity", "status", "createdAt"] },
  "world": { readPermission: "pinoria.world.view", columns: ["id", "name", "code", "status", "version", "updatedAt"] },
  "effects": { readPermission: "pinoria.effect.catalog.view", columns: ["id", "name", "code", "status", "rarity", "version"] },
  "web-cms": { readPermission: "content.web.view", columns: ["id", "name", "site", "locale", "status", "version", "updatedAt"] },
} as const;

export type PublicViewModuleKey = keyof typeof MODULE_FIELDS;
export function publicViewModulePolicy(moduleKey: string): {
  readPermission: string; allowedColumns: readonly string[];
} {
  const entry = Object.prototype.hasOwnProperty.call(MODULE_FIELDS, moduleKey)
    ? MODULE_FIELDS[moduleKey as PublicViewModuleKey] : undefined;
  if (!entry) invalid("Unsupported BO module");
  return { readPermission: entry.readPermission, allowedColumns: [...entry.columns] };
}
export type PublicViewFilter = { field: string; operator: string; value?: unknown; end?: unknown };
export type PublicViewConfig = {
  search: string;
  sort: { field: string; direction: "asc" | "desc" } | null;
  filters: PublicViewFilter[];
  logic: "and" | "or";
  groupBy: string | null;
  hideEmptyGroups: boolean;
  columns: { order: string[]; visible: string[]; frozenThrough?: string | null };
};
// PAP-1107: protected display Identity, independent of the legacy record-id key.
// Keep this declaration with the module field allowlist; clients cannot supply it.
const MODULE_IDENTITY = {
  students: "name", classes: "class", subscriptions: "pathDisplayName", staff: "name", "training-library": "name",
  "training-register": "staff", audit: "actor", world: "name", effects: "name", "web-cms": "name",
} as const satisfies { [K in PublicViewModuleKey]: (typeof MODULE_FIELDS)[K]["columns"][number] };
const OPERATORS = new Set(["contains","not_contains","is","is_not","empty","not_empty",
  "equals","gt","gte","lt","lte","between","before","after","on"]);
const VALID_KEY = /^[a-zA-Z][a-zA-Z0-9_.:-]{0,95}$/;
function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 });
}
export function validViewName(input: unknown): string {
  if (typeof input !== "string" || !input.trim() || input.trim().length > 80 || [...input].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) invalid("Invalid public view name");
  return input.trim();
}
export function validViewId(input: unknown): string {
  if (typeof input !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input)) invalid("Invalid public view ID");
  return input;
}
export function validVersion(input: unknown): number {
  if (typeof input !== "number" || !Number.isSafeInteger(input) || input < 1) invalid("Invalid expected view version");
  return input;
}
function validValue(value: unknown): boolean {
  return value === null || typeof value === "boolean" ||
    typeof value === "number" && Number.isFinite(value) ||
    typeof value === "string" && value.length <= 500 ||
    Array.isArray(value) && value.length <= 120 && value.every(v=>typeof v === "string" && v.length <= 500);
}
export function validViewConfig(input: unknown, moduleKey: string): PublicViewConfig {
  const allowed = new Set(publicViewModulePolicy(moduleKey).allowedColumns);
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid("Invalid view configuration");
  const v = input as Record<string,unknown>;
  if (Object.keys(v).some(k=>!["search","sort","filters","logic","groupBy","hideEmptyGroups","columns"].includes(k))) invalid("Unknown view configuration property");
  if (typeof v.search !== "string" || v.search.length > 500 ||
    (v.logic !== "and" && v.logic !== "or") || typeof v.hideEmptyGroups !== "boolean" ||
    (v.groupBy !== null && (typeof v.groupBy !== "string" || !allowed.has(v.groupBy)))) invalid("Invalid view configuration");
  const sort = v.sort as Record<string,unknown> | null;
  if (sort !== null && (!sort || typeof sort !== "object" ||
    typeof sort.field !== "string" || !allowed.has(sort.field) ||
    (sort.direction !== "asc" && sort.direction !== "desc"))) invalid("Invalid view sort");
  if (!Array.isArray(v.filters) || v.filters.length > 40) invalid("Too many view filters");
  const filters = v.filters.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) invalid("Invalid filter");
    const f = item as Record<string,unknown>;
    if (Object.keys(f).some(k=>!["field","operator","value","end"].includes(k)) ||
      typeof f.field !== "string" || !allowed.has(f.field) ||
      typeof f.operator !== "string" || !OPERATORS.has(f.operator) ||
      ("value" in f && !validValue(f.value)) || ("end" in f && !validValue(f.end))) invalid("Invalid filter");
    return { ...f } as PublicViewFilter;
  });
  const columns = v.columns as Record<string,unknown>;
  if (!columns || typeof columns !== "object" || !Array.isArray(columns.order) || !Array.isArray(columns.visible) ||
      columns.order.length > 120 || columns.visible.length > 120 ||
      columns.order.some(k=>typeof k !== "string" || !VALID_KEY.test(k) || !allowed.has(k)) ||
      columns.visible.some(k=>typeof k !== "string" || !VALID_KEY.test(k) || !allowed.has(k)) ||
      new Set(columns.order).size !== columns.order.length ||
      new Set(columns.visible).size !== columns.visible.length ||
      (columns.visible as string[]).some(k=>!(columns.order as string[]).includes(k))) invalid("Invalid visible columns");
  const hasFreeze = Object.prototype.hasOwnProperty.call(columns, "frozenThrough");
  const frozenThrough = columns.frozenThrough;
  if (hasFreeze && frozenThrough !== null) {
    const identity = MODULE_IDENTITY[moduleKey as PublicViewModuleKey];
    if (typeof frozenThrough !== "string" || !allowed.has(frozenThrough) ||
        !(columns.visible as string[]).includes(frozenThrough) ||
        frozenThrough === "id" || frozenThrough === identity ||
        !(columns.visible as string[]).includes(identity) ||
        (columns.order as string[]).filter(key => key !== "id")[0] !== identity)
      invalid("Invalid freeze boundary or protected Identity");
  }
  const config:PublicViewConfig={ search:v.search, sort:sort ? {field:sort.field as string,direction:sort.direction as "asc"|"desc"}:null,
    filters, logic:v.logic, groupBy:v.groupBy, hideEmptyGroups:v.hideEmptyGroups,
    columns:{order:[...(columns.order as string[])],visible:[...(columns.visible as string[])],
      ...(hasFreeze ? {frozenThrough: frozenThrough as string | null} : {})} };
  if (JSON.stringify(config).length > 32768) invalid("View config is too large");
  return JSON.parse(JSON.stringify(config)) as PublicViewConfig;
}
