/// <reference types="vite/client" />
import {env} from "cloudflare:test";
import {expect,it} from "vitest";
import personLedgerSql from "../ops/pap2029-person-pls-contract-candidate.sql?raw";
import personPitySql from "../ops/pap2029-person-wish-pity-candidate.sql?raw";
import nativePresenceSql from "../ops/pap2029-person-wish-native-draw-admission-candidate.sql?raw";
import nativeSettlementSql from "../ops/pap2029-person-wish-native-settlement-candidate.sql?raw";
import nativeOutcomesSql from "../ops/pap2029-person-wish-native-outcomes-candidate.sql?raw";
import nativeCommitSql from "../ops/pap2029-person-wish-native-commit-candidate.sql?raw";
import nativeReplaySql from "../ops/pap2029-person-wish-native-replay-candidate.sql?raw";
import nativeReverseSql from "../ops/pap2029-person-wish-native-reversal-candidate.sql?raw";
import nativeReverseReplaySql from "../ops/pap2029-person-wish-native-reversal-replay-candidate.sql?raw";
import staffPersistenceSql from "../ops/pap2425-staff-mission-persistence-candidate.sql?raw";
import fenceSql from "../ops/pap2029-person-pls-cutover-fence-candidate.sql?raw";
import activationSql from "../ops/pap2029-person-pls-empty-activation-candidate.sql?raw";
import nativeReconciliationSql from "../ops/pap2029-person-wish-native-reconciliation-candidate.sql?raw";
import nativeToppiReconciliationSql from "../ops/pap2029-person-pls-native-toppi-reconciliation-candidate.sql?raw";
import legacyProjectionSql from "../ops/pap2029-person-pls-source-projection.sql?raw";
import legacyReconciliationSql from "../ops/pap2029-person-pls-cutover-reconciliation.sql?raw";
import staffReconciliationSql from "../ops/pap2425-staff-training-pls-reconciliation-candidate.sql?raw";
import {composePersonPlsUnifiedReconciliationCandidate} from "../src/modules/wish/application/person-pls-unified-reconciliation-candidate";
import {createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {ensureInitialCenter} from "../src/modules/center/application/bootstrap";
import {D1CenterRepository} from "../src/modules/center/infrastructure/d1/center-repository";
import {PinoriaHouseService} from "../src/modules/pinoria/application/pinoria-house-service";
import {PinoriaPresenceService} from "../src/modules/pinoria/application/pinoria-presence-service";
import {PinoriaPlsLedgerService} from "../src/modules/pinoria/application/pinoria-pls-ledger-service";
import {CanonicalPublishedItemRarity} from "../src/modules/pinoria/application/pinoria-item-rarity";
import {PlsWishPolicyConfigurationRepository} from "../src/modules/wish/application/pls-wish-policy-configuration-repository";
import {PlsWishBannerConfigurationRepository} from "../src/modules/wish/application/pls-wish-banner-configuration-repository";
import {executeTosLearningAsPrincipal} from "../src/transport/tos/tos-transport";
import {executeBoAccessAsPrincipal} from "../src/transport/bo/bo-transport";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {canonicalStudentFixtureStatements} from "./helpers/canonical-person-actor-fixtures";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {NativeWishReversalRepositoryCandidate} from "../src/modules/wish/application/person-wish-native-reversal-repository-candidate";
import {NativeWishBoEventAdmissionCandidate} from "../src/modules/wish/application/person-wish-native-bo-event-admission-candidate";

it("clean PERSON activation: same Person Toppi plus Staff award, Wish spend, negative reopen and exact refund",async()=>{
 const db=env.DB,at=new Date().toISOString(),clock=()=>new Date(at),base=createRequestContext("development");
 const centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
 const actorUserId=(await ensureFounderBootstrap(db,base,"pap2029-mixed-founder@pino.invalid")).founderUserId;
 const context={...base,actor:{actorType:"user" as const,actorId:actorUserId,subject:"local-password:"+actorUserId}};
 await ensurePermissionRegistry(db,base);
 const schema=[personLedgerSql,personPitySql,nativePresenceSql,nativeSettlementSql,nativeOutcomesSql,nativeCommitSql,nativeReplaySql,nativeReverseSql,nativeReverseReplaySql,staffPersistenceSql];
 await db.batch(schema.flatMap(sql=>sql.trim().split(/;\s*\n(?=CREATE )/).map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s))));
 for(const sql of [fenceSql,activationSql])await db.batch(sql.trim().split(/;\s*\n(?=CREATE |INSERT INTO )/).map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
 await db.prepare("CREATE VIEW candidate_legacy_pls_source_projection AS "+legacyProjectionSql.trim().replace(/;$/,"")).run();
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_legacy_pls_source_projection").first()).toEqual({n:0});
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events").first()).toEqual({n:0});
 await db.prepare("UPDATE candidate_person_pls_cutover_control SET mode='DRAIN',epoch=2 WHERE mode='LEGACY' AND epoch=1").run();
 expect((await db.prepare("UPDATE candidate_person_pls_cutover_control SET mode='PERSON',epoch=3 WHERE mode='DRAIN' AND epoch=2").run()).meta.changes).toBe(1);
 const learner=createCanonicalId<"student_profile">(),staffId=createCanonicalId<"staff_member">(),staffUser=createCanonicalId<"access_user">(),manager=createCanonicalId<"access_user">(),missionId=createCanonicalId<"learning_mission">();
 const f=canonicalStudentFixtureStatements(db,{studentProfileId:learner,fullName:"Synthetic Mixed Adult",birthYear:1995,birthPrecision:"YEAR_ONLY",createdAt:at}),personId=f.personId;
 await db.batch([
  ...f.statements,
  db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(learner,centerId,"pap2029-clean-mixed",at,actorUserId),
  db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Synthetic Mixed Staff','active',?,?)").bind(staffId,at,at),
  db.prepare("INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)").bind(staffId,personId,at),
  db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(staffUser,staffId,at,at),
  db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").bind(manager,at,at),
  db.prepare("INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,'ACTIVE','AUTHORIZED_ASSIGNMENT','synthetic-mixed',?,?,?,?)").bind(createCanonicalId<"staff_center_membership">(),staffId,centerId,at,actorUserId,at,actorUserId),
  db.prepare("INSERT INTO learning_missions(id,code,name,level,status,category,pls_value,created_at,updated_at,created_by_user_id,updated_by_user_id,version) VALUES(?,'MIXEDQA','Mixed Training QA',1,'ACTIVE','Staff Training',60,?,?,?,?,1)").bind(missionId,at,at,actorUserId,actorUserId)
 ]);
 const role=async(user:string,keys:string[])=>{
  const r=createCanonicalId<"access_role">(),a=createCanonicalId<"access_role_assignment">();
  await db.batch([
   db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,'custom','active',?,?)").bind(r,r,"Synthetic mixed role",at,at),
   ...keys.map(key=>db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key=?").bind(r,at,key)),
   db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,created_at) VALUES(?,?,?,'CENTER',?,?,?)").bind(a,user,r,centerId,at,at)
  ]);
 };
 await role(staffUser,["staff.mission_assignment.register_self","staff.mission_assignment.cancel_self","staff.mission_assignment.view_self","pinoria.wish.view","pinoria.wish.draw"]);
 await role(manager,["team.bo.access","staff.mission_assignment.view","staff.mission_assignment.complete","staff.mission_assignment.reopen","pinoria.wish_event.view","pinoria.wish_event.invalidate"]);
 const staffPrincipal:AccessPrincipal={userId:staffUser,staffMemberId:staffId,externalProvider:"staff_pin",externalSubject:"mixed-staff-qa",email:"mixed-staff@pino.invalid"};
 const managerPrincipal:AccessPrincipal={userId:manager,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+manager,email:"mixed-manager@pino.invalid"};
 const tos=(method:string,path:string,body:Record<string,unknown>,idempotencyKey?:string)=>executeTosLearningAsPrincipal(env,{method,path,body:{centerId,...body},...(idempotencyKey===undefined?{}:{idempotencyKey})},staffPrincipal);
 const bo=(method:string,path:string,body:Record<string,unknown>,idempotencyKey?:string)=>executeBoAccessAsPrincipal(env,{method,path,resource:{centerId},body,...(idempotencyKey===undefined?{}:{idempotencyKey})},managerPrincipal);
 const ledger=new PinoriaPlsLedgerService(db,clock);
 const earnInput={studentProfileId:learner,sourceReceiptId:"pap2029-clean-mixed-earn",sourceLearnerRef:"qa",rewardCode:"PLS" as const,amount:20,earnedAt:at};
 const credit=await ledger.ingest(base,earnInput);
 expect(credit.balanceAfter).toBe(20);
 const arrived=await new PinoriaHouseService(db,clock).checkIn(base,{studentProfileId:learner,centerId,presetId:null,checkedInAt:at,actorUserId,idempotencyKeyHash:"a".repeat(64),requestFingerprint:"b".repeat(64)});
 const balance=async()=> (await ledger.balance(learner,"development")).balance;
 const presence=async()=> (await new PinoriaPresenceService(db).snapshot(centerId,"development")).actors.find(a=>a.sources.some(s=>s.sourceId===arrived.visit.id))?.experience?.resources.plsBalance;
 expect(await balance()).toBe(20);
 expect(await presence()).toBe(20);
 const missionPath="learning/staff-mission-assignments";
 expect(await tos("POST",missionPath,{missionId},"mixed-register")).toMatchObject({status:200,body:{data:{missionId,plsValueSnapshot:60}}});
 const assignment=await db.prepare("SELECT id FROM staff_mission_assignment_candidates WHERE mission_id=? AND staff_member_id=?").bind(missionId,staffId).first<{id:string}>();
 if(!assignment)throw Error("Missing actual Staff registration");
 const complete=()=>bo("POST",missionPath+"/"+assignment.id+"/complete",{expectedVersion:1},"mixed-complete");
 expect(await complete()).toMatchObject({status:200,body:{data:{statusAfter:"COMPLETED",version:2}}});
 expect(await complete()).toMatchObject({status:200,body:{data:{statusAfter:"COMPLETED",version:2}}});
 expect(await balance()).toBe(80);
 const pool=[];
 const rewardBytes=Uint8Array.from([137,80,78,71,13,10,26,10]),rewardHash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",rewardBytes)),b=>b.toString(16).padStart(2,"0")).join("");
 const rewardKey="pinoria/item/uploads/"+rewardHash+".png";
 await env.MEDIA.put(rewardKey,rewardBytes,{httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:rewardHash}});
 for(const rarity of [3,4,5] as const){
  const itemId=createCanonicalId<"pinoria_item">(),revisionId=createCanonicalId<"pinoria_item_revision">();
  await db.prepare("INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,revision,created_by_user_id,created_at,updated_at,published_at) VALUES(?,?,?,'WEARABLE','HAIR','PUBLISHED',?,'image/png',1,?,0,0,1,1,?,?,?,?)").bind(itemId,"qa-"+itemId,"QA Item "+rarity,"pinoria/item/uploads/"+itemId,"a".repeat(64),actorUserId,at,at,at).run();
  await db.prepare("INSERT INTO pinoria_item_revisions(id,item_id,revision,action,snapshot_json,actor_user_id,request_id,created_at) VALUES(?,?,1,'PUBLISHED',?,?,?,?)").bind(revisionId,itemId,JSON.stringify({displayName:"QA Item "+rarity,type:"WEARABLE",status:"PUBLISHED",rarity,asset:{key:rewardKey,mimeType:"image/png",byteSize:rewardBytes.length,sha256:rewardHash}}),actorUserId,context.requestId,at).run();
  pool.push({itemId,revision:1,weight:1,featured:false});
 }
 const authority=new CanonicalPublishedItemRarity(db),policyRepo=new PlsWishPolicyConfigurationRepository(db,clock),bannerRepo=new PlsWishBannerConfigurationRepository(db,authority,clock);
 await policyRepo.saveDraft(context,{centerId,expectedDraftVersion:0,expectedPointerVersion:0,name:"QA mixed policy",cost:10,definition:{rates:[0.8036,0.1764,0.02],hard4:5,hard5:16,soft5:12,curve:[{position:12,rate:0.08},{position:13,rate:0.16},{position:14,rate:0.3},{position:15,rate:0.55},{position:16,rate:1}],featuredGuarantee:false,media:{"3":null,"4":null,"5":null}}});
 const policy=await policyRepo.publish(context,{centerId,draftVersion:1,expectedPointerVersion:0});
 const bannerId=createCanonicalId<"pinoria_wish_banner">();
 await bannerRepo.saveDraft(context,{bannerId,expectedDraftVersion:0,expectedPointerVersion:0,centerId:null,familyId:"default",name:"QA mixed banner",startsAt:new Date(Date.parse(at)-86400000).toISOString(),endsAt:new Date(Date.parse(at)+86400000).toISOString(),pool});
 const banner=await bannerRepo.publish(context,{bannerId,draftVersion:1,expectedPointerVersion:0});
 const wish="pinoria/person-pls-wish/",scope={personId,sourceType:"STUDENT_VISIT",sourceId:arrived.visit.id};
 expect(await tos("GET",wish+"quote",scope)).toMatchObject({status:200,body:{data:{personId,balance:80,status:"READY"}}});
 const draw=()=>tos("POST",wish+"draw",{...scope,policyRevisionId:policy.revisionId,bannerRevisionId:banner.revisionId,expectedCost:10,count:5},"mixed-wish-draw");
 expect(await draw()).toMatchObject({status:201,body:{data:{balanceBefore:80,balanceAfter:30,count:5,replayed:false}}});
 const event=await db.prepare("SELECT id FROM candidate_person_pls_events WHERE person_id=? AND source_kind='WISH_DRAW'").bind(personId).first<{id:string}>();
 if(!event)throw Error("Missing actual native Wish event");
 expect(await draw()).toMatchObject({status:201,body:{data:{eventId:event.id,balanceAfter:30,replayed:true}}});
 expect(await balance()).toBe(30);
 const reopen=()=>bo("POST",missionPath+"/"+assignment.id+"/reopen",{expectedVersion:2,reason:"Correct synthetic mixed evidence"},"mixed-reopen");
 expect(await reopen()).toMatchObject({status:200,body:{data:{statusAfter:"ASSIGNED",version:3}}});
 expect(await reopen()).toMatchObject({status:200,body:{data:{statusAfter:"ASSIGNED",version:3}}});
 expect(await balance()).toBe(-30);
 expect(await presence()).toBe(-30);
 const eventPath=wish+"events/"+event.id;
 expect(await bo("GET",eventPath,{})).toMatchObject({status:200,body:{data:{eventId:event.id,personId,status:"COMMITTED"}}});
 const reversal=new NativeWishReversalRepositoryCandidate(db),managerContext={...base,actor:{actorType:"user" as const,actorId:manager,subject:managerPrincipal.externalSubject}};
 const raceKey={centerId,eventId:event.id,reason:"Race must roll back",requestKeyHash:"f".repeat(64)};
 const race=(change:()=>Promise<unknown>,restore:()=>Promise<unknown>)=>new NativeWishBoEventAdmissionCandidate(db,new AccessService(db),{reverse:async(c,k,expectedStaff)=>{
  await change();
  try{return await reversal.reverse(c,k,expectedStaff);}finally{await restore();}
 }});
 const aclRace=race(()=>db.prepare("UPDATE access_role_assignments SET status='removed' WHERE user_id=?").bind(manager).run(),()=>db.prepare("UPDATE access_role_assignments SET status='active' WHERE user_id=?").bind(manager).run());
 await expect(aclRace.invalidate(managerContext,managerPrincipal,raceKey)).rejects.toMatchObject({httpStatus:409});
 expect(await balance()).toBe(-30);
 const sourceRace=race(()=>db.prepare("DELETE FROM student_center_affiliations WHERE student_profile_id=? AND center_id=?").bind(learner,centerId).run(),()=>db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(learner,centerId,"pap2029-clean-mixed",at,actorUserId).run());
 await expect(sourceRace.invalidate(managerContext,managerPrincipal,raceKey)).rejects.toMatchObject({httpStatus:409});
 expect(await balance()).toBe(-30);
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_wish_native_reversals WHERE draw_id=?").bind(event.id).first()).toEqual({n:0});
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events WHERE reversal_of=?").bind(event.id).first()).toEqual({n:0});
 const invalidate=()=>bo("POST",eventPath+"/invalidate",{reason:"Correct synthetic mixed draw"},"mixed-wish-invalidate");
 expect(await invalidate()).toMatchObject({status:200,body:{data:{receipt:{eventId:event.id,refund:50,balanceAfter:20,replayed:false},readback:{status:"INVALIDATED"}}}});
 expect(await invalidate()).toMatchObject({status:200,body:{data:{receipt:{eventId:event.id,refund:50,balanceAfter:20,replayed:true}}}});
 expect(await balance()).toBe(20);
 expect(await presence()).toBe(20);
 expect(await ledger.ingest(base,earnInput)).toEqual({...credit,replayed:true});
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events WHERE person_id=?").bind(personId).first()).toEqual({n:5});
 const unified=composePersonPlsUnifiedReconciliationCandidate(legacyReconciliationSql,staffReconciliationSql,nativeReconciliationSql,nativeToppiReconciliationSql);
 expect(await db.prepare(unified).bind("development").first()).toMatchObject({legacy_sources:0,training_expected:2,training_actual:2,native_sources:3,native_actual:3,unresolved_sources:0,duplicate_sources:0,missing_events:0,extra_events:0,mismatched_events:0,net_mismatches:0,reconciliation_clean:1});
},120000);
