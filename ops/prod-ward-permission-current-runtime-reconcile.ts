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
export const SERVING_VERSION = "80898c37-e23f-4e31-a5d7-7989b6b83894";

export interface Metrics {
  row_count: number;
  shape_match_count: number;
  description: string | null;
  intent_total_count: number;
  intent_exact_count: number;
  audit_total_count: number;
  audit_exact_count: number;
}

export interface ReleaseFenceMetrics { permission_row_count:number; permission_shape_match_count:number; intent_total_count:number; audit_total_count:number; complete_pair_count:number; }

export type RepairState = "READY" | "READY_INTENT" | "AUDIT_PENDING" | "ALREADY_CURRENT" | "COMPLETE" | "BLOCKED";

function literal(value: string): string { return "'" + value.replaceAll("'", "''") + "'"; }
const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA_PATTERN=/^[0-9a-f]{40}$/;

function validateAuthority(coreSha:string,servingVersion:string):void{
  if(!SHA_PATTERN.test(coreSha)) throw new Error("coreSha invalid");
  if(!UUID_PATTERN.test(servingVersion)) throw new Error("servingVersion invalid");
}

function receiptPayloadJson(coreSha:string,servingVersion:string,mode:string):string{
  return `json_object(
    'repairKey',${literal(REPAIR_KEY)},
    'permissionKey',${literal(PERMISSION_KEY)},
    'fromDescription',${literal(STALE_DESCRIPTION)},
    'toDescription',${literal(CURRENT_DESCRIPTION)},
    'workflowCoreSha',${literal(coreSha)},
    'servingCoreSource',${literal(SERVING_CORE_SOURCE)},
    'servingVersion',${literal(servingVersion)},
    'mode',${literal(mode)}
  )`;
}

function exactReceiptPredicate(action:string,mode:string,coreSha:string,servingVersion:string):string{
  return `
      action=${literal(action)}
      AND environment='production'
      AND actor_type='founder'
      AND actor_id IS NULL
      AND subject_type='access_permission'
      AND subject_id=(SELECT id FROM access_permissions WHERE permission_key=${literal(PERMISSION_KEY)})
      AND outcome='succeeded'
      AND schema_version=1
      AND json(payload_json)=json(${receiptPayloadJson(coreSha,servingVersion,mode)})`;
}

function broadReceiptPredicate(action:string):string{
  return `
      action=${literal(action)}
      AND environment='production'
      AND json_valid(payload_json)=1
      AND EXISTS (
        SELECT 1 FROM json_tree(payload_json) AS repair_key_entry
        WHERE repair_key_entry.key='repairKey'
          AND repair_key_entry.type='text'
          AND repair_key_entry.value=${literal(REPAIR_KEY)}
      )`;
}

export function preflightPayload(coreSha:string,servingVersion:string): { sql: string } {
  validateAuthority(coreSha,servingVersion);
  return { sql: `
SELECT
  (SELECT COUNT(*) FROM access_permissions WHERE permission_key=${literal(PERMISSION_KEY)}) row_count,
  (SELECT COUNT(*) FROM access_permissions
    WHERE permission_key=${literal(PERMISSION_KEY)}
      AND domain=${literal(EXPECTED_DOMAIN)}
      AND display_label=${literal(EXPECTED_LABEL)}
      AND access_kind=${literal(EXPECTED_ACCESS_KIND)}
      AND surface_applicability=${literal(EXPECTED_SURFACE)}
      AND allowed_scopes_json=${literal(EXPECTED_SCOPES_JSON)}
      AND contextual_policy IS NULL) shape_match_count,
  (SELECT description FROM access_permissions WHERE permission_key=${literal(PERMISSION_KEY)}) description,
  (SELECT COUNT(*) FROM audit_events WHERE ${broadReceiptPredicate(INTENT_ACTION)}) intent_total_count,
  (SELECT COUNT(*) FROM audit_events WHERE ${exactReceiptPredicate(INTENT_ACTION,"current-serving-reconcile-intent",coreSha,servingVersion)}) intent_exact_count,
  (SELECT COUNT(*) FROM audit_events WHERE ${broadReceiptPredicate(AUDIT_ACTION)}) audit_total_count,
  (SELECT COUNT(*) FROM audit_events WHERE ${exactReceiptPredicate(AUDIT_ACTION,"current-serving-reconcile",coreSha,servingVersion)}) audit_exact_count;
` };
}

export function releaseFencePayload(): { sql: string } {
  return { sql: `
SELECT
  (SELECT COUNT(*) FROM access_permissions WHERE permission_key=${literal(PERMISSION_KEY)}) permission_row_count,
  (SELECT COUNT(*) FROM access_permissions
    WHERE permission_key=${literal(PERMISSION_KEY)}
      AND description=${literal(CURRENT_DESCRIPTION)}
      AND domain=${literal(EXPECTED_DOMAIN)}
      AND display_label=${literal(EXPECTED_LABEL)}
      AND access_kind=${literal(EXPECTED_ACCESS_KIND)}
      AND surface_applicability=${literal(EXPECTED_SURFACE)}
      AND allowed_scopes_json=${literal(EXPECTED_SCOPES_JSON)}
      AND contextual_policy IS NULL) permission_shape_match_count,
  (SELECT COUNT(*) FROM audit_events WHERE ${broadReceiptPredicate(INTENT_ACTION)}) intent_total_count,
  (SELECT COUNT(*) FROM audit_events WHERE ${broadReceiptPredicate(AUDIT_ACTION)}) audit_total_count,
  (SELECT COUNT(*) FROM audit_events i JOIN audit_events a ON a.subject_id=i.subject_id
    WHERE i.action=${literal(INTENT_ACTION)}
      AND i.environment='production'
      AND json_extract(i.payload_json,'$.repairKey')=${literal(REPAIR_KEY)}
      AND a.action=${literal(AUDIT_ACTION)}
      AND a.environment='production'
      AND json_extract(a.payload_json,'$.repairKey')=${literal(REPAIR_KEY)}
      AND i.actor_type='founder' AND i.actor_id IS NULL
      AND a.actor_type='founder' AND a.actor_id IS NULL
      AND i.subject_type='access_permission' AND a.subject_type='access_permission'
      AND i.outcome='succeeded' AND a.outcome='succeeded'
      AND i.schema_version=1 AND a.schema_version=1
      AND json_valid(i.payload_json)=1 AND json_valid(a.payload_json)=1
      AND json_type(i.payload_json,'$.workflowCoreSha')='text'
      AND json_type(a.payload_json,'$.workflowCoreSha')='text'
      AND length(CAST(json_extract(i.payload_json,'$.workflowCoreSha') AS BLOB))=40
      AND length(CAST(json_extract(a.payload_json,'$.workflowCoreSha') AS BLOB))=40
      AND instr(json_extract(i.payload_json,'$.workflowCoreSha'),char(0))=0
      AND instr(json_extract(a.payload_json,'$.workflowCoreSha'),char(0))=0
      AND json_extract(i.payload_json,'$.workflowCoreSha') NOT GLOB '*[^0-9a-f]*'
      AND json_extract(a.payload_json,'$.workflowCoreSha') NOT GLOB '*[^0-9a-f]*'
      AND json_extract(i.payload_json,'$.workflowCoreSha')=json_extract(a.payload_json,'$.workflowCoreSha')
      AND json(i.payload_json)=json(json_object(
        'repairKey',${literal(REPAIR_KEY)},
        'permissionKey',${literal(PERMISSION_KEY)},
        'fromDescription',${literal(STALE_DESCRIPTION)},
        'toDescription',${literal(CURRENT_DESCRIPTION)},
        'workflowCoreSha',json_extract(i.payload_json,'$.workflowCoreSha'),
        'servingCoreSource',${literal(SERVING_CORE_SOURCE)},
        'servingVersion',${literal(SERVING_VERSION)},
        'mode','current-serving-reconcile-intent'
      ))
      AND json(a.payload_json)=json(json_object(
        'repairKey',${literal(REPAIR_KEY)},
        'permissionKey',${literal(PERMISSION_KEY)},
        'fromDescription',${literal(STALE_DESCRIPTION)},
        'toDescription',${literal(CURRENT_DESCRIPTION)},
        'workflowCoreSha',json_extract(i.payload_json,'$.workflowCoreSha'),
        'servingCoreSource',${literal(SERVING_CORE_SOURCE)},
        'servingVersion',${literal(SERVING_VERSION)},
        'mode','current-serving-reconcile'
      ))
      AND i.subject_id=(SELECT id FROM access_permissions WHERE permission_key=${literal(PERMISSION_KEY)})
      AND (SELECT COUNT(*) FROM access_permissions WHERE permission_key=${literal(PERMISSION_KEY)})=1
      AND (SELECT COUNT(*) FROM access_permissions
        WHERE permission_key=${literal(PERMISSION_KEY)}
          AND description=${literal(CURRENT_DESCRIPTION)}
          AND domain=${literal(EXPECTED_DOMAIN)}
          AND display_label=${literal(EXPECTED_LABEL)}
          AND access_kind=${literal(EXPECTED_ACCESS_KIND)}
          AND surface_applicability=${literal(EXPECTED_SURFACE)}
          AND allowed_scopes_json=${literal(EXPECTED_SCOPES_JSON)}
          AND contextual_policy IS NULL)=1
  ) complete_pair_count;
` };
}

export function classifyReleaseFence(metrics:ReleaseFenceMetrics):"SAFE"|"BLOCKED"{
  if(metrics.permission_row_count!==1 || metrics.permission_shape_match_count!==1)return "BLOCKED";
  if(metrics.intent_total_count===0 && metrics.audit_total_count===0 && metrics.complete_pair_count===0)return "SAFE";
  if(metrics.intent_total_count===1 && metrics.audit_total_count===1 && metrics.complete_pair_count===1)return "SAFE";
  return "BLOCKED";
}

export function classify(metrics: Metrics): RepairState {
  if (metrics.row_count !== 1 || metrics.shape_match_count !== 1) return "BLOCKED";
  if (metrics.intent_total_count !== metrics.intent_exact_count || metrics.audit_total_count !== metrics.audit_exact_count) return "BLOCKED";
  const intent=metrics.intent_exact_count, audit=metrics.audit_exact_count;
  if (metrics.description === STALE_DESCRIPTION && intent === 0 && audit === 0) return "READY";
  if (metrics.description === STALE_DESCRIPTION && intent === 1 && audit === 0) return "READY_INTENT";
  if (metrics.description === CURRENT_DESCRIPTION && intent === 0 && audit === 0) return "ALREADY_CURRENT";
  if (metrics.description === CURRENT_DESCRIPTION && intent === 1 && audit === 0) return "AUDIT_PENDING";
  if (metrics.description === CURRENT_DESCRIPTION && intent === 1 && audit === 1) return "COMPLETE";
  return "BLOCKED";
}

function uuid7(now=Date.now()):string{
  const bytes=crypto.getRandomValues(new Uint8Array(16)); let t=now;
  for(let i=5;i>=0;i-=1){bytes[i]=t%256;t=Math.floor(t/256);}
  bytes[6]=0x70|(bytes[6]!&0x0f);bytes[8]=0x80|(bytes[8]!&0x3f);
  const h=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}

export function updatePayload(occurredAt: string, coreSha:string, servingVersion:string): { sql: string } {
  if (Number.isNaN(Date.parse(occurredAt))) throw new Error("occurredAt invalid");
  validateAuthority(coreSha,servingVersion);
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
  AND contextual_policy IS NULL
  AND EXISTS(
    SELECT 1 FROM audit_events
    WHERE ${exactReceiptPredicate(INTENT_ACTION,"current-serving-reconcile-intent",coreSha,servingVersion)}
  );
` };
}

export function intentPayload(occurredAt: string, coreSha: string, servingVersion: string): { sql: string } {
  if (Number.isNaN(Date.parse(occurredAt))) throw new Error("occurredAt invalid");
  validateAuthority(coreSha,servingVersion);
  const auditId=uuid7(), requestId=uuid7();
  return { sql: `
INSERT INTO audit_events(
  id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,
  outcome,environment,payload_json,schema_version
)
SELECT
  ${literal(auditId)},${literal(occurredAt)},${literal(requestId)},'founder',NULL,
  ${literal(INTENT_ACTION)},'access_permission',id,'succeeded','production',
  ${receiptPayloadJson(coreSha,servingVersion,"current-serving-reconcile-intent")},1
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
    WHERE ${broadReceiptPredicate(INTENT_ACTION)}
  );
` };
}

export function auditPayload(occurredAt: string, coreSha: string, servingVersion: string): { sql: string } {
  if (Number.isNaN(Date.parse(occurredAt))) throw new Error("occurredAt invalid");
  validateAuthority(coreSha,servingVersion);
  const auditId=uuid7(), requestId=uuid7();
  return { sql: `
INSERT INTO audit_events(
  id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,
  outcome,environment,payload_json,schema_version
)
SELECT
  ${literal(auditId)},${literal(occurredAt)},${literal(requestId)},'founder',NULL,
  ${literal(AUDIT_ACTION)},'access_permission',id,'succeeded','production',
  ${receiptPayloadJson(coreSha,servingVersion,"current-serving-reconcile")},1
FROM access_permissions
WHERE permission_key=${literal(PERMISSION_KEY)}
  AND description=${literal(CURRENT_DESCRIPTION)}
  AND domain=${literal(EXPECTED_DOMAIN)}
  AND display_label=${literal(EXPECTED_LABEL)}
  AND access_kind=${literal(EXPECTED_ACCESS_KIND)}
  AND surface_applicability=${literal(EXPECTED_SURFACE)}
  AND allowed_scopes_json=${literal(EXPECTED_SCOPES_JSON)}
  AND contextual_policy IS NULL
  AND EXISTS(
    SELECT 1 FROM audit_events
    WHERE ${exactReceiptPredicate(INTENT_ACTION,"current-serving-reconcile-intent",coreSha,servingVersion)}
  )
  AND NOT EXISTS(
    SELECT 1 FROM audit_events
    WHERE ${broadReceiptPredicate(AUDIT_ACTION)}
  );
` };
}

function metricsFromEnv():Metrics{
  const raw=process.env.REPAIR_METRICS_JSON;if(!raw)throw new Error("REPAIR_METRICS_JSON required");
  return JSON.parse(raw) as Metrics;
}
function authorityFromEnv():[string,string]{
  return [process.env.CORE_SHA??"",process.env.SERVING_VERSION??process.env.EXPECTED_SERVING_VERSION??""];
}
function cli():void{
  const mode=process.argv[2];
  const [coreSha,servingVersion]=authorityFromEnv();
  if(mode==="--preflight"){process.stdout.write(JSON.stringify(preflightPayload(coreSha,servingVersion)));return;}
  if(mode==="--classify"){process.stdout.write(classify(metricsFromEnv()));return;}
  if(mode==="--intent"){process.stdout.write(JSON.stringify(intentPayload(process.env.OCCURRED_AT??"",coreSha,servingVersion)));return;}
  if(mode==="--update"){process.stdout.write(JSON.stringify(updatePayload(process.env.OCCURRED_AT??"",coreSha,servingVersion)));return;}
  if(mode==="--audit"){process.stdout.write(JSON.stringify(auditPayload(process.env.OCCURRED_AT??"",coreSha,servingVersion)));return;}
  if(mode==="--release-fence"){process.stdout.write(JSON.stringify(releaseFencePayload()));return;}
  if(mode==="--classify-release-fence"){process.stdout.write(classifyReleaseFence(JSON.parse(process.env.RELEASE_FENCE_METRICS_JSON??"") as ReleaseFenceMetrics));return;}
  throw new Error("unknown mode");
}
if(import.meta.url===`file://${process.argv[1]}`)cli();
