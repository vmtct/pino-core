import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { ensureRitualStagingOperator } from "./pinoria-companion-ritual-staging-operator";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";

interface ProbeEnv { DB: D1Database }

// Read-only diagnostic; explicit existing canonical IDs are required.
// This is not a login, grant, fixture producer, or authenticated G4 proof.
const userId = parseCanonicalId<"access_user">(process.env.PINO_STAGING_RITUAL_USER_ID ?? "");
const centerId = parseCanonicalId<"center">(process.env.PINO_STAGING_RITUAL_CENTER_ID ?? "");
const roleId = parseCanonicalId<"access_role">(process.env.PINO_STAGING_RITUAL_ROLE_ID ?? "");
const platform = await getPlatformProxy<ProbeEnv>({
  configPath: "ops/wrangler.workforce-onboarding-staging.jsonc",
  remoteBindings: true,
  persist: false,
  envFiles: [],
});

try {
  const db = platform.env.DB;
  if (!db) throw new Error("STAGING_DB_BINDING_UNAVAILABLE");
  const { target, operatorTransition } = await ensureRitualStagingOperator({
    db, context: createRequestContext("staging"), userId, centerId, roleId,
  });
  console.log(JSON.stringify({
    status: "READ_ONLY_PREREQUISITE_PASS",
    operatorTransition,
    centerId,
    roleId,
    assignmentId: target.assignment_id,
    finalizationId: target.finalization_id,
    permissionKey: "pinoria.companion.ritual",
  }));
} finally {
  await platform.dispose();
}
