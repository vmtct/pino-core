// PAP-2098: pure independent readback classifier; no network, D1 write or approval authority.
import { createHash } from "node:crypto";
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const sha=v=>createHash("sha256").update(JSON.stringify(canonical(v))).digest("hex");
const unknown=reason=>({state:"UNKNOWN",reason});
const date=v=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const identity=p=>({key:p.key,domain:p.domain,accessKind:p.accessKind,surfaceApplicability:p.surfaceApplicability,allowedScopes:p.allowedScopes,contextualPolicy:p.contextualPolicy});
const ordered=s=>({...s,identities:s.identities.map(identity).sort((a,b)=>a.key.localeCompare(b.key)),legacyGrantRoleKeys:[...s.legacyGrantRoleKeys].sort(),role:{...s.role,permissionKeys:[...s.role.permissionKeys].sort()},founderBinding:{...s.founderBinding,permissionKeys:[...s.founderBinding.permissionKeys].sort()}});
export function classifyCutoverReadback({before,approvedPlan,approvedDigest,approvalReceipt,observed,audits,revisions}){
 try{
  if(before.environment!=="staging"||observed.environment!=="staging"||approvedPlan.outcome!=="PROPOSAL_ONLY"||
   approvedPlan.founderRevision!==1||approvedPlan.requiresFreshAdmission!==true||
   approvedPlan.identity.add.key!=="custom_attribute.manage"||
   createHash("sha256").update(JSON.stringify(approvedPlan)).digest("hex")!==approvedDigest||
   !/^PAP-2098#[0-9]+$/.test(approvalReceipt)||!Array.isArray(audits)||!Array.isArray(revisions)||
   !equal([...before.identities.map(p=>p.key)].sort(),approvedPlan.identity.expectedPersistedKeys)||
   before.role.id!==approvedPlan.role.id||before.role.updatedAt!==approvedPlan.role.expectedUpdatedAt||
   !equal([...before.role.permissionKeys].sort(),approvedPlan.role.previousPermissionKeys)||
   !equal(before.assignments,[approvedPlan.expectedAssignment])||
   !equal({...before.founderBinding,permissionKeys:[...before.founderBinding.permissionKeys].sort()},approvedPlan.expectedFounderBinding))
   return unknown("PLAN_OR_PRESTATE_MISMATCH");
  const prior=ordered(before),now=ordered(observed);
  if(equal(prior,now)&&audits.length===0&&revisions.length===0)return {state:"PRESTATE",snapshotDigest:sha(prior)};
  if(audits.length!==2||revisions.length!==1)return unknown("INCOMPLETE_RECEIPT");
  const reg=audits.find(x=>x.action==="ACCESS_PERMISSION_REGISTRY_CHANGED");
  const role=audits.find(x=>x.action==="ACCESS_ROLE_UPDATED");
  if(!reg||!role||!reg.request_id||reg.request_id!==role.request_id||!date(reg.occurred_at)||
   reg.occurred_at!==role.occurred_at||reg.occurred_at<=approvedPlan.role.expectedUpdatedAt||
   [reg,role].some(x=>x.environment!=="staging"||x.outcome!=="succeeded"||x.actor_type!=="user"||
    x.actor_id!==approvedPlan.expectedFounderBinding.founderUserId)||
   role.subject_type!=="access_role"||role.subject_id!==approvedPlan.role.id||reg.subject_type!=="access_permission_registry")
   return unknown("AUDIT_PROVENANCE_MISMATCH");
  const rp=JSON.parse(reg.payload_json),ap=JSON.parse(role.payload_json),rr=revisions[0];
  if([rp,ap].some(x=>x.jiraTask!=="PAP-2098"||x.approvalReceipt!==approvalReceipt||x.snapshotDigest!==approvedDigest)||
   !equal(rp.addedKeys,["custom_attribute.manage"])||!equal(ap.previousPermissionKeys,approvedPlan.role.previousPermissionKeys)||
   !equal(ap.permissionKeys,approvedPlan.role.permissionKeys)||ap.assignmentId!==approvedPlan.expectedAssignment.id||
   rr.reconciled_request_id!==reg.request_id||rr.reconciled_at!==reg.occurred_at||rr.registry_revision!==rp.registryRevision||
   !equal(JSON.parse(rr.added_keys_json),["custom_attribute.manage"])||
   rr.previous_persisted_count!==prior.identities.length||rr.new_persisted_count!==prior.identities.length+1)
   return unknown("AUDIT_PAYLOAD_MISMATCH");
  const expected=ordered({...prior,identities:[...prior.identities,identity(approvedPlan.identity.add)],legacyGrantRoleKeys:[],
   role:{...prior.role,updatedAt:reg.occurred_at,permissionKeys:approvedPlan.role.permissionKeys}});
  if(!equal(expected,now))return unknown("POSTSTATE_MISMATCH");
  return {state:"COMMITTED",snapshotDigest:sha({...now,role:{...now.role,updatedAt:"COMMIT_TIMESTAMP_VERIFIED_SEPARATELY"}}),requestId:reg.request_id,committedAt:reg.occurred_at};
 }catch{return unknown("MALFORMED_EVIDENCE");}
}

// Expected stable poststate: actual commit timestamp is independently validated
// against both immutable audit receipts before classifying COMMITTED.
export function expectedCutoverDigests(before,plan){
 const prior=ordered(before);
 const post=ordered({...prior,identities:[...prior.identities,identity(plan.identity.add)],legacyGrantRoleKeys:[],
  role:{...prior.role,updatedAt:"COMMIT_TIMESTAMP_VERIFIED_SEPARATELY",permissionKeys:plan.role.permissionKeys}});
 return {preSnapshotDigest:sha(prior),postSnapshotDigest:sha(post)};
}
