import {env} from "cloudflare:test";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {executeTosLearningAsPrincipal} from "../src/transport/tos/tos-transport";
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
 const staffMemberId=createCanonicalId<"staff_member">(),email="pap2431-handover@pino.invalid";
 const parent=canonicalParentFixtureStatements(db,{parentUserId:parentId,fullName:"Synthetic Guardian",createdAt:at});
 await db.batch([
  db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'pap2431-handover','Test Center','Asia/Ho_Chi_Minh','active',?,?)").bind(centerId,at,at),
  db.prepare("INSERT INTO workforce_staff_members(id,display_label,email,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)").bind(staffMemberId,"Synthetic Reception",email,at,at),
  db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(actor,staffMemberId,at,at),
  ...canonicalStudentFixtureStatements(db,{studentProfileId,fullName:"Synthetic Learner",birthYear:2018,birthPrecision:"YEAR_ONLY",createdAt:at}).statements,
  ...parent.statements,...canonicalParentFixtureStatements(db,{parentUserId:otherParent,fullName:"Other",createdAt:at}).statements,
  db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE','PAP-2431-handover-test',?,?,1)").bind(studentProfileId,centerId,at,actor),
  db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'GUARDIAN',1,'ACTIVE',?,?,?,1)").bind(relationshipId,studentProfileId,parentId,at,at,at),
  db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'OTHER',0,'ACTIVE',?,?,?,1)").bind(otherLink,studentProfileId,otherParent,at,at,at)
 ]);
 const boot=await ensureFounderBootstrap(db,ctx,"pap2431-handover-founder@pino.invalid");
 await ensurePermissionRegistry(db,ctx);
 const founder:AccessPrincipal={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};
 const principal:AccessPrincipal={userId:actor,staffMemberId,externalProvider:"local_password",externalSubject:"local-password:"+actor,email};
 const access=new AccessService(db),roleId=await access.createRole(ctx,founder,{roleKey:"pap2431-handover",displayName:"Synthetic Reception",permissionKeys:["student.arrival.manage"]});
 await access.assignRole(ctx,founder,{userId:actor,roleId,scopeType:"CENTER",scopeId:centerId});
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
 const second=await house.checkIn(ctx,{studentProfileId,centerId,presetId:null,checkedInAt:"2026-11-27T10:02:00.000Z",actorUserId:actor,idempotencyKeyHash:"e".repeat(64),requestFingerprint:"f".repeat(64)});
 const readScope={centerId,studentProfileId,expectedVisitId:second.visit.id,expectedVersion:second.visit.version};
 const call=(method:string,path:string,body:Record<string,unknown>,idempotencyKey="pap2431-local-handover-transport")=>executeTosLearningAsPrincipal(env,{method,path,body,idempotencyKey},principal);
 const optionsResponse=await call("GET","pinoria/house/pickup-options",readScope);
 expect(optionsResponse).toMatchObject({status:200,body:{data:{centerId,studentProfileId,visitId:second.visit.id,visitVersion:1,options:[{relationshipId,relationshipVersion:2,relationshipType:"GUARDIAN"}]}}});
 expect((await call("GET","pinoria/house/pickup-options",{...readScope,centerId:"invalid"})).status).toBe(400);
 expect((await call("GET","pinoria/house/pickup-options",{...readScope,centerId:createCanonicalId<"center">()})).status).toBe(403);
 const verifiedBody={...readScope,checkedOutAt:"2026-11-27T10:03:00.000Z",reason:"Synthetic handover"};
 expect((await call("POST","pinoria/house/verified-check-out",verifiedBody)).status).toBe(400);
 const proof2=decodePickupProof({relationshipId:finalProof.relationshipId,relationshipVersion:finalProof.relationshipVersion,parentId:finalProof.parentId,personId:finalProof.personId,personVersion:finalProof.personVersion,identityVerified:true});
 const exact={...verifiedBody,pickupProof:proof2};
 expect((await call("POST","pinoria/house/check-out",exact)).status).toBe(400);
 expect(await call("POST","pinoria/house/verified-check-out",exact)).toMatchObject({status:200,body:{data:{visit:{id:second.visit.id,version:2,checkedOutAt:verifiedBody.checkedOutAt},handover:{relationshipId,identityVerified:true}}}});
 expect(await call("POST","pinoria/house/verified-check-out",exact)).toMatchObject({status:200,body:{data:{visit:{id:second.visit.id,version:2},handover:{relationshipId,identityVerified:true}}}});
 const third=await house.checkIn(ctx,{studentProfileId,centerId,presetId:null,checkedInAt:"2026-11-27T10:04:00.000Z",actorUserId:actor,idempotencyKeyHash:"1".repeat(64),requestFingerprint:"2".repeat(64)});
 const legacyBody={centerId,studentProfileId,expectedVersion:third.visit.version,checkedOutAt:"2026-11-27T10:05:00.000Z",reason:"Synthetic legacy physical departure"};
 for(let attempt=0;attempt<2;attempt++){
  expect((await call("POST","pinoria/house/check-out",legacyBody,"pap2431-local-legacy-checkout")).status).toBe(400);
 }
 expect((await visits.get(third.visit.id))?.checkedOutAt).toBeNull();
 expect(await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE action='PINORIA_HOUSE_GUARDIAN_HANDOVER' AND subject_id=?").bind(third.visit.id).first("n")).toBe(0);
 const thirdVerified={...legacyBody,expectedVisitId:third.visit.id,pickupProof:proof2};
 for(let attempt=0;attempt<2;attempt++){
  expect(await call("POST","pinoria/house/verified-check-out",thirdVerified,"pap2431-local-third-verified-checkout")).toMatchObject({status:200,body:{data:{visit:{id:third.visit.id,version:2,checkedOutAt:legacyBody.checkedOutAt},handover:{relationshipId,identityVerified:true}}}});
 }
 expect(await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE action='PINORIA_HOUSE_GUARDIAN_HANDOVER' AND subject_id=?").bind(third.visit.id).first("n")).toBe(1);
});

it("PAP-2431 proof decoder requires exact server option identity and explicit Staff attestation",()=>{
 const proof={relationshipId:createCanonicalId<"guardian_relationship">(),relationshipVersion:1,parentId:createCanonicalId<"parent_user">(),personId:createCanonicalId<"person">(),personVersion:1,identityVerified:true};
 expect(decodePickupProof(proof)).toEqual(proof);
 for(const p of [{...proof,identityVerified:false},{...proof,relationshipVersion:0},{...proof,personId:"bad"},{...proof,displayName:"untrusted"},null])expect(()=>decodePickupProof(p)).toThrow();
});
