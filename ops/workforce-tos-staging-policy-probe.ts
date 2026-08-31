import { getPlatformProxy } from "wrangler";
import { createPolicyDefinitionRegistry } from "../src/app/policy-definition-registry";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { PolicyService } from "../src/modules/policy-center/application/policy-service";
import type { PolicyDefinition } from "../src/modules/policy-center/domain/policy";
import {
  WORKFORCE_AVAILABILITY_POLICY,
  WORKFORCE_TIMEKEEPING_POLICY,
} from "../src/modules/workforce/domain/policy";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { commandReplayEvidence } from "../src/transport/command-replay-evidence";

interface ProbeEnv { DB: D1Database }
interface BootstrapRow { founder_user_id: string; normalized_email: string }
interface CenterRow { id: string; status: string }
interface StreamRow { id: string; revision: number }
interface VersionRow {
  id: string;
  version: number;
  stored_state: "DRAFT" | "PUBLISHED";
  effective_from: string | null;
  effective_until: string | null;
  payload_json: string;
}

const CENTER_KEY = "staging-workforce-planning-probe";
const ALLOW_FROM = "2026-08-23T17:00:00.000Z";
const DENY_FROM = "2026-08-31T17:00:00.000Z";
const context = createRequestContext("staging");
const platform = await getPlatformProxy<ProbeEnv>({
  configPath: "ops/wrangler.workforce-onboarding-staging.jsonc",
  remoteBindings: true,
  persist: false,
  envFiles: [],
});

try {
  const db = platform.env.DB;
  assert(db, "STAGING_DB_BINDING_UNAVAILABLE");
  const bootstrap = await db.prepare(`SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'`).first<BootstrapRow>();
  assert(bootstrap, "STAGING_FOUNDER_BOOTSTRAP_MISSING");
  const center = await db.prepare(`SELECT id,status FROM centers WHERE center_key=?`).bind(CENTER_KEY).first<CenterRow>();
  assert(center?.status === "active", "STAGING_WORKFORCE_CENTER_MISSING_OR_INACTIVE");
  const founder: AccessPrincipal = {
    userId: parseCanonicalId<"access_user">(bootstrap.founder_user_id),
    staffMemberId: null,
    externalProvider: "cloudflare_access",
    externalSubject: "workforce-tos-staging-policy-reconciler",
    email: bootstrap.normalized_email,
  };
  const centerId = parseCanonicalId<"center">(center.id);
  const policies = new PolicyService(db, new AccessService(db), createPolicyDefinitionRegistry());

  await reconcilePolicy(db, policies, founder, centerId, WORKFORCE_AVAILABILITY_POLICY, { allowedActions: ["EDIT", "SUBMIT"] });
  await reconcilePolicy(db, policies, founder, centerId, WORKFORCE_TIMEKEEPING_POLICY, { allowedActions: ["CHECK_IN", "CHECK_OUT"] });

  console.log(JSON.stringify({
    status: "PASS",
    centerId,
    allowFrom: ALLOW_FROM,
    denyFrom: DENY_FROM,
    policies: [WORKFORCE_AVAILABILITY_POLICY.key, WORKFORCE_TIMEKEEPING_POLICY.key],
  }));
} finally {
  await platform.dispose();
}

async function reconcilePolicy<T>(
  db: D1Database,
  service: PolicyService,
  principal: AccessPrincipal,
  centerId: CanonicalId<"center">,
  definition: PolicyDefinition<T>,
  allowValue: T,
): Promise<void> {
  const denyValue = { allowedActions: [] } as T;
  let state = await readState(db, definition, centerId);
  if (!state.stream) {
    const allowCreateBody={value:allowValue,changeReason:"Governed staging Workforce TOS E2E allow window",expectedRevision:0};
    const draft = await service.createDraft(context, principal, definition, { type: "CENTER", id: centerId }, {
      ...await probeReplay(definition,"create-allow",allowCreateBody),
      value: allowValue,
      changeReason: "Governed staging Workforce TOS E2E allow window",
      expectedRevision: 0,
    });
    await service.publish(context, principal, definition, draft.versionId, { ...await probeReplay(definition,"publish-allow",{effectiveFrom:ALLOW_FROM,expectedRevision:draft.revision}), effectiveFrom: ALLOW_FROM, expectedRevision: draft.revision });
    state = await readState(db, definition, centerId);
  }

  assert(state.stream, `${definition.key}_STREAM_MISSING_AFTER_CREATE`);
  if (state.versions.length === 1 && isDraft(state.versions[0], allowValue)) {
    await service.publish(context, principal, definition, parseCanonicalId<"policy_version">(state.versions[0]!.id), {
      ...await probeReplay(definition,"publish-allow",{effectiveFrom:ALLOW_FROM,expectedRevision:state.stream.revision}),
      effectiveFrom: ALLOW_FROM,
      expectedRevision: state.stream.revision,
    });
    state = await readState(db, definition, centerId);
  }

  if (state.versions.length === 1 && isPublishedAllow(state.versions[0], allowValue)) {
    const denyCreateBody={value:denyValue,changeReason:"Bound governed staging Workforce TOS E2E window with future deny",expectedRevision:state.stream!.revision};
    const draft = await service.createDraft(context, principal, definition, { type: "CENTER", id: centerId }, {
      ...await probeReplay(definition,"create-deny",denyCreateBody),
      value: denyValue,
      changeReason: "Bound governed staging Workforce TOS E2E window with future deny",
      expectedRevision: state.stream!.revision,
    });
    state = await readState(db, definition, centerId);
    assert(state.versions.length === 2 && isDraft(state.versions[1], denyValue), `${definition.key}_DENY_DRAFT_DRIFT`);
    await service.publish(context, principal, definition, draft.versionId, { ...await probeReplay(definition,"publish-deny",{effectiveFrom:DENY_FROM,expectedRevision:draft.revision}), effectiveFrom: DENY_FROM, expectedRevision: draft.revision });
    state = await readState(db, definition, centerId);
  } else if (state.versions.length === 2 && isPublishedAllow(state.versions[0], allowValue) && isDraft(state.versions[1], denyValue)) {
    await service.publish(context, principal, definition, parseCanonicalId<"policy_version">(state.versions[1]!.id), {
      ...await probeReplay(definition,"publish-deny",{effectiveFrom:DENY_FROM,expectedRevision:state.stream!.revision}),
      effectiveFrom: DENY_FROM,
      expectedRevision: state.stream!.revision,
    });
    state = await readState(db, definition, centerId);
  }

  assert(state.versions.length === 2, `${definition.key}_VERSION_COUNT_DRIFT`);
  assert(isPublishedAllow(state.versions[0], allowValue), `${definition.key}_ALLOW_VERSION_DRIFT`);
  assert(state.versions[0]!.effective_until === DENY_FROM, `${definition.key}_ALLOW_BOUNDARY_DRIFT`);
  assert(isPublishedDeny(state.versions[1]), `${definition.key}_DENY_VERSION_DRIFT`);
}

async function readState<T>(db: D1Database, definition: PolicyDefinition<T>, centerId: CanonicalId<"center">): Promise<{ stream: StreamRow | null; versions: VersionRow[] }> {
  const stream = await db.prepare(`SELECT id,revision FROM policy_streams WHERE domain=? AND policy_key=? AND target_type='CENTER' AND target_id=?`)
    .bind(definition.domain, definition.key, centerId).first<StreamRow>();
  if (!stream) return { stream: null, versions: [] };
  const versions = await db.prepare(`SELECT id,version,stored_state,effective_from,effective_until,payload_json FROM policy_versions WHERE stream_id=? ORDER BY version,id`)
    .bind(stream.id).all<VersionRow>();
  return { stream, versions: versions.results };
}

function isDraft<T>(row: VersionRow | undefined, value: T): boolean {
  return Boolean(row && row.stored_state === "DRAFT" && row.effective_from === null && samePayload(row, value));
}
function isPublishedAllow<T>(row: VersionRow | undefined, value: T): boolean {
  return Boolean(row && row.stored_state === "PUBLISHED" && row.effective_from === ALLOW_FROM && samePayload(row, value));
}
function isPublishedDeny(row: VersionRow | undefined): boolean {
  return Boolean(row && row.stored_state === "PUBLISHED" && row.effective_from === DENY_FROM && row.effective_until === null && samePayload(row, { allowedActions: [] }));
}
function samePayload(row: VersionRow, value: unknown): boolean {
  try { return JSON.stringify(JSON.parse(row.payload_json)) === JSON.stringify(value); } catch { return false; }
}
function assert(value: unknown, code: string): asserts value { if (!value) throw new Error(code); }

async function probeReplay(definition:PolicyDefinition<unknown>,phase:string,body:Readonly<Record<string,unknown>>){return commandReplayEvidence({method:"POST",path:`ops/workforce-policy/${definition.key}/${phase}`,idempotencyKey:`workforce-policy-probe:${definition.key}:${phase}`,body});}
