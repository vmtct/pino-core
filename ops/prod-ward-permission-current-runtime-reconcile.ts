export const PERMISSION_KEY = "pinoria.wardrobe.view";
export const STALE_DESCRIPTION = "View learner-owned wearable variants and the current five-slot Pinoria loadout within Center scope.";
export const CURRENT_DESCRIPTION = "View learner-owned wearable variants and the current eight-slot Pinoria loadout within Center scope.";
export const EXPECTED_DOMAIN = "pinoria";
export const EXPECTED_LABEL = "View Pinoria Wardrobe";
export const EXPECTED_ACCESS_KIND = "read";
export const EXPECTED_SURFACE = "TOS";
export const EXPECTED_SCOPES_JSON = '["GLOBAL","CENTER"]';
export const INTENT_ACTION = "ACCESS_PERMISSION_METADATA_RECONCILE_INTENT";
export const AUDIT_ACTION = "ACCESS_PERMISSION_METADATA_RECONCILED";
export const REPAIR_KEY = "serving-core-f98f4-wardrobe-view-eight-slot";
export const SERVING_CORE_SOURCE = "f98f4b6dfc7aa710c0fae51d9da5143df2025db6";

export interface Metrics {
  row_count: number;
  shape_match_count: number;
  description: string | null;
  intent_count: number;
  audit_count: number;
}

export type RepairState = "READY" | "READY_INTENT" | "AUDIT_PENDING" | "ALREADY_CURRENT" | "COMPLETE" | "BLOCKED";

export function preflightPayload(): { sql: string } {
  return { sql: `
SELECT
  (SELECT COUNT(*) FROM access_permissions WHERE permission_key='${PERMISSION_KEY}') row_count,
  (SELECT COUNT(*) FROM access_permissions
    WHERE permission_key='${PERMISSION_KEY}'
      AND domain='${EXPECTED_DOMAIN}'
      AND display_label='${EXPECTED_LABEL}'
      AND access_kind='${EXPECTED_ACCESS_KIND}'
      AND surface_applicability='${EXPECTED_SURFACE}'
      AND allowed_scopes_json='${EXPECTED_SCOPES_JSON}'
      AND contextual_policy IS NULL) shape_match_count,
  (SELECT description FROM access_permissions WHERE permission_key='${PERMISSION_KEY}') description,
  (SELECT COUNT(*) FROM audit_events
    WHERE action='${INTENT_ACTION}'
      AND environment='production'
      AND json_extract(payload_json,'$.repairKey')='${REPAIR_KEY}') intent_count,
  (SELECT COUNT(*) FROM audit_events
    WHERE action='${AUDIT_ACTION}'
      AND environment='production'
      AND json_extract(payload_json,'$.repairKey')='${REPAIR_KEY}') audit_count;
` };
}

export function classify(metrics: Metrics): RepairState {
  if (metrics.row_count !== 1 || metrics.shape_match_count !== 1) return "BLOCKED";
  if (metrics.description === STALE_DESCRIPTION && metrics.intent_count === 0 && metrics.audit_count === 0) return "READY";
  if (metrics.description === STALE_DESCRIPTION && metrics.intent_count === 1 && metrics.audit_count === 0) return "READY_INTENT";
  if (metrics.description === CURRENT_DESCRIPTION && metrics.intent_count === 0 && metrics.audit_count === 0) return "ALREADY_CURRENT";
  if (metrics.description === CURRENT_DESCRIPTION && metrics.intent_count === 1 && metrics.audit_count === 0) return "AUDIT_PENDING";
  if (metrics.description === CURRENT_DESCRIPTION && metrics.intent_count === 1 && metrics.audit_count === 1) return "COMPLETE";
  return "BLOCKED";
}

function literal(value: string): string { return "'" + value.replaceAll("'", "''") + "'"; }
const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function uuid7(now=Date.now()):string{
  const bytes=crypto.getRandomValues(new Uint8Array(16)); let t=now;
  for(let i=5;i>=0;i-=1){bytes[i]=t%256;t=Math.floor(t/256);}
  bytes[6]=0x70|(bytes[6]!&0x0f);bytes[8]=0x80|(bytes[8]!&0x3f);
  const h=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}

export function updatePayload(occurredAt: string): { sql: string } {
  if (Number.isNaN(Date.parse(occurredAt))) throw new Error("occurredAt invalid");
  return { sql: `
UPDATE access_permissions
SET description=${literal(CURRENT_DESCRIPTION)}, updated_at=${literal(occurredAt)}
WHERE permission_key=${literal(PERMISSION_KEY)}
  AND description=${literal(STALE_DESCRIPTION)}
  AND domain=${literal(EXPECTED_DOMAIN)}
  AND display_label=${literal(EXPECTED_LABEL)}
  AND access_kind=${literal(EXPECTED_ACCESS_KIND)}
  AND surface_applicability=${literal(EXPECTED_SURFACE)}
  AND allowed_scopes_json=${literal(EXPECTED_SCOPES_JSON)}
  AND contextual_policy IS NULL;
` };
}


export function intentPayload(occurredAt: string, coreSha: string, servingVersion: string): { sql: string } {
  if (Number.isNaN(Date.parse(occurredAt))) throw new Error("occurredAt invalid");
  if (!/^[0-9a-f]{40}$/.test(coreSha)) throw new Error("coreSha invalid");
  if (!UUID_PATTERN.test(servingVersion)) throw new Error("servingVersion invalid");
  const auditId=uuid7(), requestId=uuid7();
  return { sql: `
INSERT INTO audit_events(
  id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,
  outcome,environment,payload_json,schema_version
)
SELECT
  ${literal(auditId)},${literal(occurredAt)},${literal(requestId)},'founder',NULL,
  ${literal(INTENT_ACTION)},'access_permission',id,'succeeded','production',
  json_object(
    'repairKey',${literal(REPAIR_KEY)},
    'permissionKey',${literal(PERMISSION_KEY)},
    'fromDescription',${literal(STALE_DESCRIPTION)},
    'toDescription',${literal(CURRENT_DESCRIPTION)},
    'workflowCoreSha',${literal(coreSha)},
    'servingCoreSource',${literal(SERVING_CORE_SOURCE)},
    'servingVersion',${literal(servingVersion)},
    'mode','current-serving-reconcile-intent'
  ),1
FROM access_permissions
WHERE permission_key=${literal(PERMISSION_KEY)}
  AND description=${literal(STALE_DESCRIPTION)}
  AND domain=${literal(EXPECTED_DOMAIN)}
  AND display_label=${literal(EXPECTED_LABEL)}
  AND access_kind=${literal(EXPECTED_ACCESS_KIND)}
  AND surface_applicability=${literal(EXPECTED_SURFACE)}
  AND allowed_scopes_json=${literal(EXPECTED_SCOPES_JSON)}
  AND contextual_policy IS NULL
  AND NOT EXISTS(
    SELECT 1 FROM audit_events
    WHERE action=${literal(INTENT_ACTION)}
      AND environment='production'
      AND json_extract(payload_json,'$.repairKey')=${literal(REPAIR_KEY)}
  );
` };
}

export function auditPayload(occurredAt: string, coreSha: string, servingVersion: string): { sql: string } {
  if (Number.isNaN(Date.parse(occurredAt))) throw new Error("occurredAt invalid");
  if (!/^[0-9a-f]{40}$/.test(coreSha)) throw new Error("coreSha invalid");
  if (!UUID_PATTERN.test(servingVersion)) throw new Error("servingVersion invalid");
  const auditId=uuid7(), requestId=uuid7();
  return { sql: `
INSERT INTO audit_events(
  id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,
  outcome,environment,payload_json,schema_version
)
SELECT
  ${literal(auditId)},${literal(occurredAt)},${literal(requestId)},'founder',NULL,
  ${literal(AUDIT_ACTION)},'access_permission',id,'succeeded','production',
  json_object(
    'repairKey',${literal(REPAIR_KEY)},
    'permissionKey',${literal(PERMISSION_KEY)},
    'fromDescription',${literal(STALE_DESCRIPTION)},
    'toDescription',${literal(CURRENT_DESCRIPTION)},
    'workflowCoreSha',${literal(coreSha)},
    'servingCoreSource',${literal(SERVING_CORE_SOURCE)},
    'servingVersion',${literal(servingVersion)},
    'mode','current-serving-reconcile'
  ),1
FROM access_permissions
WHERE permission_key=${literal(PERMISSION_KEY)}
  AND description=${literal(CURRENT_DESCRIPTION)}
  AND domain=${literal(EXPECTED_DOMAIN)}
  AND display_label=${literal(EXPECTED_LABEL)}
  AND access_kind=${literal(EXPECTED_ACCESS_KIND)}
  AND surface_applicability=${literal(EXPECTED_SURFACE)}
  AND allowed_scopes_json=${literal(EXPECTED_SCOPES_JSON)}
  AND contextual_policy IS NULL
  AND NOT EXISTS(
    SELECT 1 FROM audit_events
    WHERE action=${literal(AUDIT_ACTION)}
      AND environment='production'
      AND json_extract(payload_json,'$.repairKey')=${literal(REPAIR_KEY)}
  );
` };
}

function metricsFromEnv():Metrics{
  const raw=process.env.REPAIR_METRICS_JSON;if(!raw)throw new Error("REPAIR_METRICS_JSON required");
  return JSON.parse(raw) as Metrics;
}
function cli():void{
  const mode=process.argv[2];
  if(mode==="--preflight"){process.stdout.write(JSON.stringify(preflightPayload()));return;}
  if(mode==="--classify"){process.stdout.write(classify(metricsFromEnv()));return;}
  if(mode==="--intent"){process.stdout.write(JSON.stringify(intentPayload(process.env.OCCURRED_AT??"",process.env.CORE_SHA??"",process.env.SERVING_VERSION??"")));return;}
  if(mode==="--update"){process.stdout.write(JSON.stringify(updatePayload(process.env.OCCURRED_AT??"")));return;}
  if(mode==="--audit"){process.stdout.write(JSON.stringify(auditPayload(process.env.OCCURRED_AT??"",process.env.CORE_SHA??"",process.env.SERVING_VERSION??"")));return;}
  throw new Error("unknown mode");
}
if(import.meta.url===`file://${process.argv[1]}`)cli();
