import {env} from "cloudflare:test";
import {expect,it} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext} from "../src/app/request-context";
import {PinoriaHouseService} from "../src/modules/pinoria/application/pinoria-house-service";
import {ReceptionHandover,decodePickupProof} from "../src/modules/pinoria/application/reception-handover";
import {StudentVisitService} from "../src/modules/participation/application/student-visit-service";
import {canonicalParentFixtureStatements,canonicalStudentFixtureStatements} from "./helpers/canonical-person-actor-fixtures";

it("PAP-2431 current Parent/Guardian selection and atomic handover audit reject stale/foreign/OTHER proof",async()=>{
 const db=env.DB,at="2026-11-27T10:00:00.000Z",out="2026-11-27T10:01:00.000Z",ctx=createRequestContext("development");
 const studentProfileId=createCanonicalId<"student_profile">(),centerId=createCanonicalId<"center">(),actor=createCanonicalId<"access_user">(),parentId=createCanonicalId<"parent_user">(),otherParent=createCanonicalId<"parent_user">(),relationshipId=createCanonicalId<"guardian_relationship">(),otherLink=createCanonicalId<"guardian_relationship">();
 const parent=canonicalParentFixtureStatements(db,{parentUserId:parentId,fullName:"Synthetic Guardian",createdAt:at});
 await db.batch([
  db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'pap2431-handover','Test Center','Asia/Ho_Chi_Minh','active',?,?)").bind(centerId,at,at),
  db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,at,at),
  ...canonicalStudentFixtureStatements(db,{studentProfileId,fullName:"Synthetic Learner",birthYear:2018,birthPrecision:"YEAR_ONLY",createdAt:at}).statements,
  ...parent.statements,...canonicalParentFixtureStatements(db,{parentUserId:otherParent,fullName:"Other",createdAt:at}).statements,
  db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE','PAP-2431-handover-test',?,?,1)").bind(studentProfileId,centerId,at,actor),
  db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'GUARDIAN',1,'ACTIVE',?,?,?,1)").bind(relationshipId,studentProfileId,parentId,at,at,at),
  db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'OTHER',0,'ACTIVE',?,?,?,1)").bind(otherLink,studentProfileId,otherParent,at,at,at)
 ]);
 const visits=new StudentVisitService(db,()=>new Date(out)),handover=new ReceptionHandover(db);
 const house=new PinoriaHouseService(db,()=>new Date(out));
 const {visit}=await house.checkIn(ctx,{studentProfileId,centerId,presetId:null,checkedInAt:at,actorUserId:actor,idempotencyKeyHash:"a".repeat(64),requestFingerprint:"b".repeat(64)});
 const scope={centerId,studentProfileId,visitId:visit.id,visitVersion:visit.version};
 const options=await handover.options(scope,out);
 expect(options).toHaveLength(1);expect(options[0]?.relationshipId).toBe(relationshipId);
 expect(await handover.options({...scope,centerId:createCanonicalId<"center">()},out)).toEqual([]);
 const proof={...options[0]!,identityVerified:true as const};
 const checkout=(candidate:typeof proof)=>house.checkOut(ctx,{studentProfileId,centerId,expectedVisitId:visit.id,expectedVersion:visit.version,checkedOutAt:out,actorUserId:actor,reason:"Guardian handover",pickupProof:candidate,idempotencyKeyHash:"c".repeat(64),requestFingerprint:"d".repeat(64)});
 for(const stale of [{...proof,relationshipVersion:2},{...proof,relationshipId:otherLink},{...proof,personId:createCanonicalId<"person">()}]){
  await expect(checkout(stale)).rejects.toMatchObject({httpStatus:409});
  expect((await visits.get(visit.id))?.checkedOutAt).toBeNull();
 }
 expect(await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE action='PINORIA_HOUSE_GUARDIAN_HANDOVER' AND subject_id=?").bind(visit.id).first("n")).toBe(0);
 await db.prepare("UPDATE guardian_relationships SET version=2 WHERE id=?").bind(relationshipId).run();
 await expect(checkout(proof)).rejects.toMatchObject({httpStatus:409});
 expect((await visits.get(visit.id))?.checkedOutAt).toBeNull();
 const refreshed=(await handover.options(scope,out))[0]!;
 const finalProof={...refreshed,identityVerified:true as const};
 // Simulate a relationship revision after the preflight, inside the actual Visit CAS batch.
 const race=()=>visits.checkOutStudent(ctx,{studentProfileId,centerId,expectedVisitId:visit.id,expectedVersion:visit.version,checkedOutAt:out,checkedOutByUserId:actor,reason:"Synthetic concurrent relationship change",additionalStatements:({checkedOutAt,committedAt})=>[
  db.prepare("UPDATE guardian_relationships SET version=version+1 WHERE id=?").bind(relationshipId),
  handover.prepareAudit(ctx,scope,finalProof,actor,checkedOutAt,committedAt)
 ]});
 await expect(race()).rejects.toMatchObject({httpStatus:409});
 expect((await visits.get(visit.id))?.checkedOutAt).toBeNull();
 expect((await handover.options(scope,out))[0]?.relationshipVersion).toBe(finalProof.relationshipVersion);
 expect(await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE action='PINORIA_HOUSE_GUARDIAN_HANDOVER' AND subject_id=?").bind(visit.id).first("n")).toBe(0);
 const receipt=await checkout(finalProof);
 expect(receipt.visit.checkedOutAt).toBe(out);
 expect(receipt.handover).toEqual({relationshipId,identityVerified:true});
 expect((await checkout(finalProof)).handover).toEqual(receipt.handover);
 expect(await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE action='PINORIA_HOUSE_GUARDIAN_HANDOVER' AND subject_id=?").bind(visit.id).first("n")).toBe(1);
 expect(await handover.options(scope,out)).toEqual([]);
});

it("PAP-2431 proof decoder requires exact server option identity and explicit Staff attestation",()=>{
 const proof={relationshipId:createCanonicalId<"guardian_relationship">(),relationshipVersion:1,parentId:createCanonicalId<"parent_user">(),personId:createCanonicalId<"person">(),personVersion:1,identityVerified:true};
 expect(decodePickupProof(proof)).toEqual(proof);
 for(const p of [{...proof,identityVerified:false},{...proof,relationshipVersion:0},{...proof,personId:"bad"},{...proof,displayName:"untrusted"},null])expect(()=>decodePickupProof(p)).toThrow();
});
