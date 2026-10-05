export const PERMISSION_KEY = "pinoria.ward.catalog.view";
export const STALE_SCOPES_JSON = '["GLOBAL"]';
export const CURRENT_SCOPES_JSON = '["GLOBAL","CENTER"]';
export const EXPECTED_DOMAIN = "pinoria";
export const EXPECTED_LABEL = "View Ward catalog";
export const EXPECTED_DESCRIPTION = "View canonical Pinoria wearable items, variants, render metadata, lifecycle, and downstream usage.";
export const EXPECTED_ACCESS_KIND = "read";
export const EXPECTED_SURFACE = "BO";
export const INTENT_ACTION = "ACCESS_PERMISSION_SCOPE_RECONCILE_INTENT";
export const AUDIT_ACTION = "ACCESS_PERMISSION_SCOPE_RECONCILED";
export const REPAIR_KEY = "serving-core-ff0757-ward-catalog-center-scope";
export const SERVING_CORE_SOURCE = "ff0757a1c3ea3afc9b1712fb8ea36ed0900750bf";
export const SERVING_VERSION = "fb714b8c-0778-4172-9bc5-2ed9c58e4056";

export interface Metrics {
  row_count: number;
  base_shape_match_count: number;
  allowed_scopes_json: string | null;
  intent_total_count: number;
  intent_exact_count: number;
  audit_total_count: number;
  audit_exact_count: number;
}
export type RepairState = "READY" | "READY_INTENT" | "AUDIT_PENDING" | "ALREADY_CURRENT" | "COMPLETE" | "BLOCKED";

function literal(value: string): string { return "'" + value.replaceAll("'", "''") + "'"; }
const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA_PATTERN=/^[0-9a-f]{40}$/;

function validateAuthority(coreSha:string,servingVersion:string):void{
  if(!SHA_PATTERN.test(coreSha)) throw new Error("coreSha invalid");
  if(!UUID_PATTERN.test(servingVersion)) throw new Error("servingVersion invalid");
}
function baseShapePredicate():string{return `permission_key=${literal(PERMISSION_KEY)} AND domain=${literal(EXPECTED_DOMAIN)} AND display_label=${literal(EXPECTED_LABEL)} AND description=${literal(EXPECTED_DESCRIPTION)} AND access_kind=${literal(EXPECTED_ACCESS_KIND)} AND surface_applicability=${literal(EXPECTED_SURFACE)} AND contextual_policy IS NULL`;}
function receiptPayloadJson(coreSha:string,servingVersion:string,mode:string):string{
  return `json_object('repairKey',${literal(REPAIR_KEY)},'permissionKey',${literal(PERMISSION_KEY)},'fromScopesJson',${literal(STALE_SCOPES_JSON)},'toScopesJson',${literal(CURRENT_SCOPES_JSON)},'workflowCoreSha',${literal(coreSha)},'servingCoreSource',${literal(SERVING_CORE_SOURCE)},'servingVersion',${literal(servingVersion)},'mode',${literal(mode)})`;
}
function exactReceiptPredicate(action:string,mode:string,coreSha:string,servingVersion:string):string{
  return `action=${literal(action)} AND environment='production' AND actor_type='founder' AND actor_id IS NULL AND subject_type='access_permission' AND subject_id=(SELECT id FROM access_permissions WHERE permission_key=${literal(PERMISSION_KEY)}) AND outcome='succeeded' AND schema_version=1 AND json(payload_json)=json(${receiptPayloadJson(coreSha,servingVersion,mode)})`;
}
function broadReceiptPredicate(action:string):string{
  return `action=${literal(action)} AND environment='production' AND json_valid(payload_json)=1 AND EXISTS (SELECT 1 FROM json_tree(payload_json) AS repair_key_entry WHERE repair_key_entry.key='repairKey' AND repair_key_entry.type='text' AND repair_key_entry.value=${literal(REPAIR_KEY)})`;
}

export function preflightPayload(coreSha:string,servingVersion:string):{sql:string}{
  validateAuthority(coreSha,servingVersion);
  return{sql:`SELECT
    (SELECT COUNT(*) FROM access_permissions WHERE permission_key=${literal(PERMISSION_KEY)}) row_count,
    (SELECT COUNT(*) FROM access_permissions WHERE ${baseShapePredicate()}) base_shape_match_count,
    (SELECT allowed_scopes_json FROM access_permissions WHERE permission_key=${literal(PERMISSION_KEY)}) allowed_scopes_json,
    (SELECT COUNT(*) FROM audit_events WHERE ${broadReceiptPredicate(INTENT_ACTION)}) intent_total_count,
    (SELECT COUNT(*) FROM audit_events WHERE ${exactReceiptPredicate(INTENT_ACTION,"current-serving-scope-reconcile-intent",coreSha,servingVersion)}) intent_exact_count,
    (SELECT COUNT(*) FROM audit_events WHERE ${broadReceiptPredicate(AUDIT_ACTION)}) audit_total_count,
    (SELECT COUNT(*) FROM audit_events WHERE ${exactReceiptPredicate(AUDIT_ACTION,"current-serving-scope-reconcile",coreSha,servingVersion)}) audit_exact_count;`};
}

export function classify(metrics:Metrics):RepairState{
  if(metrics.row_count!==1||metrics.base_shape_match_count!==1)return"BLOCKED";
  if(metrics.intent_total_count!==metrics.intent_exact_count||metrics.audit_total_count!==metrics.audit_exact_count)return"BLOCKED";
  const intent=metrics.intent_exact_count,audit=metrics.audit_exact_count;
  if(metrics.allowed_scopes_json===STALE_SCOPES_JSON&&intent===0&&audit===0)return"READY";
  if(metrics.allowed_scopes_json===STALE_SCOPES_JSON&&intent===1&&audit===0)return"READY_INTENT";
  if(metrics.allowed_scopes_json===CURRENT_SCOPES_JSON&&intent===0&&audit===0)return"ALREADY_CURRENT";
  if(metrics.allowed_scopes_json===CURRENT_SCOPES_JSON&&intent===1&&audit===0)return"AUDIT_PENDING";
  if(metrics.allowed_scopes_json===CURRENT_SCOPES_JSON&&intent===1&&audit===1)return"COMPLETE";
  return"BLOCKED";
}

function uuid7(now=Date.now()):string{
  const bytes=crypto.getRandomValues(new Uint8Array(16));let t=now;
  for(let i=5;i>=0;i-=1){bytes[i]=t%256;t=Math.floor(t/256);}bytes[6]=0x70|(bytes[6]!&0x0f);bytes[8]=0x80|(bytes[8]!&0x3f);
  const h=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");return`${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
function auditInsert(action:string,mode:string,occurredAt:string,coreSha:string,servingVersion:string,scope:string):string{
  if(Number.isNaN(Date.parse(occurredAt)))throw new Error("occurredAt invalid");validateAuthority(coreSha,servingVersion);
  const auditId=uuid7(),requestId=uuid7();
  return`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
  SELECT ${literal(auditId)},${literal(occurredAt)},${literal(requestId)},'founder',NULL,${literal(action)},'access_permission',id,'succeeded','production',${receiptPayloadJson(coreSha,servingVersion,mode)},1
  FROM access_permissions WHERE ${baseShapePredicate()} AND allowed_scopes_json=${literal(scope)}`;
}
export function intentPayload(occurredAt:string,coreSha:string,servingVersion:string):{sql:string}{
  const sql=auditInsert(INTENT_ACTION,"current-serving-scope-reconcile-intent",occurredAt,coreSha,servingVersion,STALE_SCOPES_JSON)+` AND NOT EXISTS(SELECT 1 FROM audit_events WHERE ${broadReceiptPredicate(INTENT_ACTION)});`;
  return{sql};
}
export function updatePayload(occurredAt:string,coreSha:string,servingVersion:string):{sql:string}{
  if(Number.isNaN(Date.parse(occurredAt)))throw new Error("occurredAt invalid");validateAuthority(coreSha,servingVersion);
  return{sql:`UPDATE access_permissions SET allowed_scopes_json=${literal(CURRENT_SCOPES_JSON)},updated_at=${literal(occurredAt)} WHERE ${baseShapePredicate()} AND allowed_scopes_json=${literal(STALE_SCOPES_JSON)} AND EXISTS(SELECT 1 FROM audit_events WHERE ${exactReceiptPredicate(INTENT_ACTION,"current-serving-scope-reconcile-intent",coreSha,servingVersion)});`};
}
export function auditPayload(occurredAt:string,coreSha:string,servingVersion:string):{sql:string}{
  const sql=auditInsert(AUDIT_ACTION,"current-serving-scope-reconcile",occurredAt,coreSha,servingVersion,CURRENT_SCOPES_JSON)+` AND EXISTS(SELECT 1 FROM audit_events WHERE ${exactReceiptPredicate(INTENT_ACTION,"current-serving-scope-reconcile-intent",coreSha,servingVersion)}) AND NOT EXISTS(SELECT 1 FROM audit_events WHERE ${broadReceiptPredicate(AUDIT_ACTION)});`;
  return{sql};
}
function metricsFromEnv():Metrics{const raw=process.env.REPAIR_METRICS_JSON;if(!raw)throw new Error("REPAIR_METRICS_JSON required");return JSON.parse(raw) as Metrics;}
function authorityFromEnv():[string,string]{return[process.env.CORE_SHA??"",process.env.SERVING_VERSION??process.env.EXPECTED_SERVING_VERSION??""];}
function cli():void{
  const mode=process.argv[2];const[coreSha,servingVersion]=authorityFromEnv();
  if(mode==="--preflight")process.stdout.write(JSON.stringify(preflightPayload(coreSha,servingVersion)));
  else if(mode==="--classify")process.stdout.write(classify(metricsFromEnv()));
  else if(mode==="--intent")process.stdout.write(JSON.stringify(intentPayload(process.env.OCCURRED_AT??"",coreSha,servingVersion)));
  else if(mode==="--update")process.stdout.write(JSON.stringify(updatePayload(process.env.OCCURRED_AT??"",coreSha,servingVersion)));
  else if(mode==="--audit")process.stdout.write(JSON.stringify(auditPayload(process.env.OCCURRED_AT??"",coreSha,servingVersion)));
  else throw new Error("unknown mode");
}
if(import.meta.url===`file://${process.argv[1]}`)cli();
