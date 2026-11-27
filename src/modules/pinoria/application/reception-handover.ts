import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalInstant,invalid} from "../../participation/application/participation-support";

type Scope={centerId:CanonicalId<"center">;studentProfileId:CanonicalId<"student_profile">;visitId:CanonicalId<"student_visit">;visitVersion:number};
export type PickupProof={relationshipId:CanonicalId<"guardian_relationship">;relationshipVersion:number;parentId:CanonicalId<"parent_user">;personId:CanonicalId<"person">;personVersion:number;identityVerified:true};
export function decodePickupProof(value:unknown):PickupProof{
 if(!value||typeof value!=="object"||Array.isArray(value))return invalid("Verified pickup proof is required");
 const p=value as Record<string,unknown>;
 if(Object.keys(p).length!==6||p.identityVerified!==true||typeof p.relationshipId!=="string"||typeof p.parentId!=="string"||typeof p.personId!=="string"||typeof p.relationshipVersion!=="number"||typeof p.personVersion!=="number"||!version(p.relationshipVersion)||!version(p.personVersion))return invalid("Verified pickup proof is required");
 try{return{relationshipId:parseCanonicalId<"guardian_relationship">(p.relationshipId),relationshipVersion:p.relationshipVersion,parentId:parseCanonicalId<"parent_user">(p.parentId),personId:parseCanonicalId<"person">(p.personId),personVersion:p.personVersion,identityVerified:true};}catch{return invalid("Invalid pickup proof IDs");}
}
interface Row{relationshipId:string;relationshipVersion:number;parentId:string;personId:string;personVersion:number;displayName:string;relationshipType:"PARENT"|"GUARDIAN"}
const authority=" FROM guardian_relationships g JOIN parent_user_identity_view p ON p.id=g.parent_user_id JOIN student_profile_identity_view s ON s.id=g.student_id JOIN student_visits v ON v.student_profile_id=s.id JOIN centers c ON c.id=v.center_id WHERE v.id=? AND v.center_id=? AND s.id=? AND s.status='ACTIVE' AND c.status='active' AND p.status='ACTIVE' AND p.person_id IS NOT NULL AND p.person_version IS NOT NULL AND g.status='ACTIVE' AND g.relationship_type IN ('PARENT','GUARDIAN') AND g.effective_from<=? AND (g.effective_until_exclusive IS NULL OR ?<g.effective_until_exclusive)";
function version(n:number){return Number.isSafeInteger(n)&&n>=1;}
/** Caller must first authorize student.arrival.manage for this Center. No relation mutation. */
export class ReceptionHandover{
 constructor(private readonly db:D1Database){}
 async options(scope:Scope,at:string){
  canonicalInstant(at,"at");
  if(!version(scope.visitVersion))return invalid("Invalid Visit version");
  const rows=(await this.db.prepare("SELECT g.id relationshipId,g.version relationshipVersion,p.id parentId,p.person_id personId,p.person_version personVersion,p.display_name displayName,g.relationship_type relationshipType"+authority+" AND v.version=? AND v.checked_out_at IS NULL ORDER BY p.display_name,g.id LIMIT 101").bind(scope.visitId,scope.centerId,scope.studentProfileId,at,at,scope.visitVersion).all<Row>()).results;
  if(rows.length>100)return invalid("Pickup options exceed supported bound");
  return rows.map(r=>({relationshipId:parseCanonicalId<"guardian_relationship">(r.relationshipId),relationshipVersion:r.relationshipVersion,parentId:parseCanonicalId<"parent_user">(r.parentId),personId:parseCanonicalId<"person">(r.personId),personVersion:r.personVersion,displayName:r.displayName,relationshipType:r.relationshipType}));
 }
 /** Append in StudentVisitService's SAME atomic batch after its CAS update.
  * Invalid JSON deliberately violates the existing audit CHECK and rolls back ALL statements if authority changed.
  * Physical identity verification is the staff attestation, not a remote identity claim. */
 prepareAudit(context:RequestContext,scope:Scope,proof:PickupProof,actorUserId:CanonicalId<"access_user">,checkedOutAt:string,committedAt:string){
  canonicalInstant(checkedOutAt,"checkedOutAt");canonicalInstant(committedAt,"committedAt");
  if(proof.identityVerified!==true||!version(scope.visitVersion)||!version(proof.relationshipVersion)||!version(proof.personVersion))return invalid("Verified pickup proof is required");
  const event=createAuditEvent(context,"PINORIA_HOUSE_GUARDIAN_HANDOVER","student_visit",scope.visitId,{studentProfileId:scope.studentProfileId,centerId:scope.centerId,relationshipId:proof.relationshipId,relationshipVersion:proof.relationshipVersion,parentId:proof.parentId,personId:proof.personId,personVersion:proof.personVersion,identityVerification:"STAFF_IN_PERSON",checkedOutAt},{type:"user",id:actorUserId},committedAt);
  return this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(?,?,?,?,?,?,?,?,?,?,CASE WHEN EXISTS(SELECT 1"+authority+" AND v.version=? AND v.checked_out_at=? AND v.checked_out_by_user_id=? AND g.id=? AND g.version=? AND p.id=? AND p.person_id=? AND p.person_version=?) THEN ? ELSE '!' END,?)").bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,scope.visitId,scope.centerId,scope.studentProfileId,committedAt,committedAt,scope.visitVersion+1,checkedOutAt,actorUserId,proof.relationshipId,proof.relationshipVersion,proof.parentId,proof.personId,proof.personVersion,JSON.stringify(event.payload),event.schemaVersion);
 }
}
