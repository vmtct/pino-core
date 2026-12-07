// PAP-1017 · Production Preflight. Runner-local Workerd entrypoint.
import { executeCandidateIdentityAndMediaRehearsal } from "./greenfield-candidate-identity-and-media-rehearsal";
import d1Config from "./wrangler.greenfield-clean-candidate.json";
import mediaConfig from "./wrangler.greenfield-candidate-media.json";
import type { PrivateHoTeamBinding } from "../scripts/production-authority/greenfield-private-ho-ingress-probe.mjs";

import { WorkforceControlPlane } from "../src/index";
export { BoAccessControlPlane } from "../src/index";

export class ObservedCandidateWorkforceControlPlane extends WorkforceControlPlane {
  override async execute(...args: Parameters<WorkforceControlPlane["execute"]>) {
    const [request, identity] = args;
    const result = await super.execute(...args);
    const env = this.env as Env & Pick<RehearsalEnv,
      "EVALUATOR_EVIDENCE" | "EVALUATOR_FIXTURE_EMAIL" | "EVALUATOR_FIXTURE_SUBJECT">;
    if (request.method === "GET" && request.path === "/context" &&
      identity.email === env.EVALUATOR_FIXTURE_EMAIL && identity.subject === env.EVALUATOR_FIXTURE_SUBJECT) {
      const body = result.body as { error?: { code?: string } } | null;
      await env.EVALUATOR_EVIDENCE.fetch("https://evaluator-evidence.invalid/context", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: result.status, code: body?.error?.code }),
      });
    }
    return result;
  }
}

interface RehearsalEnv {
  DB: D1Database;
  MEMBER_MEDIA: R2Bucket;
  STAFF_DOCUMENTS: R2Bucket;
  PRIVATE_TEAM: PrivateHoTeamBinding;
  ADMISSION: Fetcher;
  EVALUATOR_EVIDENCE: Fetcher;
  EVALUATOR_FIXTURE_EMAIL: string;
  EVALUATOR_FIXTURE_SUBJECT: string;
  RUN_NONCE: string;
  CENTER_ID: string;
  FIXTURE_GENERATION: "retained-v2";
  MIGRATION_NAMES: string[];
  FOUNDER_EMAIL: string;
  FOUNDER_PASSWORD: string;
  STAFF_PASSWORD_PEPPER: string;
  STAFF_REGISTRATION_PII_KEY: string;
}

export default {
  async fetch(request: Request, env: RehearsalEnv): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/run-candidate-rehearsal" || url.search ||
      env.FIXTURE_GENERATION !== "retained-v2" || !env.RUN_NONCE || request.headers.get("x-candidate-rehearsal-nonce") !== env.RUN_NONCE) {
      return new Response(null, { status: 404 });
    }

    const recheckAdmission = async () => {
      const admission = await env.ADMISSION.fetch("https://candidate-admission.invalid/recheck", { method: "POST" });
      if (admission.status !== 204) throw Error("CANDIDATE_REHEARSAL_ADMISSION_HOLD");
    };
    const dispose = async () => {
      // The protected runner owns and closes the Workerd runtime and storage proxy.
    };

    const result = await executeCandidateIdentityAndMediaRehearsal({
      identity: {
        config: d1Config,
        migrations: env.MIGRATION_NAMES,
        centerId: env.CENTER_ID,
        fixtureGeneration: env.FIXTURE_GENERATION,
        founder: {
          email: env.FOUNDER_EMAIL,
          password: env.FOUNDER_PASSWORD,
          pepper: env.STAFF_PASSWORD_PEPPER,
          registrationKey: env.STAFF_REGISTRATION_PII_KEY,
        },
        privateHoTeam: env.PRIVATE_TEAM,
        recheckAdmission,
        open: () => Promise.resolve({ env: { DB: env.DB }, dispose }),
      },
      media: {
        config: mediaConfig,
        recheckAdmission,
        open: () => Promise.resolve({ env: { MEMBER_MEDIA: env.MEMBER_MEDIA, STAFF_DOCUMENTS: env.STAFF_DOCUMENTS }, dispose }),
      },
    });
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  },
};
