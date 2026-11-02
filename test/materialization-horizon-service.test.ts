import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import type { PolicyResolver } from "../src/modules/policy-center/application/policy-resolver";
import { MaterializationHorizonService } from "../src/modules/delivery/application/materialization-horizon-service";
import type { SessionService } from "../src/modules/delivery/application/session-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

describe("MaterializationHorizonService", () => {
  it("attempts only the recurring weekday for each active Running Class", async () => {
    const mondayClass = createCanonicalId<"running_class">();
    const wednesdayClass = createCanonicalId<"running_class">();
    const calls: Array<{ runningClassId: string; localDate: string }> = [];
    const db = {
      prepare: () => ({
        bind: () => ({
          all: async () => {
            await Promise.resolve();
            return { results: [
              { id: mondayClass, weekday_iso: 1 },
              { id: wednesdayClass, weekday_iso: 3 },
            ] };
          },
        }),
      }),
    } as unknown as D1Database;
    const policies = {
      resolve: async () => {
        await Promise.resolve();
        return { value: { horizonDays: 14 } };
      },
    } as unknown as PolicyResolver;
    const sessions = {
      materializeRecurring: async (_context: unknown, input: { runningClassId: string; localDate: string }) => {
        await Promise.resolve();
        calls.push({ runningClassId: input.runningClassId, localDate: input.localDate });
        return { outcome: "NO_OCCURRENCE", session: null } as const;
      },
    } as unknown as SessionService;
    const service = new MaterializationHorizonService(db, policies, sessions);

    const result = await service.run(createRequestContext("development"), {
      centerId: createCanonicalId<"center">(),
      startsOnLocalDate: "2026-08-24",
      effectiveAt: "2026-08-24T00:00:00.000Z",
      createdByUserId: createCanonicalId<"access_user">(),
    });

    expect(result.attempted).toBe(4);
    expect(result.noOccurrence).toBe(4);
    expect(calls).toEqual([
      { runningClassId: mondayClass, localDate: "2026-08-24" },
      { runningClassId: mondayClass, localDate: "2026-08-31" },
      { runningClassId: wednesdayClass, localDate: "2026-08-26" },
      { runningClassId: wednesdayClass, localDate: "2026-09-02" },
    ]);
  });

  it("PAP-1338 targets exactly one active class even if another class becomes active concurrently", async () => {
    const centerId = createCanonicalId<"center">();
    const target = createCanonicalId<"running_class">();
    const unrelated = createCanonicalId<"running_class">();
    const attempts: string[] = [];
    let dbQuery = "";
    let bound: unknown[] = [];
    const db = {
      prepare: (query: string) => {
        dbQuery = query;
        return {
          bind: (...values: unknown[]) => {
            bound = values;
            return {
              all: async () => {
                await Promise.resolve();
                // The unrelated class appears during the DB read. The SQL identity
                // predicate must exclude it; a preflight/postflight check cannot.
                const classes = [{ id: target, weekday_iso: 1 }, { id: unrelated, weekday_iso: 1 }];
                return { results: query.includes("rc.id=?")
                  ? classes.filter(row => row.id === values[1])
                  : classes };
              },
            };
          },
        };
      },
    } as unknown as D1Database;
    const policies = { resolve: async () => { await Promise.resolve(); return { value: { horizonDays: 1 } }; } } as unknown as PolicyResolver;
    const sessions = {
      materializeRecurring: async (_context: unknown, input: { runningClassId: string }) => {
        await Promise.resolve();
        attempts.push(input.runningClassId);
        return { outcome: "MATERIALIZED" } as const;
      },
    } as unknown as SessionService;
    const result = await new MaterializationHorizonService(db, policies, sessions).run(
      createRequestContext("development"),
      { centerId, runningClassId: target, startsOnLocalDate: "2026-08-24",
        effectiveAt: "2026-08-24T00:00:00.000Z", createdByUserId: createCanonicalId<"access_user">() },
    );
    expect(dbQuery).toContain("rc.center_id=? AND rc.id=?");
    expect(bound).toEqual([centerId, target]);
    expect(attempts).toEqual([target]);
    expect(result).toMatchObject({ attempted: 1, materialized: 1 });
  });

  it("PAP-1338 does not fall back to Center-wide materialization on a missing or inactive target", async () => {
    const target = createCanonicalId<"running_class">();
    const db = {
      prepare: () => ({ bind: () => ({ all: async () => { await Promise.resolve(); return { results: [] }; } }) }),
    } as unknown as D1Database;
    const policies = { resolve: async () => { await Promise.resolve(); return { value: { horizonDays: 1 } }; } } as unknown as PolicyResolver;
    const sessions = {
      materializeRecurring: async () => { await Promise.resolve(); throw new Error("must not materialize"); },
    } as unknown as SessionService;
    await expect(new MaterializationHorizonService(db, policies, sessions).run(
      createRequestContext("development"),
      { centerId: createCanonicalId<"center">(), runningClassId: target,
        startsOnLocalDate: "2026-08-24", effectiveAt: "2026-08-24T00:00:00.000Z",
        createdByUserId: createCanonicalId<"access_user">() },
    )).rejects.toMatchObject({ httpStatus: 404 });
  });
});