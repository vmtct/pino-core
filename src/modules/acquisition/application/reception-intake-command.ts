import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { CenterId } from "../../center/domain/center";
import { leadAggregateScopeSql } from "./lead-household-read-service";
import { receptionConfirmation } from "./reception-confirmation";
import { receptionIntakeReceipt } from "./reception-intake-receipt";

type Intake = Parameters<typeof receptionIntakeReceipt>[2];
type Scope = {centerId:CenterId; assignmentId:string; staffId:string};

// Internal only. The transport supplies a fresh permission and shift check for
// the authenticated user, never a grant from the request body.
export async function submitReceptionIntake(
  db:D1Database, context:RequestContext, scope:Scope, input:Intake,
  secret:string, requireCurrentAssignment:()=>Promise<void>,
) {
  const {actor,environment}=context;
  if (!actor || actor.actorType!=="user" || actor.support ||
      (environment!=="development" && environment!=="staging")) throw new Error("Reception unavailable");
  await requireCurrentAssignment();
  const {centerId,assignmentId,staffId}=scope;
  const receipt=await receptionIntakeReceipt(db,{environment,actorId:staffId,centerId,assignmentId},input,secret);
  const prior=await receipt.status();
  if (prior==="received") return {received:true};
  if (prior!=="pending") throw new Error("Reception request conflict");

  const access=leadAggregateScopeSql({global:false,centerIds:[centerId]});
  const writes:D1PreparedStatement[]=[];
  const intent=createCanonicalId<"acquisition_intent">();
  const kind=input.interest==="GENERAL" ? "GENERAL_INQUIRY" : "PROGRAM_INTEREST";
  const at=new Date().toISOString();
  let leadId:string=createCanonicalId<"acquisition_lead">();
  let version=1;
  if (input.token) {
    const row=await db.prepare(`SELECT l.id,l.version FROM acquisition_leads l WHERE
      l.contact_type='PHONE' AND l.normalized_contact_value=? AND l.status='ACTIVE' AND (${access.sql})`)
      .bind(input.phone,...access.args).first<{id:string;version:number}>();
    if (!row || !await receptionConfirmation(secret).verify({
      actorId:staffId,assignmentId,centerId,leadId:row.id,version:row.version,normalizedPhone:input.phone,
    },input.token)) throw new Error("Reception confirmation required");
    leadId=row.id;
    version=row.version;
  } else {
    // A hidden, archived or concurrently created household must never be reused.
    writes.push(db.prepare(`INSERT INTO acquisition_leads
      (id,contact_type,normalized_contact_value,status,created_at,updated_at,version,contact_display_name,created_by)
      VALUES(?,'PHONE',?,'ACTIVE',?,?,1,?,?)`).bind(leadId,input.phone,at,at,input.name?.trim(),actor.actorId));
  }
  const source=JSON.stringify({centerId,activityRef:"RECEPTION_"+input.interest,sessionRef:assignmentId});
  const guard=input.token ? access : {sql:"1=1",args:[]};
  writes.push(db.prepare(`INSERT INTO acquisition_intents
    (id,lead_id,source_brand,source_surface,intent_kind,provenance_json,status,created_at,updated_at,version)
    SELECT ?,l.id,'PINO_HOUSE','STAFF',?,?,'SUBMITTED',?,?,1 FROM acquisition_leads l
    WHERE l.id=? AND l.version=? AND l.status='ACTIVE' AND l.contact_type='PHONE'
    AND l.normalized_contact_value=? AND (${guard.sql})
    AND EXISTS(SELECT 1 FROM centers WHERE id=? AND status='active')`)
    .bind(intent,kind,source,at,at,leadId,version,input.phone,...guard.args,centerId));
  const event=createAuditEvent(context,"ACQUISITION_INTENT_SUBMITTED","acquisition_intent",intent,
    {sourceBrand:"PINO_HOUSE",sourceSurface:"STAFF",intentKind:kind,centerId,assignmentId,
      contactConsent:true,interest:input.interest},undefined,at);
  writes.push(new AuditRepository(db).prepareAppend(event),receipt.prepare(intent,at));
  await requireCurrentAssignment();
  try {
    await new D1AtomicWriter(db).commit(writes);
  } catch (error) {
    if (await receipt.status()!=="received") throw error;
  }
  return {received:true};
}
