import { describe, expect, it, vi } from "vitest";
import { UniversalReadRegistry, type AuthorizedReadAdapter, type ReadDescriptor } from "../src/modules/ai-data/application/universal-read-contract";

const descriptor: ReadDescriptor = {
  resource: "operating_terms",
  maxPageSize: 25,
  relations: ["weeks"],
  fields: [
    { name: "id", type: "string", filterable: true, sortable: true },
    { name: "displayName", type: "string", filterable: false, sortable: true },
  ],
};
function setup() {
  const describeSpy = vi.fn(() => Promise.resolve(descriptor));
  const querySpy = vi.fn<AuthorizedReadAdapter["query"]>(() => Promise.resolve({ records: [{ id: "term-1" }], nextCursor: null }));
  const getSpy = vi.fn<AuthorizedReadAdapter["get"]>(() => Promise.resolve({ id: "term-1" }));
  const adapter: AuthorizedReadAdapter = {
    describe: describeSpy,
    query: querySpy,
    get: getSpy,
  };
  return { querySpy, getSpy, registry: new UniversalReadRegistry({ operating_terms: adapter }) };
}
describe("PAP-617 universal read contract", () => {
  it("describes and delegates valid bounded reads", async () => {
    const { querySpy, registry } = setup();
    expect(await registry.describe("operating_terms")).toEqual(descriptor);
    expect((await registry.query({ resource: "operating_terms", fields: ["id"], filters: { id: "term-1" }, sort: "id", limit: 5 })).records).toEqual([{ id: "term-1" }]);
    expect(await registry.get("operating_terms", "term-1", ["weeks"])).toEqual({ id: "term-1" });
    expect(querySpy).toHaveBeenCalledTimes(1);
  });
  it("fails closed for unknown resources", async () => {
    const { registry } = setup();
    await expect(registry.describe("subscriptions")).rejects.toThrow("UNIVERSAL_READ_RESOURCE_UNAVAILABLE");
  });
  it("rejects denied fields, filters, sorts, relations and invalid page sizes before adapter execution", async () => {
    const { querySpy, getSpy, registry } = setup();
    await expect(registry.query({ resource: "operating_terms", fields: ["secret"] })).rejects.toThrow("UNIVERSAL_READ_FIELD_DENIED");
    await expect(registry.query({ resource: "operating_terms", filters: { displayName: "X" } })).rejects.toThrow("UNIVERSAL_READ_FILTER_DENIED");
    await expect(registry.query({ resource: "operating_terms", sort: "secret" })).rejects.toThrow("UNIVERSAL_READ_SORT_DENIED");
    await expect(registry.query({ resource: "operating_terms", limit: 26 })).rejects.toThrow("UNIVERSAL_READ_INVALID_LIMIT");
    await expect(registry.get("operating_terms", "term-1", ["privateData"])).rejects.toThrow("UNIVERSAL_READ_RELATION_DENIED");
    expect(querySpy).not.toHaveBeenCalled();
    expect(getSpy).not.toHaveBeenCalled();
  });
});

describe("PAP-617 defensive projections", () => {
  it("strips unexpected adapter fields from query and get responses", async () => {
    const { querySpy, getSpy, registry } = setup();
    querySpy.mockResolvedValue({ records: [{ id: "term-1", displayName: "Term", secret: "LEAK" }], nextCursor: null });
    getSpy.mockResolvedValue({ id: "term-1", displayName: "Term", secret: "LEAK" });
    expect((await registry.query({ resource: "operating_terms", fields: ["id"] })).records).toEqual([{ id: "term-1" }]);
    expect(await registry.get("operating_terms", "term-1")).toEqual({ id: "term-1", displayName: "Term" });
  });
  it("rejects an adapter returning more rows than requested", async () => {
    const { querySpy, registry } = setup();
    querySpy.mockResolvedValue({ records: [{ id: "a" }, { id: "b" }], nextCursor: null });
    await expect(registry.query({ resource: "operating_terms", limit: 1 })).rejects.toThrow("UNIVERSAL_READ_ADAPTER_LIMIT_VIOLATION");
  });
});
