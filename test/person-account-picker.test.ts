// PAP-2271 · Core Person Accounts read model and eligibility API.
import { describe, expect, it, vi } from "vitest";
import { readPersonAccountPickerPage, calculatePersonAge } from "../src/modules/identity/application/person-account-picker";

const CENTER_ID = "018f0f9a-1234-7abc-8def-123456789010";
const PERSON_ID = "018f0f9a-1234-7abc-8def-123456789001";

function row(overrides: Record<string, unknown> = {}) {
  return {
    personId: PERSON_ID,
    personVersion: 1,
    fullName: "Văn Minh Trị",
    mobileLastFour: "8299",
    birthYear: 2004,
    birthMonth: 11,
    birthDay: 22,
    birthPrecision: "FULL_DATE",
    student: 1,
    parent: 1,
    guest: 0,
    staff: 0,
    ...overrides,
  };
}

function database(results: unknown[]) {
  let sql = "";
  let bound: unknown[] = [];
  const all = vi.fn(() => Promise.resolve({ results }));
  const db = {
    prepare: vi.fn((statement: string) => {
      sql = statement;
      return {
        bind: (...args: unknown[]) => {
          bound = args;
          return { all };
        },
      };
    }),
  } as unknown as D1Database;
  return { db, all, sql: () => sql, bound: () => bound };
}

describe("PAP-2271 Person account picker read model", () => {
  it("uses canonical Person fields, exact HCMC age, last-four label and stable cursor", async () => {
    const person = row();
    const next = row({
      personId: "018f0f9a-1234-7abc-8def-123456789002",
      fullName: null,
      mobileLastFour: null,
      birthYear: 2018,
      birthMonth: null,
      birthDay: null,
      birthPrecision: "YEAR_ONLY",
      student: 0,
      parent: 0,
      guest: 0,
      staff: 1,
    });
    const mock = database([person, next]);

    const page = await readPersonAccountPickerPage(mock.db, {
      centerId: CENTER_ID as never,
      readableRoles: new Set(["Student", "Parent", "Staff"]),
      search: "  Trị  ",
      limit: 1,
      includeInheritedParentScope: false,
      now: new Date("2026-11-21T17:30:00.000Z"),
    });

    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      personId: PERSON_ID,
      fullName: "Văn Minh Trị",
      displayName: "Văn Minh Trị",
      age: 22,
      mobileLastFour: "8299",
      label: "Văn Minh Trị - 22t - 8299",
      roles: ["Student", "Parent"],
      roleEligibility: "ELIGIBLE_ACTOR_LINK",
    });
    expect(page.nextPersonId).toBe(PERSON_ID);
    expect(mock.sql()).toContain("student_profile_identity_view");
    expect(mock.sql()).toContain("p.full_name");
    expect(mock.sql()).toContain("substr(p.mobile, -4)");
    expect(mock.sql()).toContain("p.id > ?");
    expect(mock.bound()).toContain("Trị");
  });

  it("does not infer age from partial DOB and marks staff-only roles ineligible", async () => {
    const staff = row({
      fullName: null,
      mobileLastFour: null,
      birthMonth: null,
      birthDay: null,
      birthPrecision: "YEAR_ONLY",
      student: 0,
      parent: 0,
      guest: 0,
      staff: 1,
    });
    const mock = database([staff]);
    const page = await readPersonAccountPickerPage(mock.db, {
      centerId: CENTER_ID as never,
      readableRoles: new Set(["Staff"]),
      limit: 25,
      includeInheritedParentScope: false,
      now: new Date("2026-11-21T17:30:00.000Z"),
    });

    expect(page.items[0]).toMatchObject({
      age: null,
      label: "— - — - —",
      roles: ["Staff"],
      roleEligibility: "STAFF_ONLY",
    });
    expect(calculatePersonAge({
      birthYear: 2018,
      birthMonth: null,
      birthDay: null,
      birthPrecision: "YEAR_ONLY",
    }, "2026-11-22")).toBeNull();
  });

  it("searches by canonical name or only the four-digit mobile suffix", async () => {
    const mock = database([]);
    await readPersonAccountPickerPage(mock.db, {
      centerId: CENTER_ID as never,
      readableRoles: new Set(["Student"]),
      search: "8299",
      limit: 25,
      includeInheritedParentScope: false,
    });

    expect(mock.bound().slice(-3, -1)).toEqual(["8299", "8299"]);
    expect(mock.sql()).toContain("substr(coalesce(p.mobile,''),-4) = ?");
    expect(mock.sql()).not.toContain("p.mobile AS");
  });

  it("supports an account-only list filter while leaving the picker inclusive", async () => {
    const mock = database([]);
    await readPersonAccountPickerPage(mock.db, {
      centerId: CENTER_ID as never,
      readableRoles: new Set(["Student"]),
      accountOnly: true,
      limit: 25,
      includeInheritedParentScope: false,
    });
    expect(mock.sql()).toContain("EXISTS(SELECT 1 FROM person_piner_accounts account WHERE account.person_id=p.id)");
    expect(mock.bound()).toContain(1);
  });

  it("PAP-2479 only explicit scoped activation picker reads the full canonical mobile",async()=>{
    const args={centerId:CENTER_ID as never,readableRoles:new Set(["Parent"] as const),limit:25,includeInheritedParentScope:false};
    const mock=database([row({mobileDisplay:"+84900008299"})]);
    const legacy=await readPersonAccountPickerPage(mock.db,args);
    expect(legacy.items[0]).not.toHaveProperty("mobileDisplay");
    expect(mock.sql()).not.toContain("p.mobile AS");
    const scoped=await readPersonAccountPickerPage(mock.db,{...args,includeMobileDisplay:true});
    expect(mock.sql()).toContain("p.mobile AS mobileDisplay");
    expect(scoped.items[0]).toMatchObject({mobileDisplay:"+84900008299",mobileLastFour:"8299",label:"Văn Minh Trị - "+scoped.items[0]?.age+"t - 8299"});
    const invalid=await readPersonAccountPickerPage(database([row({mobileDisplay:"+84900008300"})]).db,{...args,includeMobileDisplay:true});
    expect(invalid.items[0]).not.toHaveProperty("mobileDisplay");
  });
  it("rejects overlong search input", async () => {
    const mock = database([]);
    await expect(readPersonAccountPickerPage(mock.db, {
      centerId: CENTER_ID as never,
      readableRoles: new Set(),
      search: "x".repeat(121),
      limit: 25,
      includeInheritedParentScope: false,
    })).rejects.toThrow("Person picker search must be at most 120 characters");
  });
});
