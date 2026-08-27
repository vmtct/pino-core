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
});
