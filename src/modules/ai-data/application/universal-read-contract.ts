/** PAP-617: read-only logical resource contract. No database access is granted here. */
export type ReadResource = "operating_terms" | "term_weeks" | "classes" | "students" | "subscriptions";
export type ReadField = { name: string; type: "string" | "number" | "boolean" | "date"; filterable: boolean; sortable: boolean };
export type ReadDescriptor = { resource: ReadResource; fields: readonly ReadField[]; relations: readonly string[]; maxPageSize: number };
export type ReadQuery = { resource: ReadResource; fields?: readonly string[]; filters?: Readonly<Record<string, string | number | boolean>>; sort?: string; limit?: number; cursor?: string };
export type ReadPage = { records: readonly Readonly<Record<string, unknown>>[]; nextCursor: string | null };
export interface AuthorizedReadAdapter {
  /** Implementations MUST verify actor and row/center access before returning data. */
  describe(): Promise<ReadDescriptor>;
  query(input: ReadQuery): Promise<ReadPage>;
  get(id: string, include?: readonly string[]): Promise<Readonly<Record<string, unknown>> | null>;
}
export class UniversalReadRegistry {
  constructor(private readonly adapters: Readonly<Partial<Record<ReadResource, AuthorizedReadAdapter>>>) {}
  async describe(resource: ReadResource): Promise<ReadDescriptor> { return this.require(resource).describe(); }
  async query(input: ReadQuery): Promise<ReadPage> {
    const adapter = this.require(input.resource);
    const descriptor = await adapter.describe();
    const allowed = new Map(descriptor.fields.map(field => [field.name, field]));
    if (!Number.isInteger(input.limit ?? 25) || (input.limit ?? 25) < 1 || (input.limit ?? 25) > Math.min(descriptor.maxPageSize, 100)) throw new Error("UNIVERSAL_READ_INVALID_LIMIT");
    for (const field of input.fields ?? []) if (!allowed.has(field)) throw new Error("UNIVERSAL_READ_FIELD_DENIED");
    for (const field of Object.keys(input.filters ?? {})) if (!allowed.get(field)?.filterable) throw new Error("UNIVERSAL_READ_FILTER_DENIED");
    if (input.sort && !allowed.get(input.sort)?.sortable) throw new Error("UNIVERSAL_READ_SORT_DENIED");
    const page = await adapter.query(input);
    const selected = input.fields ?? descriptor.fields.map(field => field.name);
    if (!Array.isArray(page.records) || page.records.length > (input.limit ?? 25)) throw new Error("UNIVERSAL_READ_ADAPTER_LIMIT_VIOLATION");
    return { records: page.records.map(record => project(record, selected)), nextCursor: page.nextCursor };
  }
  async get(resource: ReadResource, id: string, include: readonly string[] = []): Promise<Readonly<Record<string, unknown>> | null> {
    const adapter = this.require(resource);
    const descriptor = await adapter.describe();
    if (include.some(relation => !descriptor.relations.includes(relation))) throw new Error("UNIVERSAL_READ_RELATION_DENIED");
    const record = await adapter.get(id, include);
    return record === null ? null : project(record, [...descriptor.fields.map(field => field.name), ...include]);
  }
  private require(resource: ReadResource): AuthorizedReadAdapter {
    const adapter = this.adapters[resource];
    if (!adapter) throw new Error("UNIVERSAL_READ_RESOURCE_UNAVAILABLE");
    return adapter;
  }
}

function project(record: Readonly<Record<string, unknown>>, allowed: readonly string[]): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => allowed.includes(key)));
}
