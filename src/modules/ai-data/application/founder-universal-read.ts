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
      fields: fields.map(name => ({ name, type: name === "ordinal" ? "number" : "string", filterable: true, sortable: true })),
    };
    const select = fields.map(name => columns[name] + ' AS "' + name + '"').join(", ");
    const base = resource === "operating_terms"
      ? " FROM terms r JOIN terms t ON t.id=r.id"
      : " FROM term_weeks r JOIN terms t ON t.id=r.term_id";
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
        const where = ["t.center_id=?"];
        where.push(...filters.map(([key]) => 'r.' + columns[key] + '=?'));
        const params = [centerId, ...filters.map(([, value]) => value)];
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
        const sql = "SELECT " + select.replaceAll(/(^|, )/g, "$1r.") + base + " WHERE t.center_id=? AND r.id=? LIMIT 1";
        return await db.prepare(sql).bind(centerId,id).first<Row>();
      },
    };
  }
  return new UniversalReadRegistry(adapters);
}
