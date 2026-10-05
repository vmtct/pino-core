import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import { permissionRegistryRevision } from "../src/modules/access-control/application/permission-registry-revision";

export const REGISTRY_V2_AUTHORITY = "CODE_SEMANTICS_D1_IDENTITY_ONLY_V2";
export const INVENTORY_SQL = "SELECT permission_key FROM access_permissions ORDER BY permission_key";

type Query = { sql: string; params: unknown[] };
export type ProvisionPlan = {
  schemaVersion: 1;
  authority: typeof REGISTRY_V2_AUTHORITY;
  sourceCount: number;
  persistedCount: number;
  missingCount: number;
  missingKeys: string[];
  unknownPersistedKeys: string[];
};

function readPersistedKeys(raw = process.env.PERSISTED_PERMISSION_KEYS_JSON ?? ""): string[] {
  if (!raw) throw new Error("PERSISTED_PERMISSION_KEYS_JSON required");
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.some((value) => typeof value !== "string")) {
    throw new Error("PERSISTED_PERMISSION_KEYS_JSON must be a JSON string array");
  }
  return [...new Set(parsed as string[])].sort();
}

export function planPermissionIdentityProvision(persistedKeys: readonly string[]): ProvisionPlan {
  const canonicalKeys = PERMISSION_REGISTRY.map((definition) => definition.key);
  const canonical = new Set(canonicalKeys);
  const persisted = new Set(persistedKeys);
  const missingKeys = canonicalKeys.filter((key) => !persisted.has(key)).sort();
  const unknownPersistedKeys = [...persisted].filter((key) => !canonical.has(key)).sort();
  return {
    schemaVersion: 1,
    authority: REGISTRY_V2_AUTHORITY,
    sourceCount: canonicalKeys.length,
    persistedCount: persisted.size,
    missingCount: missingKeys.length,
    missingKeys,
    unknownPersistedKeys,
  };
}

export async function provisionQueries(
  persistedKeys: readonly string[],
  occurredAt: string,
  requestId: string,
): Promise<{ plan: ProvisionPlan; registryRevision: string; queries: Query[]; receiptQuery: Query }> {
  if (Number.isNaN(Date.parse(occurredAt))) throw new Error("OCCURRED_AT invalid");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(requestId)) throw new Error("REQUEST_ID must be UUID-shaped");
  const plan = planPermissionIdentityProvision(persistedKeys);
  const missing = new Set(plan.missingKeys);
  const queries = PERMISSION_REGISTRY
    .filter((definition) => missing.has(definition.key))
    .map((definition): Query => ({
      sql: `INSERT INTO access_permissions (id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(permission_key) DO NOTHING`,
      params: [
        createCanonicalId<"access_permission">(),
        definition.key,
        definition.domain,
        definition.displayLabel,
        definition.description,
        definition.accessKind,
        definition.surfaceApplicability,
        JSON.stringify(definition.allowedScopes),
        definition.contextualPolicy,
        occurredAt,
        occurredAt,
      ],
    }));
  const registryRevision = await permissionRegistryRevision();
  const receiptQuery: Query = {
    sql: `INSERT INTO access_permission_registry_revisions (registry_revision,source_definition_count,previous_persisted_count,new_persisted_count,added_keys_json,reconciled_at,reconciled_request_id) VALUES (?,?,?,?,?,?,?) ON CONFLICT(registry_revision) DO NOTHING`,
    params: [
      registryRevision,
      plan.sourceCount,
      plan.persistedCount,
      plan.persistedCount + plan.missingCount,
      JSON.stringify(plan.missingKeys),
      occurredAt,
      requestId,
    ],
  };
  return { plan, registryRevision, queries, receiptQuery };
}

export function verifyPermissionIdentityProvision(persistedKeys: readonly string[]) {
  const plan = planPermissionIdentityProvision(persistedKeys);
  if (plan.missingCount !== 0) throw new Error(`PERMISSION_IDENTITY_PROVISION_INCOMPLETE:${plan.missingKeys.join(",")}`);
  return { status: "PASS" as const, ...plan };
}

async function cli(): Promise<void> {
  const mode = process.argv[2];
  if (mode === "--inventory-query") {
    process.stdout.write(JSON.stringify({ sql: INVENTORY_SQL }));
    return;
  }
  const keys = readPersistedKeys();
  if (mode === "--plan") {
    process.stdout.write(JSON.stringify(planPermissionIdentityProvision(keys)));
    return;
  }
  if (mode === "--queries") {
    const result = await provisionQueries(keys, process.env.OCCURRED_AT ?? "", process.env.REQUEST_ID ?? "");
    process.stdout.write(JSON.stringify(result));
    return;
  }
  if (mode === "--verify") {
    process.stdout.write(JSON.stringify(verifyPermissionIdentityProvision(keys)));
    return;
  }
  throw new Error("unknown mode");
}

if (import.meta.url === `file://${process.argv[1]}`) await cli();
