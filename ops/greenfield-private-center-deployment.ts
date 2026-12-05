// PAP-1017: materialize the private Workflow config for a single admitted window.
// This module performs no IO. The caller establishes the approved window and
// exact source, stores the config beside the base config, and controls deploy.
import { pinCleanCutoverCenterPlan } from "./greenfield-initial-center-bootstrap-plan";
import { parsePrivateCenterWindow } from "./greenfield-private-center-window";

const name = "pino-core-pap1017-private-center";
const candidateDb = "b7c0f18c-afc2-4f2c-beed-949838d9bbfd";
const base = {
  name,
  main: "greenfield-private-center-workflow.ts",
  account_id: "952c3c8a236f8e4cbcf6ee10b86ad70c",
  compatibility_date: "2026-08-13",
  workers_dev: false,
  preview_urls: false,
  routes: [],
  triggers: { crons: [] },
  d1_databases: [{
    binding: "DB",
    database_name: "pino-core-cutover-20261127-pap1017",
    database_id: candidateDb,
  }],
  workflows: [{ binding: "CENTER_WORKFLOW", name, class_name: "PrivateCenterWorkflow" }],
};
const exactBase = JSON.stringify(base);

export function preparePrivateCenterDeployment(baseConfig: unknown, rawWindow: string) {
  if (JSON.stringify(baseConfig) !== exactBase) throw Error("PRIVATE_CENTER_CONFIG_DRIFT");
  const window = parsePrivateCenterWindow(rawWindow);
  if (window.plan.mode !== "GREENFIELD_CLEAN_CUTOVER" || window.plan.candidateDb !== candidateDb) {
    throw Error("PRIVATE_CENTER_CONFIG_TARGET_DRIFT");
  }
  const { x, y } = window.publicKey;
  const payload = JSON.stringify({
    instanceId: window.instanceId,
    migrationDigest: window.migrationDigest,
    migrations: window.migrations,
    publicKey: { kty: "EC", crv: "P-256", x, y },
    plan: pinCleanCutoverCenterPlan(window.plan),
  });
  // Full migration parity can exceed Cloudflare's limit for a text variable.
  return {
    ...JSON.parse(exactBase) as typeof base,
    define: { PINO_PRIVATE_CENTER_WINDOW: JSON.stringify(payload) },
  };
}
