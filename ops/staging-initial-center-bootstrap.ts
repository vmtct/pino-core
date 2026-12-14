import { getPlatformProxy } from "wrangler";
import {
  bootstrapGovernedStagingInitialCenter,
  bootstrapGovernedStagingThnCenter,
  type GovernedStagingInitialCenterBootstrapInput,
  type GovernedStagingThnCenterBootstrapInput,
} from "../src/modules/center/application/governed-staging-bootstrap";

interface BootstrapEnv { DB: D1Database }

interface BootstrapDependencies {
  getPlatformProxy?: typeof getPlatformProxy;
  input?: GovernedStagingInitialCenterBootstrapInput;
}

export async function bootstrapStagingInitialCenter(dependencies: BootstrapDependencies = {}) {
  const input = dependencies.input ?? executionInputFromEnvironment();
  return withStagingDb(dependencies.getPlatformProxy ?? getPlatformProxy, db => bootstrapGovernedStagingInitialCenter(db, input));
}

export async function bootstrapStagingThnCenter(input: GovernedStagingThnCenterBootstrapInput, createProxy = getPlatformProxy) {
  return withStagingDb(createProxy, db => bootstrapGovernedStagingThnCenter(db, input));
}

async function withStagingDb<T>(createProxy: typeof getPlatformProxy, run: (db: D1Database) => Promise<T>): Promise<T> {
  const platform = await createProxy<BootstrapEnv>({
    configPath: "ops/wrangler.workforce-onboarding-staging.jsonc",
    remoteBindings: true,
    persist: false,
    envFiles: [],
  });
  try {
    const db = platform.env.DB;
    if (!db) throw new Error("STAGING_D1_BINDING_UNAVAILABLE");
    return await run(db);
  } finally {
    await platform.dispose();
  }
}

function executionInputFromEnvironment(): GovernedStagingInitialCenterBootstrapInput {
  const coreSha = requiredEnvironment("CORE_SHA");
  const issue = Number(requiredEnvironment("ISSUE_NUMBER"));
  const workflowRunId = requiredEnvironment("GITHUB_RUN_ID");
  if (!Number.isSafeInteger(issue) || issue <= 0) throw new Error("INVALID_FOUNDER_ISSUE_NUMBER");
  return { coreSha, founderIssueNumber: issue, workflowRunId };
}

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`MISSING_${name}`);
  return value;
}

async function executeAuthorizedOperation() {
  const operation = process.env.BOOTSTRAP_OPERATION ?? "INITIAL";
  if (operation === "INITIAL") return bootstrapStagingInitialCenter();
  if (operation === "THN") {
    return bootstrapStagingThnCenter({ ...executionInputFromEnvironment(), expectedCurrentCenterId: requiredEnvironment("EXPECTED_CURRENT_CENTER_ID") });
  }
  throw new Error("UNAUTHORIZED_BOOTSTRAP_OPERATION");
}

if (import.meta.url === new URL(process.argv[1] ?? "", "file:").href) {
  executeAuthorizedOperation().then((result) => console.log(JSON.stringify(result))).catch((error) => {
    console.error(error instanceof Error ? error.message : "STAGING_INITIAL_CENTER_BOOTSTRAP_FAILED");
    process.exitCode = 1;
  });
}
