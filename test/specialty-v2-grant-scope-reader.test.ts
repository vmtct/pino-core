import { describe, expect, it, vi } from "vitest";
import type { AccessService } from "../src/modules/access-control/application/access-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { readVerifiedStudentSpecialtyGrantScope } from "../src/modules/catalog/application/specialty-v2-grant-scope-reader";

const ids = {
  centerId: "019d9881-1025-7000-8000-000000000501",
  studentId: "019d9881-1025-7000-8000-000000000502",
  specialtyId: "019d9881-1025-7000-8000-000000000503",
  pathProgramId: "019d9881-1025-7000-8000-000000000504",
  actorId: "019d9881-1025-7000-8000-000000000505",
};
const principal = { userId: ids.actorId } as AccessPrincipal;
const clock = () => new Date("2026-11-07T17:30:00.000Z");
type Options = { manager?: boolean; center?: boolean; enrollment?: boolean;
  studentStatus?: string; specialtyStatus?: string; timeZone?: string; prerequisiteIds?: string[] };

function fixture(opts: Options = {}) {
  const calls: Array<{ query: string; args: unknown[] }> = [];
  const access = {
    authorizeSurfaceEntry: vi.fn(async () => {}),
    authorizeSurface: vi.fn(async () => {}),
    authorize: vi.fn(async () => {}),
  };
  const db = { prepare(query: string) { return { bind(...args: unknown[]) {
    calls.push({ query, args });
    return {
      async first<T>(): Promise<T | null> {
        await Promise.resolve();
        if (query.includes("FROM centers"))
          return (opts.center === false ? null : { timeZone: opts.timeZone ?? "Asia/Ho_Chi_Minh" }) as T | null;
        if (query.includes("FROM access_role_assignments"))
          return (opts.manager === false ? null : { ok: 1 }) as T | null;
        if (query.includes("FROM student_profiles"))
          return { studentStatus: opts.studentStatus ?? "ACTIVE", specialtyStatus: opts.specialtyStatus ?? "ACTIVE", pathProgramId: ids.pathProgramId } as T;
        if (query.includes("FROM subscriptions"))
          return (opts.enrollment === false ? null : { ok: 1 }) as T | null;
        throw new Error("Unexpected SQL: " + query);
      },
      async all<T>() {
        await Promise.resolve();
        if (!query.includes("FROM learning_specialty_v2_prerequisites")) throw new Error("Unexpected SQL");
        return { results: (opts.prerequisiteIds ?? []).map(id => ({ id })) as T[] };
      },
    };
  } }; } };
  return { db: db as unknown as D1Database, access: access as unknown as AccessService,
    spies: access, calls };
}

describe("PAP-1518 SPEC-UNLOCK S2 server-bound grant evidence", () => {
  it("derives Center-local date and same Path only from Core, not the client", async () => {
    const f = fixture();
    const got = await readVerifiedStudentSpecialtyGrantScope(f.db, f.access, principal, ids, clock);
    expect(got).toEqual({ centerId: ids.centerId, studentId: ids.studentId, specialtyId: ids.specialtyId,
      pathProgramId: ids.pathProgramId, currentLocalDate: "2026-11-08", prerequisiteSpecialtyIds: [] });
    expect(f.spies.authorize).toHaveBeenCalledWith(principal, "student.specialty_grant.manage", {centerId: ids.centerId});
    const enrollment = f.calls.find(x => x.query.includes("FROM subscriptions"));
    expect(enrollment?.query).toContain("running_classes rc");
    expect(enrollment?.args).toEqual([ids.studentId, ids.pathProgramId, "2026-11-08", "2026-11-08",
      "2026-11-08", ids.centerId, ids.pathProgramId]);
  });

  it.each([{manager:false}, {center:false}, {studentStatus:"ARCHIVED"},
    {specialtyStatus:"DRAFT"}, {enrollment:false}])("fails closed on %o", async opts => {
    const f = fixture(opts);
    await expect(readVerifiedStudentSpecialtyGrantScope(f.db, f.access, principal, ids, clock))
      .rejects.toMatchObject({httpStatus:403});
  });

  it("checks the feature permission BEFORE looking at sensitive Student rows", async () => {
    const f = fixture();
    f.spies.authorize.mockRejectedValue(new Error("ACCESS_DENIED"));
    await expect(readVerifiedStudentSpecialtyGrantScope(f.db, f.access, principal, ids, clock))
      .rejects.toThrow("ACCESS_DENIED");
    expect(f.calls).toHaveLength(0);
  });

  it("reports actual prereqs without pretending PAP-1204 Result exists", async () => {
    const f = fixture({ prerequisiteIds: [ids.pathProgramId] });
    const got = await readVerifiedStudentSpecialtyGrantScope(f.db, f.access, principal, ids, clock);
    expect(got.prerequisiteSpecialtyIds).toEqual([ids.pathProgramId]);
  });

  it("rejects bad timezone and forged IDs without any fallback", async () => {
    const f = fixture({timeZone:"Invalid/NotFound"});
    await expect(readVerifiedStudentSpecialtyGrantScope(f.db, f.access, principal, ids, clock))
      .rejects.toMatchObject({httpStatus:503});
    const g = fixture();
    await expect(readVerifiedStudentSpecialtyGrantScope(g.db, g.access, principal,
      {...ids,centerId:"bad"}, clock)).rejects.toMatchObject({httpStatus:400});
    expect(g.calls).toHaveLength(0);
  });
});
