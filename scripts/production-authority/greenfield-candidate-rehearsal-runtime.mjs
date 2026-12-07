// PAP-1017 · Production Preflight. Called only by the separate protected admission workflow.
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { prepareCandidateEvaluatorRehearsal } from "./greenfield-candidate-rehearsal-evaluator.mjs";
import { withCandidateRehearsalStorage } from "./greenfield-candidate-rehearsal-storage.mjs";

const sha256 = /^[a-f0-9]{64}$/;

async function readExactBundle(bundle) {
  if (!sha256.test(bundle?.sha256 ?? "")) throw Error("CANDIDATE_REHEARSAL_BUNDLE_PIN_REQUIRED");
  const bytes = await readFile(bundle.path);
  if (createHash("sha256").update(bytes).digest("hex") !== bundle.sha256) {
    throw Error("CANDIDATE_REHEARSAL_BUNDLE_DRIFT");
  }
  return bytes.toString("utf8");
}

export async function runCandidateRehearsalRuntime({
  bundles, teamCheckout, founder, centerId, fixtureGeneration, migrations, apiToken, recheckAdmission,
}) {
  if (fixtureGeneration !== "retained-v2" || !founder?.email?.trim() || !centerId || !Array.isArray(migrations) || migrations.length === 0 ||
    typeof teamCheckout !== "string" || !isAbsolute(teamCheckout)) {
    throw Error("CANDIDATE_REHEARSAL_INPUT_REQUIRED");
  }
  const [core, team, evaluator] = await Promise.all([
    readExactBundle(bundles.core), readExactBundle(bundles.team), readExactBundle(bundles.evaluator),
  ]);
  // The verified Team lock supplies a Workerd version supporting all three compatibility dates.
  const miniflareDir = join(teamCheckout, "node_modules", "miniflare");
  const entry = "./dist/src/index.js";
  const [lock, installed] = await Promise.all([
    readFile(join(teamCheckout, "package-lock.json"), "utf8").then(JSON.parse),
    readFile(join(miniflareDir, "package.json"), "utf8").then(JSON.parse),
  ]);
  const pin = lock.packages?.["node_modules/miniflare"];
  if (!pin?.integrity || installed.name !== "miniflare" ||
    installed.version !== pin.version || installed.main !== entry) {
    throw Error("CANDIDATE_REHEARSAL_RUNTIME_PACKAGE_DRIFT");
  }
  const { default: { Miniflare, convertV4MiniflareOptions } } =
    await import(pathToFileURL(join(miniflareDir, entry)).href);
  const nonce = randomUUID();
  const workerDefaults = {
    modules: true, compatibilityDate: "2026-08-13", compatibilityFlags: ["nodejs_compat"],
    outboundService: "deny-network",
  };

  const evaluatorRehearsal = prepareCandidateEvaluatorRehearsal(workerDefaults, evaluator, "candidate-core");

  return withCandidateRehearsalStorage({
    apiToken, recheckAdmission,
    run: async storage => {
      const probe = new Miniflare(convertV4MiniflareOptions({
        host: "127.0.0.1", port: 0, modules: true, d1Databases: storage.d1Databases,
        compatibilityDate: workerDefaults.compatibilityDate,
        script: "export default { fetch() { return new Response(null, { status: 404 }); } };",
      }));
      let founderId;
      try {
        const db = await probe.getD1Database("DB");
        const rows = await db.prepare("SELECT founder_user_id FROM access_bootstrap_state WHERE bootstrap_key=? AND normalized_email=?")
          .bind("founder-v1", founder.email.trim().toLowerCase()).all();
        founderId = rows.success && rows.results.length === 1 ? rows.results[0].founder_user_id : undefined;
        if (typeof founderId !== "string" || !/^[a-f0-9-]{36}$/.test(founderId)) {
          throw Error("CANDIDATE_REHEARSAL_FOUNDER_PROJECTION_HOLD");
        }
      } finally {
        await probe.dispose();
      }
      await recheckAdmission();
      const runtime = new Miniflare(convertV4MiniflareOptions({
        host: "127.0.0.1", port: 0,
        workers: [
          {
            ...workerDefaults, ...storage, name: "candidate-core", script: core,
            bindings: {
              ...evaluatorRehearsal.coreBindings,
              // Explicit OPEN is confined to this nonce-gated, runner-local candidate runtime.
              APP_ENV: "production", MEMBER_MEDIA_BUCKET_IDENTITY: "pino-member-media-cutover-pap1017", PINO_GREENFIELD_INGRESS_MODE: "OPEN", CENTER_ID: centerId, MIGRATION_NAMES: migrations, RUN_NONCE: nonce, FIXTURE_GENERATION: fixtureGeneration,
              FOUNDER_EMAIL: founder.email, FOUNDER_PASSWORD: founder.password,
              STAFF_PASSWORD_PEPPER: founder.pepper, STAFF_REGISTRATION_PII_KEY: founder.registrationKey,
            },
            serviceBindings: {
              PRIVATE_TEAM: "candidate-team",
              EVALUATOR_EVIDENCE: evaluatorRehearsal.observe,
              ADMISSION: async request => {
                if (request.method !== "POST" || request.url !== "https://candidate-admission.invalid/recheck") {
                  return new Response(null, { status: 404 });
                }
                try {
                  await recheckAdmission();
                  return new Response(null, { status: 204 });
                } catch {
                  return new Response(null, { status: 403 });
                }
              },
            },
          },
          {
            ...workerDefaults, name: "candidate-team", script: team, compatibilityDate: "2026-08-11",
            bindings: {
              APP_ENV: "production", HO_PRODUCTION_ADMISSION: "enabled", HO_PRODUCTION_FOUNDER_USER_IDS: founderId,
            },
            serviceBindings: { PINO_BO_CORE: { name: "candidate-core", entrypoint: "BoAccessControlPlane" } },
          },
          ...evaluatorRehearsal.workers,
          {
            ...workerDefaults, name: "deny-network", outboundService: undefined,
            script: "export default { fetch() { return new Response(null, { status: 502 }); } };",
          },
        ],
      }));
      try {
        const response = await runtime.dispatchFetch("http://127.0.0.1/run-candidate-rehearsal", {
          method: "POST", headers: { "x-candidate-rehearsal-nonce": nonce }, redirect: "error",
        });
        if (response.status !== 200) throw Error("CANDIDATE_REHEARSAL_RUNTIME_HOLD");
        const receipt = await response.json();
        if (receipt.status !== "CANDIDATE_IDENTITY_AND_PRIVATE_MEDIA_VERIFIED") return receipt;
        try {
          await recheckAdmission();
          const decision = await evaluatorRehearsal.verify(await runtime.getWorker("candidate-evaluator"));
          return { ...receipt, status: "CANDIDATE_PROTECTED_REHEARSAL_VERIFIED", evaluator: decision };
        } catch {
          return { ...receipt, status: "HOLD", stage: "evaluator", reason: "CANDIDATE_EVALUATOR_REHEARSAL_HOLD" };
        }
      } finally {
        await runtime.dispose();
      }
    },
  });
}
