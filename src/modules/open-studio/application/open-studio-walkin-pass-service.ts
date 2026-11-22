/** PAP-1092 · Founder-approved, manually issued one-use walk-in Passes.
 * Entirely distinct from the membership/listing open_studio_passes ledger.
 * All commands require an authenticated/authorized actor at the transport edge.
 */
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { normalizeParentContact } from "../../identity/domain/parent-user";

export type WalkinPath = "AC" | "LPP" | "LPA" | "PH";
export type WalkinPassStatus = "AVAILABLE" | "ASSIGNED" | "CONSUMED" | "REVOKED";
export type WalkinPassRow = {
  id:string;code:string;batch_id:string;status:WalkinPassStatus;path_code:WalkinPath|null;
  parent_user_id:string|null;center_id:string|null;assigned_at:string|null;consumed_at:string|null;
  student_id:string|null;child_source:"LINKED"|"MANUAL"|null;child_name:string|null;version:number;
};
export type WalkinStudent = {id:string;name:string};
export type ParentCenterProof = {
 id:string;parent_user_id:string;center_id:string;verified_contact_id:string;
 method:"VERIFIED_CONTACT_ONSITE";verified_by_user_id:string;verified_at:string;
 request_id:string;revoked_at:string|null;revoked_by_user_id:string|null;version:number;
};
const PATHS = new Set<WalkinPath>(["AC","LPP","LPA","PH"]);
const fail=(message:string,status:400|403|404|409):never=>{
  throw new DomainError({code:status===409?ErrorCode.Conflict:status===404?ErrorCode.NotFound:status===403?ErrorCode.AccessPermissionDenied:ErrorCode.InvalidInput,
    message,category:status===409?"conflict":status===404?"not_found":status===403?"forbidden":"validation",httpStatus:status});
};
const str=(value:unknown,max=120):string=>{
 if(typeof value!=="string"||!value.trim()||value.trim().length>max)return fail("Invalid required text",400);
 return value.trim();
};
const code=():string=>{
 const data=crypto.getRandomValues(new Uint8Array(10));
 return "PINO-OS-"+Array.from(data,byte=>byte.toString(16).padStart(2,"0")).join("").toUpperCase();
};
export class OpenStudioWalkinPassService {
 constructor(private readonly db:D1Database){}

 /** Purpose-bound exact contact recognition. No generic Parent directory or unverified contacts. */
 async identifyParentByVerifiedContact(input:{
  centerId:string;actorId:string;identifierType:"PHONE"|"EMAIL";contactValue:string;
  environment:string;
 },now=new Date().toISOString()){
  if(input.contactValue.length>320)fail("Invalid contact",400);
  const normalized=normalizeParentContact(input.identifierType,input.contactValue);
  const lookupRequestId=createCanonicalId<"request">();
  const start=new Date(new Date(now).getTime()-15*60_000).toISOString();
  // Resolve the exact contact before audit so successful lookup can be bound to the proof.
  // Never log raw, normalized or hashed contact values.
  const rows=(await this.db.prepare(
   "SELECT p.id parent_id,p.display_name,c.id contact_id,c.normalized_value "+
   "FROM parent_contact_identifiers c JOIN parent_user_identity_view p ON p.id=c.parent_user_id "+
   "WHERE c.identifier_type=? AND c.normalized_value=? AND c.retired_at IS NULL "+
   "AND c.verified_at IS NOT NULL AND c.verified_at<=? AND p.status='ACTIVE' LIMIT 2"
  ).bind(input.identifierType,normalized,now).all<{
   parent_id:string;display_name:string|null;contact_id:string;normalized_value:string;
  }>()).results;
  const matched=rows.length===1?rows[0]!:null;
  // Each attempt is audited atomically and rate limited even if nothing matches.
  const attempt=await this.db.prepare(
   "INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) "+
   "SELECT ?,?,?,'user',?,'OPEN_STUDIO_VERIFIED_CONTACT_LOOKUP','center',?,'succeeded',?,?,1 "+
   "WHERE (SELECT COUNT(*) FROM audit_events WHERE action='OPEN_STUDIO_VERIFIED_CONTACT_LOOKUP' "+
   "AND actor_id=? AND subject_id=? AND occurred_at>=?)<6"
  ).bind(createCanonicalId<"audit_event">(),now,lookupRequestId,
   input.actorId,input.centerId,input.environment,JSON.stringify({contactType:input.identifierType,scope:"EXACT_CONTACT_ONLY",
    ...(matched?{parentId:matched.parent_id,contactIdentifierId:matched.contact_id}:{})}),
   input.actorId,input.centerId,start).run();
  if(attempt.meta.changes!==1)fail("Contact lookup temporarily unavailable",403);
  // An ambiguous or unknown match is indistinguishable to the operator.
  if(!matched)return {candidate:null};
  const row=matched;
  const contact=row.normalized_value;
  const maskedContact=input.identifierType==="EMAIL"
   ?contact[0]+"•••@"+contact.split("@")[1]
   :contact.slice(0,3)+"••••"+contact.slice(-3);
  return {candidate:{
   parentId:row.parent_id,contactIdentifierId:row.contact_id,
   parentName:row.display_name,maskedContact,lookupRequestId
  }};
 }

 /** Bound lookups only: no guessed Parent/Contact IDs or fabricated on-site proof. */
 async requireVerifiedContactLookup(input:{
  centerId:string;actorId:string;requestId:string;parentId:string;contactIdentifierId:string;
 },now=new Date().toISOString()){
  const since=new Date(new Date(now).getTime()-15*60_000).toISOString();
  const receipt=await this.db.prepare(
   "SELECT payload_json FROM audit_events WHERE request_id=? "+
   "AND action='OPEN_STUDIO_VERIFIED_CONTACT_LOOKUP' AND actor_type='user' "+
   "AND actor_id=? AND subject_type='center' AND subject_id=? AND occurred_at>=? AND occurred_at<=? LIMIT 1"
  ).bind(input.requestId,input.actorId,input.centerId,since,now).first<{payload_json:string}>();
  if(!receipt)return fail("Verified contact recognition required in this Center",403);
  const payload=JSON.parse(receipt.payload_json) as {parentId?:string;contactIdentifierId?:string};
  if(payload.parentId!==input.parentId||payload.contactIdentifierId!==input.contactIdentifierId)
   fail("Verified contact recognition does not match this Parent",403);
 }
 /** A Center operator must verify an existing, verified Parent contact on site.
  * This is an independent Center proof, never a fabricated guardian/Student record. */
 async verifyParentCenter(input:{
  parentId:string;centerId:string;contactIdentifierId:string;actorId:string;
  requestId:string;confirmedContact:boolean;
 },now=new Date().toISOString()){
  if(input.confirmedContact!==true)fail("Holder contact confirmation is required",400);
  const previous=await this.db.prepare("SELECT * FROM open_studio_parent_center_proofs WHERE request_id=?")
   .bind(input.requestId).first<ParentCenterProof>();
  if(previous){
   if(previous.parent_user_id!==input.parentId||previous.center_id!==input.centerId||
      previous.verified_contact_id!==input.contactIdentifierId||
      previous.verified_by_user_id!==input.actorId)fail("Onboarding request replay differs",409);
   return previous;
  }
  const valid=await this.db.prepare(
   "SELECT c.id FROM parent_contact_identifiers c JOIN parent_user_identity_view p ON p.id=c.parent_user_id "+
   "WHERE c.id=? AND c.parent_user_id=? AND p.status='ACTIVE' AND c.verified_at IS NOT NULL "+
   "AND c.verified_at<=? AND c.retired_at IS NULL")
   .bind(input.contactIdentifierId,input.parentId,now).first<{id:string}>();
  if(!valid)fail("Parent contact must already be verified and active",403);
  const id=createCanonicalId<"parent_center_proof">();
  try{
   await this.db.batch([
    this.db.prepare("INSERT INTO open_studio_parent_center_proofs "+
     "(id,parent_user_id,center_id,verified_contact_id,method,verified_by_user_id,verified_at,request_id) "+
     "VALUES(?,?,?,?,'VERIFIED_CONTACT_ONSITE',?,?,?)")
     .bind(id,input.parentId,input.centerId,input.contactIdentifierId,input.actorId,now,input.requestId),
    this.db.prepare("INSERT INTO open_studio_parent_center_proof_events "+
     "(id,proof_id,action,actor_user_id,at) VALUES(?,?,'VERIFIED',?,?)")
     .bind(createCanonicalId<"parent_center_proof_event">(),id,input.actorId,now)
   ]);
  }catch(error){
   const replay=await this.db.prepare("SELECT * FROM open_studio_parent_center_proofs WHERE request_id=?")
    .bind(input.requestId).first<ParentCenterProof>();
   if(replay&&replay.parent_user_id===input.parentId&&replay.center_id===input.centerId&&
      replay.verified_contact_id===input.contactIdentifierId&&replay.verified_by_user_id===input.actorId)return replay;
   if(/UNIQUE constraint failed|OS_PARENT_|constraint failed/i.test(String(error)))
    fail("Parent Center verification conflicts with existing proof",409);
   throw error;
  }
  return this.db.prepare("SELECT * FROM open_studio_parent_center_proofs WHERE id=?").bind(id).first<ParentCenterProof>();
 }
 async hasParentCenterProof(parentId:string,centerId:string,now=new Date().toISOString()){
  const row=await this.db.prepare(
   "SELECT p.id FROM open_studio_parent_center_proofs p "+
   "JOIN parent_contact_identifiers c ON c.id=p.verified_contact_id "+
   "JOIN parent_user_identity_view u ON u.id=p.parent_user_id "+
   "WHERE p.parent_user_id=? AND p.center_id=? AND p.revoked_at IS NULL "+
   "AND p.verified_at<=? AND u.status='ACTIVE' AND c.parent_user_id=p.parent_user_id "+
   "AND c.verified_at IS NOT NULL AND c.verified_at<=? AND c.retired_at IS NULL LIMIT 1")
   .bind(parentId,centerId,now,now).first<{id:string}>();
  return Boolean(row);
 }
 async revokeParentCenter(input:{proofId:string;centerId:string;actorId:string},now=new Date().toISOString()){
  const proof=await this.db.prepare(
   "SELECT * FROM open_studio_parent_center_proofs WHERE id=? AND center_id=? AND revoked_at IS NULL")
   .bind(input.proofId,input.centerId).first<ParentCenterProof>();
  if(!proof)fail("Parent Center proof is unavailable in this Center",404);
  const results=await this.db.batch([
   this.db.prepare("UPDATE open_studio_parent_center_proofs SET revoked_at=?,revoked_by_user_id=?,version=version+1 "+
    "WHERE id=? AND center_id=? AND revoked_at IS NULL")
    .bind(now,input.actorId,input.proofId,input.centerId),
   this.db.prepare("INSERT INTO open_studio_parent_center_proof_events "+
    "(id,proof_id,action,actor_user_id,at) SELECT ?,id,'REVOKED',?,? "+
    "FROM open_studio_parent_center_proofs WHERE id=? AND center_id=? AND revoked_at=? AND revoked_by_user_id=?")
    .bind(createCanonicalId<"parent_center_proof_event">(),input.actorId,now,input.proofId,input.centerId,now,input.actorId)
  ]);
  if(results[0]?.meta.changes!==1)fail("Parent Center proof was already revoked",409);
  return this.db.prepare("SELECT * FROM open_studio_parent_center_proofs WHERE id=?")
   .bind(input.proofId).first<ParentCenterProof>();
 }
 async createBatch(input:{name:string;quantity:number;actorId:string},now=new Date().toISOString()) {
  const name=str(input.name,90),quantity=input.quantity;
  if(!Number.isInteger(quantity)||quantity<1||quantity>500)fail("Pass quantity must be 1–500",400);
  const batchId=createCanonicalId<"walkin_pass_batch">();
  const statements:D1PreparedStatement[]=[
   this.db.prepare("INSERT INTO open_studio_walkin_pass_batches(id,name,quantity,created_at,created_by_user_id) VALUES(?,?,?,?,?)").bind(batchId,name,quantity,now,input.actorId),
  ];
  for(let ordinal=1;ordinal<=quantity;ordinal++) {
   statements.push(this.db.prepare("INSERT INTO open_studio_walkin_passes(id,code,batch_id,batch_ordinal,created_at) VALUES(?,?,?,?,?)")
    .bind(createCanonicalId<"walkin_pass">(),code(),batchId,ordinal,now));
  }
  statements.push(this.db.prepare("INSERT INTO open_studio_walkin_pass_events(id,batch_id,action,actor_user_id,at) VALUES(?,?,'BATCH_CREATED',?,?)")
   .bind(createCanonicalId<"walkin_pass_event">(),batchId,input.actorId,now));
  await this.db.batch(statements);
  return {id:batchId,name,quantity};
 }
 async inventory(input:{centerId?:string|null;limit?:number}={}) {
  const limit=input.limit??100;
  if(!Number.isInteger(limit)||limit<1||limit>100)fail("Invalid inventory limit",400);
  const scoped=Boolean(input.centerId);
  const rows=(await this.db.prepare(
   "SELECT id,code,batch_id,status,path_code,parent_user_id,center_id,assigned_at,consumed_at,student_id,child_source,child_name,version FROM open_studio_walkin_passes "+
   (scoped?"WHERE center_id=? ":"")+"ORDER BY created_at DESC,code DESC LIMIT ?")
   .bind(...(scoped?[input.centerId]:[]),limit).all<WalkinPassRow>()).results;
  return rows;
 }
 async linkedStudents(input:{parentId:string;centerId:string},now=new Date().toISOString()):Promise<WalkinStudent[]> {
  return (await this.db.prepare(
   "SELECT DISTINCT s.id,s.display_name name FROM guardian_relationships gr "+
   "JOIN student_profile_identity_view s ON s.id=gr.student_id AND s.status='ACTIVE' "+
   "WHERE gr.parent_user_id=? AND gr.status='ACTIVE' AND gr.effective_from<=? "+
   "AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?) "+
   "AND (EXISTS(SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=s.id AND a.center_id=?) "+
   "OR EXISTS(SELECT 1 FROM subscriptions sb JOIN enrollments en ON en.subscription_id=sb.id "+
   "JOIN running_classes rc ON rc.id=en.running_class_id WHERE sb.student_profile_id=s.id "+
   "AND sb.lifecycle='ACTIVE' AND en.effective_from_local_date<=? "+
   "AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?) AND rc.center_id=?)) "+
   "ORDER BY s.display_name,s.id")
   .bind(input.parentId,now,now,input.centerId,now.slice(0,10),now.slice(0,10),input.centerId)
   .all<WalkinStudent>()).results;
 }
 async assign(input:{parentId:string;centerId:string;path:WalkinPath;actorId:string},now=new Date().toISOString()) {
  if(!PATHS.has(input.path))fail("A Path (AC/LPP/LPA/PH) is required",400);
  const eligible=await this.db.prepare("SELECT id FROM parent_user_identity_view WHERE id=? AND status='ACTIVE'")
    .bind(input.parentId).first<{id:string}>();
  if(!eligible)fail("Parent is unavailable",404);
  const students=await this.linkedStudents(input,now);
  if(!students.length && !await this.hasParentCenterProof(input.parentId,input.centerId,now))
   fail("Parent has no verified Center onboarding proof or authorized linked Student",403);
  const available=await this.db.prepare("SELECT id FROM open_studio_walkin_passes WHERE status='AVAILABLE' ORDER BY created_at,code LIMIT 1").first<{id:string}>();
  if(!available)return fail("No unassigned Open Studio Pass remains",409);
  const statements=[
   this.db.prepare("UPDATE open_studio_walkin_passes SET status='ASSIGNED',path_code=?,parent_user_id=?,center_id=?,assigned_at=?,assigned_by_user_id=?,version=version+1 WHERE id=? AND status='AVAILABLE' AND NOT EXISTS(SELECT 1 FROM open_studio_walkin_passes WHERE parent_user_id=? AND status='ASSIGNED')")
    .bind(input.path,input.parentId,input.centerId,now,input.actorId,available.id,input.parentId),
   this.db.prepare("INSERT INTO open_studio_walkin_pass_events(id,pass_id,action,actor_user_id,center_id,parent_user_id,path_code,at) "+
    "SELECT ?,id,'ASSIGNED',?,center_id,parent_user_id,path_code,? FROM open_studio_walkin_passes WHERE id=? AND status='ASSIGNED' AND assigned_at=? AND assigned_by_user_id=?")
    .bind(createCanonicalId<"walkin_pass_event">(),input.actorId,now,available.id,now,input.actorId)
  ];
  let result:D1Result[];
  try{result=await this.db.batch(statements)}catch(cause){
   if(/UNIQUE constraint failed|OS_PASS_INVALID_TRANSITION|constraint failed/i.test(String(cause)))fail("Parent already has a Pass or assignment was raced",409);
   throw cause;
  }
  if(result[0]?.meta.changes!==1)fail("Open Studio Pass assignment conflicted",409);
  return this.getPassById(available.id);
 }
 async getPassById(id:string) {
  return this.db.prepare("SELECT id,code,batch_id,status,path_code,parent_user_id,center_id,assigned_at,consumed_at,student_id,child_source,child_name,version FROM open_studio_walkin_passes WHERE id=?")
   .bind(id).first<WalkinPassRow>();
 }
 async history(input:{passId:string;centerId:string}) {
  // The pass itself is the Center ownership proof. Never expose another Center's
  // events just because the caller obtained a Pass ID.
  const pass=await this.db.prepare(
   "SELECT id FROM open_studio_walkin_passes WHERE id=? AND center_id=?")
   .bind(input.passId,input.centerId).first<{id:string}>();
  if(!pass)return fail("Pass history unavailable in this Center",404);
  return (await this.db.prepare(
   "SELECT id,action,actor_user_id,center_id,path_code,at FROM open_studio_walkin_pass_events "+
   "WHERE pass_id=? AND center_id=? ORDER BY at ASC,id ASC LIMIT 100")
   .bind(input.passId,input.centerId).all<{
    id:string;action:"ASSIGNED"|"CONSUMED"|"REVOKED";actor_user_id:string;
    center_id:string;path_code:WalkinPath|null;at:string;
   }>()).results;
 }
 async lookup(input:{code:string;centerId:string},now=new Date().toISOString()) {
  const pass=await this.db.prepare("SELECT id,code,batch_id,status,path_code,parent_user_id,center_id,assigned_at,consumed_at,student_id,child_source,child_name,version FROM open_studio_walkin_passes WHERE code=? AND center_id=?")
    .bind(str(input.code,30).toUpperCase(),input.centerId).first<WalkinPassRow>();
  if(!pass)return fail("Pass is unavailable in this Center",404);
  const students=pass.status==="ASSIGNED"&&pass.parent_user_id
    ?await this.linkedStudents({parentId:pass.parent_user_id,centerId:input.centerId},now):[];
  const parent=pass.parent_user_id
    ?await this.db.prepare("SELECT display_name FROM parent_user_identity_view WHERE id=?").bind(pass.parent_user_id).first<{display_name:string|null}>():null;
  return {pass,parentName:parent?.display_name??null,students};
 }
 async consume(input:{code:string;centerId:string;actorId:string;staffMemberId:string;shiftId?:string|null;confirmedHolder:boolean;studentId?:string|null;manualChildName?:string|null;evidenceReceiptId?:string|null},now=new Date().toISOString()) {
  if(input.confirmedHolder!==true)fail("Holder verification is required",400);
  const shiftId=input.shiftId==null?null:str(input.shiftId,160);
  if(shiftId){
   const matching=await this.db.prepare("SELECT id FROM workforce_timekeeping_sessions WHERE id=? AND staff_member_id=? AND center_id=? AND status='OPEN' AND check_in_at<=?").bind(shiftId,input.staffMemberId,input.centerId,now).first<{id:string}>();
   if(!matching)return fail("Invalid optional Workforce shift context",403);
  }
  const lookup=await this.lookup({code:input.code,centerId:input.centerId},now),pass=lookup.pass;
  if(pass.status!=="ASSIGNED")fail("Pass cannot be consumed again",409);
  if(!pass.path_code||!pass.parent_user_id)fail("Pass Path and Parent must be assigned by BO",409);
  if(!lookup.students.length&&!await this.hasParentCenterProof(pass.parent_user_id!,input.centerId,now))
   fail("Parent Center proof is no longer active",403);
  const studentId=input.studentId??null;
  let childName:string,source:"LINKED"|"MANUAL";
  if(studentId){
   const linked=lookup.students.find(s=>s.id===studentId);
   if(!linked)return fail("Student is not an authorized child of this Parent in this Center",403);
   childName=linked.name;source="LINKED";
  }else{
   childName=str(input.manualChildName,120);source="MANUAL";
  }
  // PAP-1313: only an existing private R2-backed receipt for this Pass, Staff and actor
  // can unlock consume. Image selection in the browser is NEVER sufficient.
  const evidenceReceiptId=input.evidenceReceiptId==null?fail("Stored e-pass evidence receipt is required",400):str(input.evidenceReceiptId,160);
  const evidence=await this.db.prepare(
   "SELECT id FROM open_studio_walkin_e_pass_evidence WHERE id=? AND pass_id=? AND center_id=? "+
   "AND actor_user_id=? AND staff_member_id=? AND status='STORED'"
  ).bind(evidenceReceiptId,pass.id,input.centerId,input.actorId,input.staffMemberId).first<{id:string}>();
  if(!evidence)fail("Stored e-pass evidence receipt is required",403);
  const statements=[
   this.db.prepare("UPDATE open_studio_walkin_passes SET status='CONSUMED',consumed_at=?,consumed_by_user_id=?,student_id=?,child_source=?,child_name=?,shift_id=?,version=version+1 "+
    "WHERE id=? AND status='ASSIGNED' AND center_id=? AND path_code IS NOT NULL "+
    "AND EXISTS(SELECT 1 FROM open_studio_walkin_e_pass_evidence e WHERE e.id=? AND e.pass_id=? AND e.center_id=? "+
    "AND e.actor_user_id=? AND e.staff_member_id=? AND e.status='STORED')")
    .bind(now,input.actorId,studentId,source,childName,shiftId,pass.id,input.centerId,
     evidenceReceiptId,pass.id,input.centerId,input.actorId,input.staffMemberId),
   this.db.prepare("UPDATE open_studio_walkin_e_pass_evidence SET status='CONSUMED',consumed_at=? "+
    "WHERE id=? AND pass_id=? AND center_id=? AND actor_user_id=? AND staff_member_id=? AND status='STORED' "+
    "AND EXISTS(SELECT 1 FROM open_studio_walkin_passes p WHERE p.id=? AND p.center_id=? "+
    "AND p.status='CONSUMED' AND p.consumed_by_user_id=? AND p.consumed_at=? AND changes()=1)")
    .bind(now,evidenceReceiptId,pass.id,input.centerId,input.actorId,input.staffMemberId,
     pass.id,input.centerId,input.actorId,now),
   this.db.prepare("INSERT INTO open_studio_walkin_pass_events(id,pass_id,action,actor_user_id,center_id,parent_user_id,path_code,student_id,at) "+
    "SELECT ?,id,'CONSUMED',?,center_id,parent_user_id,path_code,student_id,? FROM open_studio_walkin_passes WHERE id=? AND status='CONSUMED' AND consumed_at=? AND consumed_by_user_id=? "+
    "AND changes()=1 AND EXISTS(SELECT 1 FROM open_studio_walkin_e_pass_evidence e "+
    "WHERE e.id=? AND e.pass_id=? AND e.status='CONSUMED' AND e.consumed_at=?)")
    .bind(createCanonicalId<"walkin_pass_event">(),input.actorId,now,pass.id,now,input.actorId,
     evidenceReceiptId,pass.id,now)
  ];
  const result=await this.db.batch(statements);
  if(result[0]?.meta.changes!==1||result[1]?.meta.changes!==1)
   fail("Pass/evidence consume conflict; inspect readback before retry",409);
  return this.getPassById(pass.id);
 }
 async revoke(input:{passId:string;actorId:string;centerId?:string|null},now=new Date().toISOString()) {
  // Center operators may revoke only their own ASSIGNED Pass. Unassigned/global stock
  // remains a Founder-only correction; scope is enforced independently at the transport.
  const scoped=Boolean(input.centerId);
  if(scoped){
   const pass=await this.getPassById(input.passId);
   if(!pass||pass.status!=="ASSIGNED"||pass.center_id!==input.centerId)
    return fail("Pass is unavailable for Center-scoped revoke",404);
  }
  const statements=[
   this.db.prepare("UPDATE open_studio_walkin_passes SET status='REVOKED',revoked_at=?,revoked_by_user_id=?,version=version+1 WHERE id=? AND status IN ('AVAILABLE','ASSIGNED')"+
    (scoped?" AND status='ASSIGNED' AND center_id=?":""))
    .bind(now,input.actorId,input.passId,...(scoped?[input.centerId]:[])),
   this.db.prepare("INSERT INTO open_studio_walkin_pass_events(id,pass_id,action,actor_user_id,center_id,parent_user_id,path_code,at) "+
    "SELECT ?,id,'REVOKED',?,center_id,parent_user_id,path_code,? FROM open_studio_walkin_passes WHERE id=? AND status='REVOKED' AND revoked_at=? AND revoked_by_user_id=?")
    .bind(createCanonicalId<"walkin_pass_event">(),input.actorId,now,input.passId,now,input.actorId)
  ];
  const result=await this.db.batch(statements);
  if(result[0]?.meta.changes!==1)fail("Only unconsumed Passes can be revoked",409);
  return this.getPassById(input.passId);
 }
}
