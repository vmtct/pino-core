import { getPlatformProxy } from "wrangler";
import {
  bootstrapGovernedStagingInitialCenter,
  type GovernedStagingInitialCenterBootstrapInput,
} from "../src/modules/center/application/governed-staging-bootstrap";

interface BootstrapEnv { DB: D1Database }

interface BootstrapDependencies {
  getPlatformProxy?: typeof getPlatformProxy;
  input?: GovernedStagingInitialCenterBootstrapInput;
}

export async function bootstrapStagingInitialCenter(dependencies: BootstrapDependencies = {}) {
  const createProxy = dependencies.getPlatformProxy ?? getPlatformProxy;
  const input = dependencies.input ?? executionInputFromEnvironment();
  const platform = await createProxy<BootstrapEnv>({
    configPath: "ops/wrangler.workforce-onboarding-staging.jsonc",
    remoteBindings: true,
    persist: false,
    envFiles: [],
  });
  try {
    const db = platform.env.DB;
    if (!db) throw new Error("STAGING_D1_BINDING_UNAVAILABLE");
    return await bootstrapGovernedStagingInitialCenter(db, input);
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

if (import.meta.url === new URL(process.argv[1] ?? "", "file:").href) {
  bootstrapStagingInitialCenter().then((result) => console.log(JSON.stringify(result))).catch((error) => {
    console.error(error instanceof Error ? error.message : "STAGING_INITIAL_CENTER_BOOTSTRAP_FAILED");
    process.exitCode = 1;
  });
}
