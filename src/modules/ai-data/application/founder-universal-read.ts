import { UniversalReadRegistry, type AuthorizedReadAdapter, type ReadDescriptor, type ReadQuery, type ReadPage, type ReadResource } from "./universal-read-contract";

type Row = Record<string, unknown>;
const specs = {
  operating_terms: {
    table: "terms", columns: { id: "id", centerId: "center_id", code: "code", displayName: "display_name", startDate: "start_date", endDate: "end_date", updatedAt: "updated_at" },
    order: "start_date",
  },
  term_weeks: {
    table: "term_weeks", columns: { id: "id", termId: "term_id", code: "code", ordinal: "ordinal", startDate: "start_date", endDate: "end_date", rhythmKey: "rhythm_key", updatedAt: "updated_at" },
    order: "ordinal",
  },
  classes: {
    table: "running_classes", columns: { id: "id", centerId: "center_id", operationalName: "operational_name", weekdayIso: "weekday_iso", status: "status", updatedAt: "updated_at" },
    order: "operational_name",
  },
  students: {
    table: "student_profiles", columns: { id: "id", displayName: "display_name", status: "status", updatedAt: "updated_at" },
    order: "display_name",
  },
  subscriptions: {
    table: "subscriptions", columns: { id: "id", studentProfileId: "student_profile_id", lifecycle: "lifecycle", serviceStartsOn: "service_starts_on", weeklySessionCommitment: "weekly_session_commitment", updatedAt: "updated_at" },
    order: "updated_at",
  },
} as const;
type Supported = keyof typeof specs;
const types = new Set<ReadResource>(["operating_terms", "term_weeks"]);

export function createFounderUniversalRead(db: D1Database, centerId: string): UniversalReadRegistry {
  if (!/^[0-9a-f-]{36}$/i.test(centerId)) throw new Error("UNIVERSAL_READ_CENTER_REQUIRED");
  const adapters: Partial<Record<ReadResource, AuthorizedReadAdapter>> = {};
  for (const resource of Object.keys(specs) as Supported[]) {
    const spec = specs[resource];
    const columns: Record<string, string> = spec.columns;
    const fields = Object.keys(columns);
    const descriptor: ReadDescriptor = {
      resource, relations: [], maxPageSize: 50,
      fields: fields.map(name => ({ name, type: ["ordinal", "weekdayIso", "weeklySessionCommitment"].includes(name) ? "number" : "string", filterable: true, sortable: true })),
    };
    const select = fields.map(name => columns[name] + ' AS "' + name + '"').join(", ");
    const base = resource === "term_weeks" ? " FROM term_weeks r" : " FROM " + spec.table + " r";
    const centerPredicate = resource === "students"
      ? "EXISTS (SELECT 1 FROM student_visits v WHERE v.student_profile_id=r.id AND v.center_id=? UNION SELECT 1 FROM house_memberships h JOIN open_studio_member_center_assignments a ON a.house_membership_id=h.id WHERE h.student_id=r.id AND a.center_id=? AND a.effective_from<=datetime('now') AND (a.effective_until_exclusive IS NULL OR a.effective_until_exclusive>datetime('now')) UNION SELECT 1 FROM subscriptions sub JOIN enrollments e ON e.subscription_id=sub.id JOIN running_classes rc ON rc.id=e.running_class_id WHERE sub.student_profile_id=r.id AND sub.lifecycle='ACTIVE' AND rc.center_id=? AND e.effective_from_local_date<=date('now','+7 hours') AND (e.effective_until_exclusive_local_date IS NULL OR e.effective_until_exclusive_local_date>date('now','+7 hours')))"
      : resource === "term_weeks" ? "EXISTS (SELECT 1 FROM terms t WHERE t.id=r.term_id AND t.center_id=?)"
      : resource === "subscriptions"
        ? "EXISTS (SELECT 1 FROM enrollments e JOIN running_classes rc ON rc.id=e.running_class_id WHERE e.subscription_id=r.id AND rc.center_id=? AND e.effective_from_local_date<=date('now','+7 hours') AND (e.effective_until_exclusive_local_date IS NULL OR e.effective_until_exclusive_local_date>date('now','+7 hours')))"
        : "r.center_id=?";
    const centerParams = resource === "students" ? [centerId, centerId, centerId] : [centerId];

    // This adapter is reachable ONLY through the authenticated FounderControlPlane.
    // Column and table names are static allowlists; caller values are bound.
    adapters[resource] = {
      async describe() { return descriptor; },
      async query(input: ReadQuery): Promise<ReadPage> {
        if (input.cursor !== undefined && !/^[0-9]{1,7}$/.test(input.cursor)) throw new Error("UNIVERSAL_READ_INVALID_CURSOR");
        const offset = Number(input.cursor ?? 0);
        if (!Number.isSafeInteger(offset) || offset > 10000) throw new Error("UNIVERSAL_READ_INVALID_CURSOR");
        const limit = input.limit ?? 25;
        const filters = Object.entries(input.filters ?? {});
        if (filters.length > 8) throw new Error("UNIVERSAL_READ_TOO_MANY_FILTERS");
        const where = [centerPredicate];
        where.push(...filters.map(([key]) => 'r.' + columns[key] + '=?'));
        const params = [...centerParams, ...filters.map(([, value]) => value)];
        const sort = input.sort ? columns[input.sort] : spec.order;
        const sql = "SELECT " + select.replaceAll(/(^|, )/g, "$1r.") + base +
          (where.length ? " WHERE " + where.join(" AND ") : "") +
          " ORDER BY r." + sort + ",r.id LIMIT ? OFFSET ?";
        const result = await db.prepare(sql).bind(...params, limit + 1, offset).all<Row>();
        const rows = result.results.slice(0, limit);
        return { records: rows, nextCursor: result.results.length > limit ? String(offset + limit) : null };
      },
      async get(id: string): Promise<Row | null> {
        if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("UNIVERSAL_READ_INVALID_ID");
        const sql = "SELECT " + select.replaceAll(/(^|, )/g, "$1r.") + base + " WHERE " + centerPredicate + " AND r.id=? LIMIT 1";
        return await db.prepare(sql).bind(...centerParams,id).first<Row>();
      },
    };
  }
  return new UniversalReadRegistry(adapters);
}
