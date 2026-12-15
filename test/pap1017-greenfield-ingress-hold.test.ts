import { createExecutionContext, env } from "cloudflare:test";
import { WorkerEntrypoint } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import * as core from "../src/index";
import { GreenfieldGuardedEntrypoint, GREENFIELD_INGRESS_HOLD_CODE, greenfieldIngressHeld } from "../src/app/greenfield-ingress-hold";

const candidate = "pino-member-media-cutover-pap1017";
const scope = (mode?: string) => ({
  APP_ENV: "production", MEMBER_MEDIA_BUCKET_IDENTITY: candidate, PINO_GREENFIELD_INGRESS_MODE: mode,
}) as unknown as Env;
const guarded = Object.entries(core).filter(([, value]) =>
  typeof value === "function" && value.prototype instanceof WorkerEntrypoint
) as unknown as [string, new (ctx: ExecutionContext, env: Env) => WorkerEntrypoint<Env>][];

describe("PAP-1017 exact held Core candidate ingress", () => {
  it("only permits the exact candidate OPEN configuration; legacy and Staging stay unchanged", () => {
    expect(greenfieldIngressHeld(env)).toBe(false);
    expect(greenfieldIngressHeld({ APP_ENV: "production" })).toBe(false);
    for (const mode of [undefined, "", "HOLD", "open", "invalid"]) {
      expect(greenfieldIngressHeld(scope(mode))).toBe(true);
    }
    expect(greenfieldIngressHeld(scope("OPEN"))).toBe(false);
    expect(greenfieldIngressHeld({ APP_ENV: "staging", MEMBER_MEDIA_BUCKET_IDENTITY: candidate, PINO_GREENFIELD_INGRESS_MODE: "OPEN" })).toBe(true);
    expect(greenfieldIngressHeld({ APP_ENV: "production", MEMBER_MEDIA_BUCKET_IDENTITY: "other", PINO_GREENFIELD_INGRESS_MODE: "OPEN" })).toBe(true);
  });

  it("every exported named RPC entrypoint is held before dispatch", () => {
    expect(guarded.map(([name]) => name).sort()).toEqual([
      "AfterschoolPinBffControlPlane", "AiDataProposalControlPlane", "BoAccessControlPlane",
      "DisplayRuntimeControlPlane", "FamilyProgramSummaryControlPlane", "FounderControlPlane",
      "HoChecklistControlPlane", "HoEditorialControlPlane", "HoPinoriaItemControlPlane",
      "HoWorldControlPlane", "IapApplicationControlPlane", "ParentMemberControlPlane", "PinerHandoffControlPlane",
      "PinoriaTvControlPlane", "PrivatePortfolioReaderControlPlane", "PublicOpenStudioControlPlane",
      "PublicWebCmsControlPlane", "StaffPasswordControlPlane", "StaffRegistrationControlPlane",
      "ToppiRewardControlPlane", "TosLearningControlPlane", "WebsiteSyntheticIntakeControlPlane",
      "WorkforceControlPlane", "WorkforceNetworkPresenceControlPlane", "ZaloOaOperationsControlPlane",
    ].sort());
    for (const [name, Entry] of guarded) {
      expect(Entry.prototype instanceof GreenfieldGuardedEntrypoint, name).toBe(true);
      expect(() => new Entry(createExecutionContext(), scope("HOLD")), name).toThrow(GREENFIELD_INGRESS_HOLD_CODE);
      expect(() => new Entry(createExecutionContext(), scope()), name).toThrow(GREENFIELD_INGRESS_HOLD_CODE);
      expect(() => new Entry(createExecutionContext(), env), name).not.toThrow();
      expect(() => new Entry(createExecutionContext(), scope("OPEN")), name).not.toThrow();
    }
  });

  it("HTTP and scheduled handlers deny before touching DB, R2 or external effects", async () => {
    const held = new Proxy(scope("HOLD"), {
      get(target, key) {
        if (key === "APP_ENV" || key === "MEMBER_MEDIA_BUCKET_IDENTITY" || key === "PINO_GREENFIELD_INGRESS_MODE") {
          return (target as Env & { PINO_GREENFIELD_INGRESS_MODE?: string })[key];
        }
        throw new Error("unexpected binding access");
      },
    });
    for (const method of ["GET", "POST", "DELETE"]) {
      const response = await core.default.fetch(new Request("https://candidate.invalid/business", { method }) as Parameters<typeof core.default.fetch>[0], held);
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: { code: GREENFIELD_INGRESS_HOLD_CODE } });
    }
    const controller = new Proxy({} as ScheduledController, { get() { throw new Error("scheduled handler accessed controller"); } });
    await expect(core.default.scheduled(controller, held)).resolves.toBeUndefined();
  });
});
