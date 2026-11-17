// PAP-2098: read-only primary observation for existing protected release lane.
// No credentials, HTTP calls, writes or deployment authority.
import { CUTOVER_SNAPSHOT_SQL } from "../src/modules/access-control/application/custom-attribute-cutover/pap2098-custom-attribute-cutover-snapshot.ts";
import { classifyCutoverReadback } from "./pap2098-release-readback.mjs";
export function observationQuery(approvalReceipt,digest){
 if(!/^PAP-2098#[0-9]+$/.test(approvalReceipt)||!/^[a-f0-9]{64}$/.test(digest))throw Error("INVALID_RECEIPT");
 const predicate="(json_extract(payload_json,'$.approvalReceipt')='"+approvalReceipt+"' OR json_extract(payload_json,'$.snapshotDigest')='"+digest+"')";
 return "SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now') AS database_utc,("
 + CUTOVER_SNAPSHOT_SQL + ") AS snapshot,"
 + "(SELECT json_group_array(json_object('request_id',request_id,'actor_id',actor_id,'actor_type',actor_type,'occurred_at',occurred_at,'environment',environment,'outcome',outcome,'action',action,'subject_type',subject_type,'subject_id',subject_id,'payload_json',payload_json)) FROM audit_events WHERE "+predicate+" AND action IN ('ACCESS_PERMISSION_REGISTRY_CHANGED','ACCESS_ROLE_UPDATED')) AS audits,"
 + "(SELECT json_group_array(json_object('reconciled_request_id',r.reconciled_request_id,'registry_revision',r.registry_revision,'reconciled_at',r.reconciled_at,'added_keys_json',r.added_keys_json,'previous_persisted_count',r.previous_persisted_count,'new_persisted_count',r.new_persisted_count)) FROM access_permission_registry_revisions r WHERE EXISTS (SELECT 1 FROM audit_events a WHERE a.request_id=r.reconciled_request_id AND "+predicate+")) AS revisions";
}
export function classifyPrimaryObservation(rows,context){
 const row=rows?.[0],meta=row?.meta;
 if(!Array.isArray(rows)||rows.length!==1||row?.success!==true||meta?.served_by_primary!==true||
 meta.changes!==0||meta.rows_written!==0||meta.changed_db!==false||!Array.isArray(row.results)||row.results.length!==1)
  return {state:"UNKNOWN",reason:"PRIMARY_READBACK_NOT_PROVEN"};
 try{
  const r=row.results[0],at=Date.parse(r.database_utc),deadline=Date.parse(context.deadline);
  if(!Number.isFinite(at)||!Number.isFinite(deadline)||new Date(at).toISOString()!==r.database_utc||
   new Date(deadline).toISOString()!==context.deadline)return {state:"UNKNOWN",reason:"DATABASE_CLOCK_UNPROVEN"};
  const result=classifyCutoverReadback({...context,observed:JSON.parse(r.snapshot),audits:JSON.parse(r.audits),revisions:JSON.parse(r.revisions)});
  // Earlier atomic transactions are visible after a primary read at/after
  // the SQL deadline; later submissions fail the SQL deadline. Disarm still required.
  return {...result,databaseUtc:r.database_utc,deadlineBarrier:result.state!=="UNKNOWN"&&at>=deadline};
 }catch{return {state:"UNKNOWN",reason:"PRIMARY_RESULT_MALFORMED"};}
}
