import fenceCandidateSql from "../ops/pap2029-person-pls-cutover-fence-candidate.sql?raw";
/// <reference types="vite/client" />
import personLedgerSql from "../ops/pap2029-person-pls-contract-candidate.sql?raw";
import personPitySql from "../ops/pap2029-person-wish-pity-candidate.sql?raw";
import nativePresenceSql from "../ops/pap2029-person-wish-native-draw-admission-candidate.sql?raw";
import nativeSettlementSql from "../ops/pap2029-person-wish-native-settlement-candidate.sql?raw";
import nativeOutcomesSql from "../ops/pap2029-person-wish-native-outcomes-candidate.sql?raw";
import nativeCommitSql from "../ops/pap2029-person-wish-native-commit-candidate.sql?raw";
import nativeReplaySql from "../ops/pap2029-person-wish-native-replay-candidate.sql?raw";
import nativeReverseSql from "../ops/pap2029-person-wish-native-reversal-candidate.sql?raw";
import nativeReverseReplaySql from "../ops/pap2029-person-wish-native-reversal-replay-candidate.sql?raw";
import nativeReconciliationSql from "../ops/pap2029-person-wish-native-reconciliation-candidate.sql?raw";
import nativeToppiReconciliationSql from "../ops/pap2029-person-pls-native-toppi-reconciliation-candidate.sql?raw";
import legacyProjectionSql from "../ops/pap2029-person-pls-source-projection.sql?raw";
import legacyReconciliationSql from "../ops/pap2029-person-pls-cutover-reconciliation.sql?raw";
import staffReconciliationSql from "../ops/pap2425-staff-training-pls-reconciliation-candidate.sql?raw";
import staffPersistenceSql from "../ops/pap2425-staff-mission-persistence-candidate.sql?raw";
import {composePersonPlsUnifiedReconciliationCandidate} from "../src/modules/wish/application/person-pls-unified-reconciliation-candidate";
import {NativeWishReversalRepositoryCandidate} from "../src/modules/wish/application/person-wish-native-reversal-repository-candidate";
import {NativeWishBoEventAdmissionCandidate} from "../src/modules/wish/application/person-wish-native-bo-event-admission-candidate";
import {PlsWishPublishedItemRead} from "../src/modules/wish/application/pls-wish-published-item-read";
import {NativeWishDrawRepositoryCandidate} from "../src/modules/wish/application/person-wish-native-draw-repository-candidate";
import {NativeWishSnapshotCandidate} from "../src/modules/wish/application/person-wish-native-snapshot-candidate";
import {NativeWishDrawAdmissionCandidate} from "../src/modules/wish/application/person-wish-native-draw-admission-candidate";
import {dispatchNativePersonWishRuntimeCandidate} from "../src/transport/tos/person-pls-wish-runtime-candidate";
import {StudentVisitService} from "../src/modules/participation/application/student-visit-service";
import {NativeWishReceptionCountCandidate} from "../src/modules/wish/application/person-wish-native-reception-count-candidate";
import {NativeWishRevealCandidate} from "../src/modules/wish/application/person-wish-native-reveal-candidate";
import {NativeWishQuoteCandidate} from "../src/modules/wish/application/person-wish-native-quote-candidate";
import {NativeWishEligibilityCandidate} from "../src/modules/wish/application/person-wish-native-eligibility-candidate";
import {AuditRepository} from "../src/platform/audit/audit-repository";
import {createAuditEvent} from "../src/platform/audit/audit-factory";
import {loadNativeWishScopeCandidate,prepareNativeWishPresenceCandidate} from "../src/modules/wish/application/person-wish-native-scope-candidate";
import {D1AtomicWriter} from "../src/platform/persistence/atomic-writer";
import {prepareCandidateStudentPlsSource} from "../src/modules/wish/application/person-pls-student-source-candidate";
import {prepareCandidateWishPersonSource} from "../src/modules/wish/application/person-pls-wish-source-candidate";
// PAP-2029 local D1 projection regression; no live environment.
import "./helpers/enable-legacy-person-actor-fixture-views";
import { env } from "cloudflare:test";
import { expect,it } from "vitest";
import {wishReversalConflict} from "../src/modules/wish/application/pls-wish-bo-event-admission";
it("PAP-2092 maps only known reversal conflicts, not corruption or arbitrary messages",()=>{
 for(const message of ["WISH_ALREADY_REVERSED","WISH_REPLAY_CONFLICT","D1_ERROR: WISH_REVERSE_SCOPE: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_TRIGGER)","WISH_REVERSE_LATER_OUTCOME: SQLITE_CONSTRAINT_TRIGGER"])expect(wishReversalConflict(new Error(message))).toBe(true);
 for(const message of ["WISH_RECEIPT_CORRUPT","WISH_REVERSAL_RECEIPT_INVALID","D1_ERROR: WISH_REVERSE_INCOMPLETE: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_TRIGGER)","prefix WISH_REPLAY_CONFLICT","WISH_REVERSE_SCOPE: arbitrary failure"])expect(wishReversalConflict(new Error(message))).toBe(false);
 expect(wishReversalConflict("WISH_REPLAY_CONFLICT")).toBe(false);
});
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { PinoriaHouseService } from "../src/modules/pinoria/application/pinoria-house-service";
import { PinoriaPresenceService } from "../src/modules/pinoria/application/pinoria-presence-service";
import { PinoriaPlsLedgerService } from "../src/modules/pinoria/application/pinoria-pls-ledger-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
it("PAP-2029 real local D1 ledger and presence project the same net PLS; historical earn receipt is unchanged",async()=>{
 const db=env.DB,at="2026-11-17T01:00:00.000Z",context=createRequestContext("development");
 const centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
 const actorUserId=(await ensureFounderBootstrap(db,context,"pap2029-founder@pino.invalid")).founderUserId;
 const learner=createCanonicalId<"student_profile">();
 await db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Wish QA',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(learner,at,at).run();
 await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(learner,centerId,"pap2029-local-qa",at,actorUserId).run();
 const ledger=new PinoriaPlsLedgerService(db,()=>new Date(at));
 const input={studentProfileId:learner,sourceReceiptId:"pap2029-qa-earn",sourceLearnerRef:"pap2029-qa",rewardCode:"PLS" as const,amount:100,earnedAt:at};
 await ledger.ingest(context,input);
 const arrived=await new PinoriaHouseService(db,()=>new Date(at)).checkIn(context,{studentProfileId:learner,centerId,presetId:null,checkedInAt:at,actorUserId,idempotencyKeyHash:"1".repeat(64),requestFingerprint:"2".repeat(64)});
 // Synthetic debit tests projection only; does not represent a committed Wish event.
 await db.prepare("INSERT INTO pinoria_wish_pls_debits(id,student_profile_id,actor_user_id,unit_cost,draw_count,request_key_hash,request_fingerprint,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(createCanonicalId<"pinoria_wish_debit">(),learner,actorUserId,10,2,"3".repeat(64),"4".repeat(64),at).run();
 expect((await ledger.balance(learner)).balance).toBe(80);
 const actor=(await new PinoriaPresenceService(db).snapshot(centerId)).actors.find(a=>a.sources.some(s=>s.sourceId===arrived.visit.id));
 expect(actor?.experience?.resources.plsBalance).toBe(80);
 expect(await ledger.ingest(context,input)).toMatchObject({balanceAfter:100,replayed:true});
});


import { policyRevealMedia } from "../src/modules/wish/domain/pls-wish-reveal-media";
import { PlsWishRevealProjection } from "../src/modules/wish/application/pls-wish-reveal-projection";
import { R2MediaStorage } from "../src/modules/media/infrastructure/r2/r2-media-storage";
import { PlsWishAtomicDrawRepository } from "../src/modules/wish/application/pls-wish-atomic-draw-repository";
import { PlsWishDrawSnapshotLoader } from "../src/modules/wish/application/pls-wish-draw-snapshot-loader";
import { PlsWishAtomicReversalRepository } from "../src/modules/wish/application/pls-wish-atomic-reversal-repository";
import { PlsWishReversalSnapshotLoader } from "../src/modules/wish/application/pls-wish-reversal-snapshot-loader";
import { PlsWishPolicyConfigurationRepository } from "../src/modules/wish/application/pls-wish-policy-configuration-repository";
import { PlsWishBannerConfigurationRepository } from "../src/modules/wish/application/pls-wish-banner-configuration-repository";
import { PlsWishEventReadRepository } from "../src/modules/wish/application/pls-wish-event-read-repository";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
import type { PlsWishRarity } from "../src/modules/wish/domain/pls-wish-plan";
import { PlsWishConfigurationReadRepository } from "../src/modules/wish/application/pls-wish-configuration-read-repository";
import { PlsWishHoConfigurationAdmission } from "../src/modules/wish/application/pls-wish-ho-configuration-admission";
import { PlsWishTosReadProjection } from "../src/modules/wish/application/pls-wish-tos-read-projection";
import { PlsWishTosDrawAdmission } from "../src/modules/wish/application/pls-wish-tos-draw-admission";
import { decodeTosPlsWishDraw } from "../src/transport/tos/pls-wish-command";
import {dispatchHoPlsWishConfig} from "../src/transport/ho/pls-wish-config-transport";
import {dispatchTosPlsWishRuntime} from "../src/transport/tos/pls-wish-runtime";
import {executeBoAccessAsPrincipal} from "../src/transport/bo/bo-transport";
import {CanonicalPublishedItemRarity} from "../src/modules/pinoria/application/pinoria-item-rarity";
import {dispatchBoPlsWishEvent} from "../src/transport/bo/pls-wish-event-transport";
import {PlsWishBoEventAdmission} from "../src/modules/wish/application/pls-wish-bo-event-admission";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { WorkforceStaffMemberAccessProofProvider } from "../src/modules/workforce/application/staff-member-access-proof-provider";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
it("PAP-2029 full local D1 Wish configuration, draw, duplicate, replay, reversal and projection",async()=>{
 const db=env.DB,at="2026-11-17T01:00:00.000Z",clock=()=>new Date(at),base=createRequestContext("development");
 const centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
 const actorUserId=(await ensureFounderBootstrap(db,base,"pap2029-founder@pino.invalid")).founderUserId;
 const context={...base,actor:{actorType:"user" as const,actorId:actorUserId,subject:"synthetic-local-qa"}};
 const orderedSchema=[personLedgerSql,personPitySql,nativePresenceSql,nativeSettlementSql,nativeOutcomesSql,nativeCommitSql,nativeReplaySql,nativeReverseSql,nativeReverseReplaySql,staffPersistenceSql];
 await db.batch(orderedSchema.flatMap(sql=>sql.trim().split(/;\s*\n(?=CREATE )/).map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s))));
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events").first()).toMatchObject({n:0});
 expect(await db.prepare("SELECT COUNT(*) n FROM staff_mission_assignment_candidates").first()).toMatchObject({n:0});
 const learner=createCanonicalId<"student_profile">();
 await db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Wish transaction QA',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(learner,at,at).run();
 await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(learner,centerId,"pap2029-local-transaction",at,actorUserId).run();
 const ledger=new PinoriaPlsLedgerService(db,clock);
 const input={studentProfileId:learner,sourceReceiptId:"pap2029-tx-earn",sourceLearnerRef:"pap2029-tx",rewardCode:"PLS" as const,amount:100,earnedAt:at};
 const earn=await ledger.ingest(base,input);
 const arrived=await new PinoriaHouseService(db,clock).checkIn(base,{studentProfileId:learner,centerId,presetId:null,checkedInAt:at,actorUserId,idempotencyKeyHash:"a".repeat(64),requestFingerprint:"b".repeat(64)});
 const personLink=await db.prepare("SELECT person_id FROM person_student_profile_links WHERE student_profile_id=?").bind(learner).first<{person_id:string}>();
 const earnAudit=await db.prepare("SELECT id FROM audit_events WHERE request_id=? AND action='PINORIA_PLS_EARNED' AND subject_id=?").bind(base.requestId,learner).first<{id:string}>();
 if(!personLink||!earnAudit)throw new Error("Missing exact historical identity or earn audit");
 const personId=parseCanonicalId<"person">(personLink.person_id);
 const writer=new D1AtomicWriter(db);
 await writer.commit([prepareCandidateStudentPlsSource(db,base,{eventId:createCanonicalId<"person_pls_event">(),sourceId:earn.ledgerId,auditId:parseCanonicalId<"audit_event">(earnAudit.id),personId,kind:"TOPPI_PRACTICE"})]);
 const personBalance=()=>db.prepare("SELECT balance FROM candidate_person_pls_balances WHERE person_id=?").bind(personId).first();
 expect(await personBalance()).toMatchObject({balance:100});
 const pool=[],rarities=new Map<string,{revisionId:string;rarity:PlsWishRarity}>();
 const rewardBytes=Uint8Array.from([137,80,78,71,13,10,26,10]),rewardHash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",rewardBytes)),b=>b.toString(16).padStart(2,"0")).join("");
 const rewardKey="pinoria/item/uploads/"+rewardHash+".png";
 await env.MEDIA.put(rewardKey,rewardBytes,{httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:rewardHash}});
 for(const rarity of [3,4,5] as const){
   const itemId=createCanonicalId<"pinoria_item">(),revisionId=createCanonicalId<"pinoria_item_revision">();
   await db.prepare("INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,revision,created_by_user_id,created_at,updated_at,published_at) VALUES(?,?,?,'WEARABLE','HAIR','PUBLISHED',?,'image/png',1,?,0,0,1,1,?,?,?,?)").bind(itemId,"qa-"+itemId,"QA Item "+rarity,"pinoria/item/uploads/"+itemId,"a".repeat(64),actorUserId,at,at,at).run();
   await db.prepare("INSERT INTO pinoria_item_revisions(id,item_id,revision,action,snapshot_json,actor_user_id,request_id,created_at) VALUES(?,?,1,'PUBLISHED',?,?,?,?)").bind(revisionId,itemId,JSON.stringify({displayName:'QA Item '+rarity,type:"WEARABLE",status:"PUBLISHED",rarity,asset:{key:rewardKey,mimeType:"image/png",byteSize:rewardBytes.length,sha256:rewardHash}}),actorUserId,context.requestId,at).run();
   rarities.set(itemId,{revisionId,rarity});pool.push({itemId,revision:1,weight:1,featured:false});
 }
 // Explicit synthetic Item snapshots in isolated D1; actual canonical rarity reader.
 const authority=new CanonicalPublishedItemRarity(db);
 for(const [id,r] of rarities)expect(await authority.read(id,1,r.revisionId)).toBe(r.rarity);
 const policyRepo=new PlsWishPolicyConfigurationRepository(db,clock),bannerRepo=new PlsWishBannerConfigurationRepository(db,authority,clock);
 await policyRepo.saveDraft(context,{centerId,expectedDraftVersion:0,expectedPointerVersion:0,name:"QA policy",cost:10,definition:{rates:[0.8036,0.1764,0.02],hard4:5,hard5:16,soft5:12,curve:[{position:12,rate:0.08},{position:13,rate:0.16},{position:14,rate:0.3},{position:15,rate:0.55},{position:16,rate:1}],featuredGuarantee:false,media:{"3":"https://assets.pinohouse.art/qa/wish-3.webm","4":null,"5":null}}});
 const configRead=new PlsWishConfigurationReadRepository(db);
 const ho=new PlsWishHoConfigurationAdmission(new AccessService(db),configRead,policyRepo,bannerRepo);
 await ensurePermissionRegistry(db,base);
 const principal:AccessPrincipal={userId:actorUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+actorUserId,email:"pap2029-founder@pino.invalid"};
 expect(await ho.policies(context,principal)).toMatchObject([{recordId:centerId,pointerVersion:0}]);
 const otherId=createCanonicalId<"access_user">();
 await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(otherId,at,at).run();
 const other={...principal,userId:otherId,externalSubject:"local-password:"+otherId};
 const otherContext={...context,actor:{...context.actor,actorId:otherId}};
 await expect(ho.policies(otherContext,other)).rejects.toMatchObject({httpStatus:403});
 await expect(ho.publishPolicy(otherContext,other,{centerId,draftVersion:1,expectedPointerVersion:0})).rejects.toMatchObject({httpStatus:403});
 await expect(ho.policies(context,other)).rejects.toMatchObject({httpStatus:403});
 await expect(ho.policies(context,{...principal,externalProvider:"support"})).rejects.toMatchObject({httpStatus:403});
 await expect(ho.policies(context,{...principal,externalProvider:"staff_pin"})).rejects.toMatchObject({httpStatus:403});
 await expect(ho.policies(context,{...principal,externalProvider:"cloudflare_access"})).rejects.toMatchObject({httpStatus:403});
 await expect(ho.policies({...context,environment:"production"},principal)).rejects.toMatchObject({httpStatus:403});

 expect(await configRead.policies()).toMatchObject([{recordId:centerId,pointerVersion:0,active:false,published:null,pendingDraft:{version:1},staleDraft:false,createdAt:at,updatedAt:at,createdByUserId:actorUserId,updatedByUserId:actorUserId,createdByUser:null,updatedByUser:null}]);
 const policy=await ho.publishPolicy(context,principal,{centerId,draftVersion:1,expectedPointerVersion:0});
 expect(await configRead.policies()).toMatchObject([{recordId:centerId,pointerVersion:1,active:true,published:{id:policy.revisionId},pendingDraft:null}]);
  const publishedPolicy=(await configRead.policies())[0]?.published;
 expect(policyRevealMedia(JSON.parse(publishedPolicy!.definition_json) as unknown)).toEqual({"3":"https://assets.pinohouse.art/qa/wish-3.webm","4":null,"5":null});
 const bannerId=createCanonicalId<"pinoria_wish_banner">();
 await bannerRepo.saveDraft(context,{bannerId,expectedDraftVersion:0,expectedPointerVersion:0,centerId:null,familyId:"default",name:"QA banner",startsAt:"2026-11-01T00:00:00.000Z",endsAt:"2026-12-01T00:00:00.000Z",pool});
 expect(await configRead.banners()).toMatchObject([{recordId:bannerId,pointerVersion:0,active:false,pendingDraft:{center_id:null,version:1}}]);
 const banner=await bannerRepo.publish(context,{bannerId,draftVersion:1,expectedPointerVersion:0});
 expect(await configRead.banners()).toMatchObject([{recordId:bannerId,pointerVersion:1,active:true,published:{id:banner.revisionId,center_id:null},pendingDraft:null}]);
 expect(await dispatchHoPlsWishConfig(env,context,new AccessService(db),principal,{method:"GET",path:"pinoria/pls-wish/config/banners"})).toMatchObject({status:200,body:{data:[{recordId:bannerId}]}});
 await expect(dispatchHoPlsWishConfig(env,otherContext,new AccessService(db),other,{method:"GET",path:"pinoria/pls-wish/config/banners"})).rejects.toMatchObject({httpStatus:403});
 expect((await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/pls-wish/config/banners"},principal)).status).toBe(404);
 await expect(dispatchHoPlsWishConfig(env,{...context,environment:"production"},new AccessService(db),principal,{method:"GET",path:"pinoria/pls-wish/config/banners"})).rejects.toMatchObject({httpStatus:403});
 const key=await decodeTosPlsWishDraw({learnerId:learner,centerId,policyRevisionId:policy.revisionId,bannerRevisionId:banner.revisionId,expectedCost:10,count:2},"pap2029-local-draw");
 const loader=new PlsWishDrawSnapshotLoader(db,authority,clock),repo=new PlsWishAtomicDrawRepository(db,clock,()=>({next:()=>0.9}));
 // Real local AccessService and canonical workforce proof; no actual browser login.
 await ensurePermissionRegistry(db,base);
 const access=new AccessService(db),staffId=createCanonicalId<"staff_member">(),staffUserId=createCanonicalId<"access_user">();
 await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'QA Wish Reader','active',?,?)").bind(staffId,at,at).run();
 await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(staffUserId,staffId,at,at).run();
 const role=await access.createRole(context,principal,{roleKey:"pap2029-wish-reader",displayName:"QA Wish Reader",permissionKeys:["pinoria.wish.view"]});
 await access.assignRole(context,principal,{userId:staffUserId,roleId:role,scopeType:"CENTER",scopeId:centerId});
 const staffPrincipal:AccessPrincipal={userId:staffUserId,staffMemberId:staffId,externalProvider:"staff_pin",externalSubject:"local-qa-staff",email:"qa-wish-reader@pino.invalid"};
 const staffContext={...context,actor:{...context.actor,actorId:staffUserId}};
 const proof=await new WorkforceStaffMemberAccessProofProvider(db).getProof(staffId);
 expect(proof).toEqual({staffMemberId:staffId,active:true});
 const quote=new PlsWishTosReadProjection(db,access,loader,clock);
 expect(await quote.quote(staffContext,staffPrincipal,proof,{centerId,learnerId:learner})).toMatchObject({balance:100,status:"READY",visitId:arrived.visit.id,banners:[{bannerRevisionId:banner.revisionId,policyRevisionId:policy.revisionId,unitCost:10,maxCount:10,pity:{since4:0,since5:0,guarantee:false}}]});
 const runtimeQuote=await dispatchTosPlsWishRuntime(env,staffContext,access,staffPrincipal,proof,{method:"GET",path:"pinoria/pls-wish/quote",body:{centerId,learnerId:learner}});
 expect(runtimeQuote).toMatchObject({status:200,body:{data:{balance:100}}});
 await expect(dispatchTosPlsWishRuntime(env,staffContext,access,staffPrincipal,proof,{method:"GET",path:"pinoria/person-pls-wish/eligibility",body:{centerId,personId:learner}})).rejects.toMatchObject({httpStatus:409});
 await expect(dispatchTosPlsWishRuntime(env,{...staffContext,environment:"production"},access,staffPrincipal,proof,{method:"GET",path:"pinoria/pls-wish/quote",body:{centerId,learnerId:learner}})).rejects.toMatchObject({httpStatus:403});
 await expect(quote.quote(staffContext,staffPrincipal,proof,{centerId:createCanonicalId<"center">(),learnerId:learner})).rejects.toMatchObject({httpStatus:403});
 await expect(quote.quote(staffContext,staffPrincipal,null,{centerId,learnerId:learner})).rejects.toMatchObject({httpStatus:403});
 await expect(quote.quote(context,staffPrincipal,proof,{centerId,learnerId:learner})).rejects.toMatchObject({httpStatus:403});
 await expect(access.authorize(staffPrincipal,"pinoria.wish.draw",{centerId})).rejects.toMatchObject({httpStatus:403});
 const admission=new PlsWishTosDrawAdmission(db,access,repo,loader);
 await expect(admission.draw(staffContext,staffPrincipal,proof,key)).rejects.toMatchObject({httpStatus:403});
 expect((await ledger.balance(learner)).balance).toBe(100);
 const roleUpdatedAt=async()=>{const r=await db.prepare("SELECT updated_at FROM access_roles WHERE id=?").bind(role).first<{updated_at:string}>();if(!r)throw new Error("missing QA role");return r.updated_at;};
 await access.updateRole(context,principal,role,{permissionKeys:["pinoria.wish.view","pinoria.wish.draw"],expectedUpdatedAt:await roleUpdatedAt()});
 await expect(admission.draw(staffContext,staffPrincipal,null,key)).rejects.toMatchObject({httpStatus:403});
 const draw=await admission.draw(staffContext,staffPrincipal,proof,key);
 expect(draw).toMatchObject({replayed:false,balanceBefore:100,balanceAfter:80,count:2});
 // Historical source rehearsal only, after the actual legacy commit; NOT runtime dual-write.
 const personDrawId=createCanonicalId<"person_pls_event">(),personRefundId=createCanonicalId<"person_pls_event">();
 const debitId=parseCanonicalId<"pinoria_wish_debit">(draw.eventId);
 const personSource=(kind:"WISH_DRAW"|"WISH_REFUND")=>prepareCandidateWishPersonSource(db,kind==="WISH_DRAW"?staffContext:context,{eventId:kind==="WISH_DRAW"?personDrawId:personRefundId,debitId,personId,centerId,kind});
 const pityAppend=(action:"DRAW"|"REVERSE",revision:number,family:string)=>db.prepare("INSERT INTO candidate_person_wish_pity_transitions(person_id,center_id,family_id,revision,event_id,action,before4,before5,before_featured,after4,after5,after_featured) SELECT ?,?,?,?, ?,action,before4,before5,before_featured,after4,after5,after_featured FROM pinoria_pls_wish_pity_transitions WHERE debit_id=? AND action=?").bind(personId,centerId,family,revision,action==="DRAW"?personDrawId:personRefundId,debitId,action);
 await expect(writer.commit([personSource("WISH_DRAW"),pityAppend("DRAW",1,"wrong-family")])).rejects.toThrow();
 expect(await personBalance()).toMatchObject({balance:100});
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_wish_pity_transitions WHERE person_id=?").bind(personId).first()).toMatchObject({n:0});
 await writer.commit([personSource("WISH_DRAW"),pityAppend("DRAW",1,"default")]);
 expect(await personBalance()).toMatchObject({balance:80});
 expect(await db.prepare("SELECT revision,after4,after5 FROM candidate_person_wish_pity_transitions WHERE person_id=? AND center_id=? AND family_id='default'").bind(personId,centerId).first()).toMatchObject({revision:1,after4:2,after5:2});
  const mediaKey="qa/wish-3.webm",mediaUrl="https://assets.pinohouse.art/"+mediaKey;
 const reveal=new PlsWishRevealProjection(db,new R2MediaStorage(env.MEDIA),"pino-media");
 const revealScope={eventId:draw.eventId,centerId,learnerId:learner};
 expect(await reveal.forCommittedEvent(revealScope)).toMatchObject({highestRarity:3,mediaUrl:null});
 await env.MEDIA.put(mediaKey,new Uint8Array([1,2,3]),{httpMetadata:{contentType:"video/webm"}});
 expect(await reveal.forCommittedEvent(revealScope)).toMatchObject({mediaUrl:null});
 const mediaId=createCanonicalId<"media_asset">();
 await db.prepare("INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,status,delivery_class,created_at,updated_at) VALUES(?,'r2','pino-media',?,'video/webm',3,'ready','PUBLIC',?,?)").bind(mediaId,mediaKey,at,at).run();
 expect(await reveal.forCommittedEvent(revealScope)).toEqual({eventId:draw.eventId,policyRevisionId:policy.revisionId,highestRarity:3,mediaUrl});
 expect(await reveal.forCommittedEvent({...revealScope,centerId:createCanonicalId<"center">()})).toBeNull();
 expect(await reveal.forCommittedEvent({...revealScope,learnerId:createCanonicalId<"student_profile">()})).toBeNull();
 await env.MEDIA.delete(mediaKey);
 expect(await reveal.forCommittedEvent(revealScope)).toMatchObject({mediaUrl:null});
 const read=new PlsWishEventReadRepository(db),event=await read.detail(centerId,draw.eventId);
 const wishShift=[{startsAt:at,endsAt:"2026-11-17T02:00:00.000Z"}];
 const nativeCount=new NativeWishReceptionCountCandidate(db,"development");
 expect(await nativeCount.countReceptionSupported(centerId,wishShift)).toBe(1);
 expect(await nativeCount.countReceptionSupported(centerId,[...wishShift,...wishShift])).toBe(1);
 expect(await nativeCount.countReceptionSupported(centerId,[])).toBeNull();
 await expect(nativeCount.countReceptionSupported(centerId,[{startsAt:at,endsAt:at}])).rejects.toThrow("WISH_INVALID_SHIFT_SCOPE");
 expect(await read.countReceptionSupported(centerId,wishShift)).toBe(1);
 expect(await read.countReceptionSupported(centerId,[...wishShift,...wishShift])).toBe(1);
 expect(await read.countReceptionSupported(createCanonicalId<"center">(),wishShift)).toBe(0);
 expect(await read.countReceptionSupported(centerId,[{startsAt:"2026-11-17T00:00:00.000Z",endsAt:at}])).toBe(0);
 expect(await read.countReceptionSupported(centerId,[])).toBeNull();
 await expect(read.countReceptionSupported(centerId,[{startsAt:at,endsAt:at}])).rejects.toThrow("WISH_INVALID_SHIFT_SCOPE");
 expect(event?.outcomes.map(o=>o.duplicate)).toEqual([0,1]);
 expect(event?.outcomes.map(o=>o.rarity)).toEqual([3,3]);
 const display=await read.displayDetail(centerId,draw.eventId);
 expect(display).toMatchObject({learnerName:"Wish transaction QA",learnerGender:null,policyName:"QA policy",bannerName:"QA banner",actorName:"QA Wish Reader"});
 expect(display?.outcomes.map(o=>[o.itemName,o.provenance])).toEqual([["QA Item 3","WISH_DRAW"],["QA Item 3",null]]);
 expect(await read.displayList(centerId,{limit:10})).toEqual([expect.objectContaining({eventId:draw.eventId,learnerName:"Wish transaction QA"})]);
 expect(await read.displayDetail(createCanonicalId<"center">(),draw.eventId)).toBeNull();
 expect(await admission.draw(staffContext,staffPrincipal,proof,key)).toMatchObject({replayed:true,eventId:draw.eventId});
 await access.updateRole(context,principal,role,{permissionKeys:["pinoria.wish.view"],expectedUpdatedAt:await roleUpdatedAt()});
 await expect(admission.draw(staffContext,staffPrincipal,proof,key)).rejects.toMatchObject({httpStatus:403});
 await expect(admission.draw(context,staffPrincipal,proof,key)).rejects.toMatchObject({httpStatus:403});
 expect((await ledger.balance(learner)).balance).toBe(80);
 expect((await ledger.balance(learner)).balance).toBe(80);
 const presence=async()=> (await new PinoriaPresenceService(db).snapshot(centerId)).actors.find(a=>a.sources.some(s=>s.sourceId===arrived.visit.id))?.experience?.resources.plsBalance;
 expect(await presence()).toBe(80);
 expect(await quote.quote(staffContext,staffPrincipal,proof,{centerId,learnerId:learner})).toMatchObject({balance:80,banners:[{maxCount:8,pity:{since4:2,since5:2}}]});
 const reverseKey={eventId:parseCanonicalId<"pinoria_wish_debit">(draw.eventId),centerId,requestKeyHash:"d".repeat(64),reason:"local QA reversal"};
 const reversalLoader=new PlsWishReversalSnapshotLoader(db),reverse=new PlsWishAtomicReversalRepository(db,clock);
 const bo=new PlsWishBoEventAdmission(db,access,read,reverse,reversalLoader);
 const boPrincipal:AccessPrincipal={...staffPrincipal,externalProvider:"local_password"};
 const economyRequest={method:"GET",path:"pinoria/pls-wish/economy-mode",resource:{centerId}};
 const economy=()=>dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,economyRequest);
 await expect(economy()).rejects.toMatchObject({httpStatus:403});
 await expect(bo.list(staffContext,staffPrincipal,centerId,{limit:10})).rejects.toMatchObject({httpStatus:403});
 await expect(bo.list(staffContext,boPrincipal,centerId,{limit:10})).rejects.toMatchObject({httpStatus:403});
 const boRole=await access.createRole(context,principal,{roleKey:"pap2092-bo-reader",displayName:"QA BO Wish Reader",permissionKeys:["team.bo.access","pinoria.wish_event.view"]});
 await access.assignRole(context,principal,{userId:staffUserId,roleId:boRole,scopeType:"CENTER",scopeId:centerId});
 expect(await economy()).toEqual({status:200,body:{data:{centerId,mode:"ABSENT",epoch:0}}});
 expect(await executeBoAccessAsPrincipal(env,economyRequest,principal)).toMatchObject({status:200,body:{data:{centerId,mode:"ABSENT",epoch:0}}});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,staffPrincipal,economyRequest)).rejects.toMatchObject({httpStatus:403});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{...economyRequest,resource:{centerId:createCanonicalId<"center">()}})).rejects.toMatchObject({httpStatus:403});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{...economyRequest,body:{mode:"PERSON"}})).rejects.toMatchObject({httpStatus:400});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{...economyRequest,idempotencyKey:"invalid-mode-key"})).rejects.toMatchObject({httpStatus:400});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{...economyRequest,method:"POST"})).rejects.toMatchObject({httpStatus:405});
 expect(await bo.list(staffContext,boPrincipal,centerId,{limit:10})).toMatchObject([{eventId:draw.eventId}]);
 expect(await bo.detail(staffContext,boPrincipal,centerId,draw.eventId)).toMatchObject({eventId:draw.eventId,status:"COMMITTED"});
 await expect(bo.detail(context,boPrincipal,centerId,draw.eventId)).rejects.toMatchObject({httpStatus:403});
 await expect(bo.detail(staffContext,boPrincipal,createCanonicalId<"center">(),draw.eventId)).rejects.toMatchObject({httpStatus:403});
 await expect(bo.detail(staffContext,boPrincipal,centerId,createCanonicalId<"pinoria_wish_debit">())).rejects.toMatchObject({httpStatus:404});
 await expect(bo.invalidate(staffContext,boPrincipal,reverseKey)).rejects.toMatchObject({httpStatus:403});
 expect(await bo.list(context,principal,centerId,{limit:10})).toMatchObject([{eventId:draw.eventId}]);
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{method:"GET",path:"pinoria/person-pls-wish/events",resource:{centerId},body:{}})).rejects.toMatchObject({httpStatus:409});
 expect(await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/pls-wish/events",resource:{centerId},body:{limit:10}},principal)).toMatchObject({status:200,body:{data:[{eventId:draw.eventId}]}});
 const rewardPath="pinoria/pls-wish/events/"+draw.eventId+"/reward-media/1",rewardRequest={method:"GET",path:rewardPath,resource:{centerId}};
 const firstReward=event?.outcomes[0];expect(firstReward).toBeDefined();
 expect(await dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,rewardRequest)).toMatchObject({status:200,body:{data:{itemId:firstReward?.item_id,revision:firstReward?.item_revision,rarity:firstReward?.rarity,sha256:rewardHash,byteSize:rewardBytes.length,bytesBase64:btoa(String.fromCharCode(...rewardBytes))}}});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{...rewardRequest,resource:{centerId:createCanonicalId<"center">()}})).rejects.toMatchObject({httpStatus:403});
 await expect(dispatchBoPlsWishEvent(env,context,access,boPrincipal,rewardRequest)).rejects.toMatchObject({httpStatus:403});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{...rewardRequest,path:rewardPath.replace(/1$/,"3")})).rejects.toMatchObject({httpStatus:404});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{...rewardRequest,body:{itemId:createCanonicalId<"pinoria_item">()}})).rejects.toMatchObject({httpStatus:400});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{...rewardRequest,method:"POST"})).rejects.toMatchObject({httpStatus:405});
 await env.MEDIA.put(rewardKey,new Uint8Array(rewardBytes.length),{httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:rewardHash}});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,rewardRequest)).rejects.toMatchObject({httpStatus:404});

 await env.MEDIA.put(rewardKey,rewardBytes,{httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:rewardHash}});
 const removeAffiliation=()=>db.prepare("DELETE FROM student_center_affiliations WHERE student_profile_id=? AND center_id=?").bind(learner,centerId).run();
 const restoreAffiliation=()=>db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(learner,centerId,"pap2029-local-transaction",at,actorUserId).run();
 await removeAffiliation();
 try{
  expect(await bo.list(staffContext,boPrincipal,centerId,{limit:1})).toEqual([]);
  await expect(bo.detail(context,principal,centerId,draw.eventId)).rejects.toMatchObject({httpStatus:404});
    await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,rewardRequest)).rejects.toMatchObject({httpStatus:404});

  await expect(bo.invalidate(context,principal,reverseKey)).rejects.toMatchObject({httpStatus:404});
 }finally{await restoreAffiliation();}
 class AffiliationRaceLoader extends PlsWishReversalSnapshotLoader{
  override async load(eventId:string,selectedCenter:string){const snapshot=await super.load(eventId,selectedCenter);await removeAffiliation();return snapshot;}
 }
 const racing=new PlsWishBoEventAdmission(db,access,read,reverse,new AffiliationRaceLoader(db));
 try{
  await expect(racing.invalidate(context,principal,reverseKey)).rejects.toMatchObject({httpStatus:409});
  expect((await ledger.balance(learner)).balance).toBe(80);
  expect(await read.detail(centerId,draw.eventId)).toMatchObject({status:"COMMITTED"});
  expect(await db.prepare("SELECT debit_id FROM pinoria_pls_wish_reversals WHERE debit_id=?").bind(draw.eventId).first()).toBeNull();
 }finally{await restoreAffiliation();}
 expect(await dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{method:"GET",path:"pinoria/pls-wish/events",resource:{centerId},body:{limit:1}})).toMatchObject({status:200,body:{data:[{eventId:draw.eventId}]}});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{method:"GET",path:"pinoria/pls-wish/events",resource:{centerId},body:{actorUserId}})).rejects.toMatchObject({httpStatus:400});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{method:"DELETE",path:"pinoria/pls-wish/events/"+draw.eventId,resource:{centerId}})).rejects.toMatchObject({httpStatus:405});
 expect(await dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{method:"GET",path:"pinoria/wish/events",resource:{centerId}})).toBeNull();
 expect(await bo.invalidate(context,principal,reverseKey)).toMatchObject({receipt:{refund:20,replayed:false},readback:{status:"INVALIDATED",reversedBy:actorUserId}});
 await expect(writer.commit([personSource("WISH_REFUND"),pityAppend("REVERSE",3,"default")])).rejects.toThrow();
 expect(await personBalance()).toMatchObject({balance:80});
 await writer.commit([personSource("WISH_REFUND"),pityAppend("REVERSE",2,"default")]);
 expect(await personBalance()).toMatchObject({balance:100});
 expect(await db.prepare("SELECT revision,after4,after5 FROM candidate_person_wish_pity_transitions WHERE person_id=? AND center_id=? AND family_id='default' ORDER BY revision DESC LIMIT 1").bind(personId,centerId).first()).toMatchObject({revision:2,after4:0,after5:0});
 await expect(writer.commit([personSource("WISH_REFUND"),pityAppend("REVERSE",2,"default")])).rejects.toThrow();
 expect(await personBalance()).toMatchObject({balance:100});
 expect(await read.countReceptionSupported(centerId,wishShift)).toBe(0);
 expect(await bo.invalidate(context,principal,reverseKey)).toMatchObject({receipt:{refund:20,replayed:true}});
 await expect(bo.invalidate(context,principal,{...reverseKey,reason:"Different reason"})).rejects.toMatchObject({httpStatus:409});
 await expect(bo.invalidate(context,principal,{...reverseKey,requestKeyHash:"e".repeat(64)})).rejects.toMatchObject({httpStatus:409});
 await removeAffiliation();try{await expect(bo.invalidate(context,principal,reverseKey)).rejects.toMatchObject({httpStatus:404});expect(await bo.list(context,principal,centerId,{limit:10})).toEqual([]);}finally{await restoreAffiliation();}
 await expect(bo.invalidate(staffContext,boPrincipal,reverseKey)).rejects.toMatchObject({httpStatus:403});
  expect(await reverse.reverse(context,reverseKey,()=>{throw new Error("replay must not load");})).toMatchObject({refund:20,replayed:true});
 expect(await reveal.forCommittedEvent(revealScope)).toBeNull();
 expect((await ledger.balance(learner)).balance).toBe(100);expect(await presence()).toBe(100);
 expect(await quote.quote(staffContext,staffPrincipal,proof,{centerId,learnerId:learner})).toMatchObject({balance:100,banners:[{maxCount:10,pity:{since4:0,since5:0}}]});
 expect(await read.detail(centerId,draw.eventId)).toMatchObject({status:"INVALIDATED",outcomes:event?.outcomes});
 expect(await dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,rewardRequest)).toMatchObject({status:200,body:{data:{itemId:firstReward?.item_id,revision:firstReward?.item_revision,sha256:rewardHash}}});
 expect(await ledger.ingest(base,input)).toMatchObject({replayed:true,balanceAfter:100});
 // Independent native header rehearsal on exact canonical config, not a completed draw.
 const nativeScope=await loadNativeWishScopeCandidate(db,{personId,centerId,sourceType:"STUDENT_VISIT",sourceId:arrived.visit.id});
 const nativeId=createCanonicalId<"person_pls_event">();
 const nativeDebit=()=>db.prepare("INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)").bind(nativeId,personId,centerId,actorUserId,"WISH_DRAW",nativeId,-20,null,at);
 const header=(version=nativeScope.selfVersion,cost=10,count=2,policyId=policy.revisionId,family="default")=>db.prepare("INSERT INTO candidate_person_wish_native_settlements VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(nativeId,nativeScope.selfId,version,policyId,banner.revisionId,family,cost,count,100,80,at);
 const batch=(h:D1PreparedStatement)=>writer.commit([nativeDebit(),prepareNativeWishPresenceCandidate(db,nativeScope,nativeId),h]);
 for(const h of [header(nativeScope.selfVersion+1),header(nativeScope.selfVersion,10,1),header(nativeScope.selfVersion,10,2,policy.revisionId,"foreign-family")]){
  await expect(batch(h)).rejects.toThrow();
  expect(await personBalance()).toMatchObject({balance:100});
 }
 // Extend the isolated header batch with canonical grant and duplicate outcomes.
 const nativeItem=pool[0]!.itemId;
 const oldOwner=await db.prepare("SELECT status,revision FROM pinoria_self_item_ownership WHERE self_id=? AND item_id=?").bind(nativeScope.selfId,nativeItem).first<{status:string;revision:number}>();
 if(oldOwner?.status==="ACTIVE")throw new Error("Expected unowned or reversed synthetic item");
 const nativeGrant=createCanonicalId<"pinoria_self_item_event">(),nextRevision=(oldOwner?.revision??0)+1;
 const grantStatements=()=>[
 oldOwner?db.prepare("UPDATE pinoria_self_item_ownership SET status='ACTIVE',revision=?,provenance='WISH_DRAW',last_actor_user_id=?,last_reason='Native Wish QA',revoked_at=NULL,updated_at=? WHERE self_id=? AND item_id=? AND revision=? AND status='REVOKED'").bind(nextRevision,actorUserId,at,nativeScope.selfId,nativeItem,oldOwner.revision):
 db.prepare("INSERT INTO pinoria_self_item_ownership VALUES(?,?,'ACTIVE',1,'WISH_DRAW',?,'Native Wish QA',?,NULL,?)").bind(nativeScope.selfId,nativeItem,actorUserId,at,at),
 db.prepare("INSERT INTO pinoria_self_item_ownership_events VALUES(?,?,?,?,'GRANT','WISH_DRAW',?,'Native Wish QA',?,?)").bind(nativeGrant,nativeScope.selfId,nativeItem,nextRevision,actorUserId,nativeId,at)];
 const outcome=(ordinal:number,duplicate:number,grant:string|null,before:number,after:number,rarity=3)=>db.prepare("INSERT INTO candidate_person_wish_native_outcomes VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(nativeId,ordinal,nativeItem,1,rarity,duplicate,grant,before,before,0,after,after,0);
 const nativeBatch=(...outcomes:D1PreparedStatement[])=>writer.commit([nativeDebit(),prepareNativeWishPresenceCandidate(db,nativeScope,nativeId),header(),...grantStatements(),...outcomes]);
 for(const statements of [[outcome(1,1,null,0,1)],[outcome(2,0,nativeGrant,0,1)],[outcome(1,0,nativeGrant,0,1,4)],[outcome(1,0,nativeGrant,0,1),outcome(2,1,null,0,1)]]){
  await expect(nativeBatch(...statements)).rejects.toThrow();
  expect(await personBalance()).toMatchObject({balance:100});
  expect(await db.prepare("SELECT COUNT(*) n FROM pinoria_self_item_ownership_events WHERE id=?").bind(nativeGrant).first()).toMatchObject({n:0});
 }
 // One Person/Center/family pity head, including historical draw + reverse.
 const nativePity=(revision=3,after=2)=>db.prepare("INSERT INTO candidate_person_wish_pity_transitions VALUES(?,?,?,?,?,'DRAW',0,0,0,?,?,0)").bind(personId,centerId,"default",revision,nativeId,after,after);
 const selfCas=()=>db.prepare("UPDATE pinoria_selfs SET version=version+1,updated_at=? WHERE id=? AND version=? AND status='ACTIVE'").bind(at,nativeScope.selfId,nativeScope.selfVersion);
 const nativeAudit=createAuditEvent(context,"PINORIA_PLS_WISH_DRAW","person_pls_event",nativeId,{personId,centerId,selfId:nativeScope.selfId,policyRevisionId:policy.revisionId,bannerRevisionId:banner.revisionId,count:2,debit:20,sourceType:nativeScope.sourceType,sourceId:nativeScope.sourceId},undefined,at);
 const audit=()=>new AuditRepository(db).prepareAppend(nativeAudit);
 const commit=()=>db.prepare("INSERT INTO candidate_person_wish_native_commits VALUES(?,?,?,?)").bind(nativeId,nativeAudit.id,nativeAudit.requestId,nativeAudit.environment);
 for(const tail of [
 [outcome(1,0,nativeGrant,0,1),selfCas(),nativePity(),audit(),commit()],
 [outcome(1,0,nativeGrant,0,1),outcome(2,1,null,1,2),selfCas(),nativePity(2),audit(),commit()],
 [outcome(1,0,nativeGrant,0,1),outcome(2,1,null,1,2),selfCas(),nativePity(3,1),audit(),commit()],
 [outcome(1,0,nativeGrant,0,1),outcome(2,1,null,1,2),nativePity(),audit(),commit()],
 [outcome(1,0,nativeGrant,0,1),outcome(2,1,null,1,2),selfCas(),audit(),commit()],
 [outcome(1,0,nativeGrant,0,1),outcome(2,1,null,1,2),selfCas(),nativePity(),commit()]
 ]){
  await expect(nativeBatch(...tail)).rejects.toThrow();
  expect(await personBalance()).toMatchObject({balance:100});
  expect(await db.prepare("SELECT version FROM pinoria_selfs WHERE id=?").bind(nativeScope.selfId).first()).toMatchObject({version:nativeScope.selfVersion});
  expect(await db.prepare("SELECT COUNT(*) n FROM pinoria_self_item_ownership_events WHERE id=?").bind(nativeGrant).first()).toMatchObject({n:0});
 }
 await nativeBatch(outcome(1,0,nativeGrant,0,1),outcome(2,1,null,1,2),selfCas(),nativePity(),audit(),commit());
 expect(await db.prepare("SELECT event_id,audit_id FROM candidate_person_wish_native_commits WHERE event_id=?").bind(nativeId).first()).toMatchObject({event_id:nativeId,audit_id:nativeAudit.id});
 expect(await db.prepare("SELECT revision,after4,after5 FROM candidate_person_wish_pity_transitions WHERE person_id=? AND center_id=? AND family_id='default' ORDER BY revision DESC LIMIT 1").bind(personId,centerId).first()).toMatchObject({revision:3,after4:2,after5:2});
 await expect(commit().run()).rejects.toThrow();
 await expect(db.prepare("DELETE FROM candidate_person_wish_native_commits WHERE event_id=?").bind(nativeId).run()).rejects.toThrow();
 expect((await db.prepare("SELECT ordinal,duplicate,grant_event_id FROM candidate_person_wish_native_outcomes WHERE event_id=? ORDER BY ordinal").bind(nativeId).all()).results).toEqual([{ordinal:1,duplicate:0,grant_event_id:nativeGrant},{ordinal:2,duplicate:1,grant_event_id:null}]);
 expect(await db.prepare("SELECT COUNT(*) n FROM pinoria_self_item_ownership_events WHERE request_id=? AND action='GRANT'").bind(nativeId).first()).toMatchObject({n:1});
 await expect(db.prepare("DELETE FROM candidate_person_wish_native_outcomes WHERE event_id=?").bind(nativeId).run()).rejects.toThrow();
 expect(await personBalance()).toMatchObject({balance:80});
 expect(await db.prepare("SELECT balance_before,balance_after,draw_count FROM candidate_person_wish_native_settlements WHERE event_id=?").bind(nativeId).first()).toMatchObject({balance_before:100,balance_after:80,draw_count:2});
 await expect(db.prepare("UPDATE candidate_person_wish_native_settlements SET family_id='other' WHERE event_id=?").bind(nativeId).run()).rejects.toThrow();
 // Actual internal repository over migrated D1, using canonical loader and planner.
 const nativeAttempt="qa-native-runtime-replay";
 const nativeHash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(nativeAttempt))),v=>v.toString(16).padStart(2,"0")).join("");
 const nativeKey={personId,centerId,sourceType:"STUDENT_VISIT" as const,sourceId:arrived.visit.id,policyRevisionId:policy.revisionId,bannerRevisionId:banner.revisionId,expectedCost:10,count:1,requestKeyHash:nativeHash};
 const nativeLoader=new NativeWishSnapshotCandidate(db,authority,clock);
 const nativeQuote=new NativeWishQuoteCandidate(db,new NativeWishEligibilityCandidate(db,access),nativeLoader,clock);
 const quoted=await nativeQuote.quote(staffContext,staffPrincipal,proof,nativeKey);
 expect(quoted).toMatchObject({personId,centerId,balance:80,status:"READY",source:{sourceType:"STUDENT_VISIT",sourceId:arrived.visit.id},banners:[{bannerRevisionId:banner.revisionId,policyRevisionId:policy.revisionId,unitCost:10,maxCount:8,pity:{since4:2,since5:2,guarantee:false}}]});
 await expect(nativeQuote.quote(staffContext,staffPrincipal,null,nativeKey)).rejects.toMatchObject({httpStatus:403});
 await expect(nativeQuote.quote(staffContext,staffPrincipal,proof,{...nativeKey,sourceId:createCanonicalId<"student_visit">()})).rejects.toMatchObject({httpStatus:404});
 await expect(nativeQuote.quote(staffContext,staffPrincipal,proof,{...nativeKey,centerId:createCanonicalId<"center">()})).rejects.toMatchObject({httpStatus:403});
 await expect(nativeQuote.quote({...staffContext,environment:"production"},staffPrincipal,proof,nativeKey)).rejects.toMatchObject({httpStatus:403});
 expect(await personBalance()).toMatchObject({balance:80});

 let entropyCalls=0;
 const nativeRepo=new NativeWishDrawRepositoryCandidate(db,clock,()=>({next:()=>{entropyCalls++;return 0.9}}));
 const nativeAdmission=new NativeWishDrawAdmissionCandidate(db,access,nativeRepo,nativeLoader);
 await expect(nativeAdmission.draw(staffContext,staffPrincipal,proof,nativeKey)).rejects.toMatchObject({httpStatus:403});
 await access.updateRole(context,principal,role,{permissionKeys:["pinoria.wish.view","pinoria.wish.draw"],expectedUpdatedAt:await roleUpdatedAt()});
 await expect(nativeAdmission.draw(staffContext,staffPrincipal,null,nativeKey)).rejects.toMatchObject({httpStatus:403});
 await expect(nativeAdmission.draw(context,staffPrincipal,proof,nativeKey)).rejects.toMatchObject({httpStatus:403});
 await expect(nativeAdmission.draw(staffContext,staffPrincipal,proof,{...nativeKey,centerId:createCanonicalId<"center">()})).rejects.toMatchObject({httpStatus:403});
 await expect(nativeAdmission.draw(staffContext,staffPrincipal,proof,{...nativeKey,sourceId:createCanonicalId<"student_visit">()})).rejects.toMatchObject({httpStatus:404});
 expect(entropyCalls).toBe(0);
 const actualNative=await nativeAdmission.draw(staffContext,staffPrincipal,proof,nativeKey);
 expect(actualNative).toMatchObject({balanceBefore:80,balanceAfter:70,count:1,replayed:false});
 const nativeRuntime=(path:string,method:string,body:unknown,idempotencyKey?:string)=>dispatchNativePersonWishRuntimeCandidate(env,staffContext,access,staffPrincipal,proof,{path:"pinoria/person-pls-wish/"+path,method,body,...(idempotencyKey===undefined?{}:{idempotencyKey})},clock);
 const runtimeScope={personId,centerId,sourceType:nativeKey.sourceType,sourceId:nativeKey.sourceId};
 const runtimeDrawBody={...runtimeScope,policyRevisionId:nativeKey.policyRevisionId,bannerRevisionId:nativeKey.bannerRevisionId,expectedCost:10,count:1};
 expect(await nativeRuntime("eligibility","GET",{personId,centerId})).toMatchObject({status:200,body:{data:{personId,balance:70,sources:[{sourceId:arrived.visit.id}]}}});
 expect(await nativeRuntime("quote","GET",runtimeScope)).toMatchObject({status:200,body:{data:{personId,balance:70,status:"READY"}}});
 expect(await nativeRuntime("draw","POST",runtimeDrawBody,nativeAttempt)).toMatchObject({status:201,body:{data:{...actualNative,replayed:true}}});
 expect(await nativeRuntime("reveal","GET",{...runtimeScope,eventId:actualNative.eventId})).toMatchObject({status:200,body:{data:{personId,eventId:actualNative.eventId,highestRarity:3}}});
 expect(await personBalance()).toMatchObject({balance:70});

 expect(await nativeCount.countReceptionSupported(centerId,wishShift)).toBe(1);
 expect(await nativeCount.countReceptionSupported(centerId,[...wishShift,...wishShift])).toBe(1);
 expect(await nativeCount.countReceptionSupported(createCanonicalId<"center">(),wishShift)).toBe(0);
 expect(await nativeCount.countReceptionSupported(centerId,[{startsAt:"2026-11-17T00:00:00.000Z",endsAt:at}])).toBe(0);
 expect(await new NativeWishReceptionCountCandidate(db,"staging").countReceptionSupported(centerId,wishShift)).toBe(0);
 const nativeReveal=new NativeWishRevealCandidate(db,access,new R2MediaStorage(env.MEDIA));
 const revealNativeKey={...nativeKey,eventId:actualNative.eventId};
 expect(await nativeReveal.reveal(staffContext,staffPrincipal,proof,revealNativeKey)).toMatchObject({eventId:actualNative.eventId,personId,centerId,policyRevisionId:policy.revisionId,mediaUrl:null});
 await expect(nativeReveal.reveal(staffContext,staffPrincipal,null,revealNativeKey)).rejects.toMatchObject({httpStatus:403});
 await expect(nativeReveal.reveal(staffContext,staffPrincipal,proof,{...revealNativeKey,centerId:createCanonicalId<"center">()})).rejects.toMatchObject({httpStatus:403});
 expect(await nativeReveal.reveal(staffContext,staffPrincipal,proof,{...revealNativeKey,personId:createCanonicalId<"person">()})).toBeNull();
 expect(await nativeReveal.reveal(staffContext,staffPrincipal,proof,{...revealNativeKey,sourceId:createCanonicalId<"student_visit">()})).toBeNull();
 expect(await nativeReveal.reveal(staffContext,staffPrincipal,proof,{...revealNativeKey,eventId:nativeId})).toBeNull();
 expect(await nativeReveal.reveal({...staffContext,environment:"staging"},staffPrincipal,proof,revealNativeKey)).toBeNull();

 const calls=entropyCalls;
 expect(await nativeAdmission.draw(staffContext,staffPrincipal,proof,nativeKey)).toMatchObject({...actualNative,replayed:true});
 expect(entropyCalls).toBe(calls);
 await expect(nativeAdmission.draw(staffContext,staffPrincipal,proof,{...nativeKey,count:2})).rejects.toThrow("WISH_REPLAY_CONFLICT");
 await expect(nativeRepo.draw(otherContext,nativeKey,()=>nativeLoader.load(nativeKey))).rejects.toThrow("WISH_REPLAY_CONFLICT");
 expect(await personBalance()).toMatchObject({balance:70});
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_wish_native_requests WHERE request_key_hash=?").bind(nativeKey.requestKeyHash).first()).toMatchObject({n:1});
 // Native strict full reversal proof with a real grant, after a separate prior draw.
 const grantKey={...nativeKey,requestKeyHash:"c".repeat(64)};
 const grantRepo=new NativeWishDrawRepositoryCandidate(db,clock,()=>({next:()=>0}));
 const grantDraw=await grantRepo.draw(context,grantKey,()=>nativeLoader.load(grantKey));
 expect(grantDraw).toMatchObject({balanceBefore:70,balanceAfter:60,count:1,replayed:false});
 expect(await nativeCount.countReceptionSupported(centerId,wishShift)).toBe(2);
 const grantRevealKey={...nativeKey,eventId:grantDraw.eventId};
 expect(await nativeReveal.reveal(staffContext,staffPrincipal,proof,grantRevealKey)).toMatchObject({highestRarity:5,mediaUrl:null});
 expect(await nativeReveal.reveal(staffContext,staffPrincipal,proof,revealNativeKey)).toMatchObject({highestRarity:3,mediaUrl:null});
 await env.MEDIA.put(mediaKey,new Uint8Array([1,2,3]),{httpMetadata:{contentType:"video/webm"}});
 expect(await nativeReveal.reveal(staffContext,staffPrincipal,proof,revealNativeKey)).toMatchObject({highestRarity:3,mediaUrl});
 expect(await nativeReveal.reveal(staffContext,staffPrincipal,proof,grantRevealKey)).toMatchObject({highestRarity:5,mediaUrl:null});
 await env.MEDIA.delete(mediaKey);
 expect(await nativeReveal.reveal(staffContext,staffPrincipal,proof,revealNativeKey)).toMatchObject({highestRarity:3,mediaUrl:null});

 const won=await db.prepare("SELECT o.item_id,g.revision,g.id FROM candidate_person_wish_native_outcomes o JOIN pinoria_self_item_ownership_events g ON g.id=o.grant_event_id WHERE o.event_id=? AND o.duplicate=0").bind(grantDraw.eventId).first<{item_id:string;revision:number;id:string}>();
 if(!won)throw Error("Expected new grant");
 const refundId=createCanonicalId<"person_pls_event">(),revokedId=createCanonicalId<"pinoria_self_item_event">(),reverseAt="2026-11-17T01:00:30.000Z",reason="Native reversal QA";
 const reverseScope=await loadNativeWishScopeCandidate(db,nativeKey);
 const pity=await db.prepare("SELECT revision,before4,before5,before_featured,after4,after5,after_featured FROM candidate_person_wish_pity_transitions WHERE event_id=?").bind(grantDraw.eventId).first<{revision:number;before4:number;before5:number;before_featured:number;after4:number;after5:number;after_featured:number}>();
 if(!pity)throw Error("Missing pity proof");
 const reverseHeader=(drawId=grantDraw.eventId,revision=pity.revision)=>db.prepare("INSERT INTO candidate_person_wish_native_reversals VALUES(?,?,?,?,?,?,?,?)").bind(drawId,refundId,reverseScope.selfVersion,revision,actorUserId,reason,60,reverseAt);
 const reverseRefund=()=>db.prepare("INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)").bind(refundId,personId,centerId,actorUserId,"WISH_REFUND",grantDraw.eventId,10,grantDraw.eventId,reverseAt);
 const revoke=()=>[
 db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=revision+1,revoked_at=?,last_actor_user_id=?,last_reason=?,updated_at=? WHERE self_id=? AND item_id=? AND revision=? AND status='ACTIVE' AND provenance='WISH_DRAW'").bind(reverseAt,actorUserId,reason,reverseAt,reverseScope.selfId,won.item_id,won.revision),
 db.prepare("INSERT INTO pinoria_self_item_ownership_events VALUES(?,?,?,?,'REVOKE','WISH_DRAW',?,?,?,?)").bind(revokedId,reverseScope.selfId,won.item_id,won.revision+1,actorUserId,reason,refundId,reverseAt)];
 const reverseSelf=()=>db.prepare("UPDATE pinoria_selfs SET version=version+1,updated_at=? WHERE id=? AND version=? AND status='ACTIVE'").bind(reverseAt,reverseScope.selfId,reverseScope.selfVersion);
 const reversePity=()=>db.prepare("INSERT INTO candidate_person_wish_pity_transitions VALUES(?,?,?,?,?,'REVERSE',?,?,?,?,?,?)").bind(personId,centerId,"default",pity.revision+1,refundId,pity.after4,pity.after5,pity.after_featured,pity.before4,pity.before5,pity.before_featured);
 const reverseAudit=createAuditEvent(context,"PINORIA_PLS_WISH_REVERSE","person_pls_event",refundId,{drawId:grantDraw.eventId,personId,centerId,selfId:reverseScope.selfId,refund:10,reason},undefined,reverseAt);
 const reverseCommit=()=>db.prepare("INSERT INTO candidate_person_wish_native_reversal_commits VALUES(?,?,?,?,?)").bind(grantDraw.eventId,refundId,reverseAudit.id,reverseAudit.requestId,reverseAudit.environment);
 const auditReverse=()=>new AuditRepository(db).prepareAppend(reverseAudit);
 await expect(reverseHeader(actualNative.eventId,pity.revision-1).run()).rejects.toThrow();
 for(const tail of [[reverseRefund(),reverseSelf(),reversePity(),auditReverse(),reverseCommit()],[...revoke(),reverseRefund(),reverseSelf(),reversePity(),reverseCommit()]]){
  await expect(writer.commit([reverseHeader(),...tail])).rejects.toThrow();
  expect(await personBalance()).toMatchObject({balance:60});
  expect(await db.prepare("SELECT status,revision FROM pinoria_self_item_ownership WHERE self_id=? AND item_id=?").bind(reverseScope.selfId,won.item_id).first()).toMatchObject({status:"ACTIVE",revision:won.revision});
 }
 await writer.commit([reverseHeader(),...revoke(),reverseRefund(),reverseSelf(),reversePity(),auditReverse(),reverseCommit()]);
 expect(await nativeReveal.reveal(staffContext,staffPrincipal,proof,grantRevealKey)).toBeNull();
 expect(await personBalance()).toMatchObject({balance:70});
 expect(await db.prepare("SELECT status,revision FROM pinoria_self_item_ownership WHERE self_id=? AND item_id=?").bind(reverseScope.selfId,won.item_id).first()).toMatchObject({status:"REVOKED",revision:won.revision+1});
 expect(await db.prepare("SELECT status FROM pinoria_self_item_ownership WHERE self_id=? AND item_id=?").bind(reverseScope.selfId,nativeItem).first()).toMatchObject({status:"ACTIVE"});
 expect(await db.prepare("SELECT revision,after4,after5,after_featured FROM candidate_person_wish_pity_transitions WHERE event_id=?").bind(refundId).first()).toMatchObject({revision:pity.revision+1,after4:pity.before4,after5:pity.before5,after_featured:pity.before_featured});
 await expect(reverseHeader().run()).rejects.toThrow();
 await expect(db.prepare("DELETE FROM candidate_person_wish_native_reversal_commits WHERE draw_id=?").bind(grantDraw.eventId).run()).rejects.toThrow();
 // Actual repository reversal and replay, new draw after manual reversal.
 const beneficiaryStaff=createCanonicalId<"staff_member">(),beneficiarySession=createCanonicalId<"timekeeping_session">();
 await db.batch([
  db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(beneficiaryStaff,"QA Wish Staff beneficiary",at,at),
  db.prepare("INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)").bind(beneficiaryStaff,personId,at),
  db.prepare("INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,work_date,status,check_in_at,created_at,updated_at) VALUES(?,?,?,'2026-11-17','OPEN',?,?,?)").bind(beneficiarySession,beneficiaryStaff,centerId,at,at,at)
 ]);
 const nextClock=()=>new Date("2026-11-17T01:00:40.000Z");
 const staffDrawBody={...runtimeDrawBody,sourceType:"TIMEKEEPING_SESSION",sourceId:beneficiarySession},staffAttempt="qa-native-staff-runtime";
 const staffRequest={path:"pinoria/person-pls-wish/draw",method:"POST",body:staffDrawBody,idempotencyKey:staffAttempt};
 expect(await nativeRuntime("eligibility","GET",{personId,centerId})).toMatchObject({status:200,body:{data:{personId,balance:70,sources:[{sourceId:arrived.visit.id},{sourceType:"TIMEKEEPING_SESSION",sourceId:beneficiarySession}]}}});
 expect(await nativeRuntime("quote","GET",{...runtimeScope,sourceType:"TIMEKEEPING_SESSION",sourceId:beneficiarySession})).toMatchObject({status:200,body:{data:{personId,balance:70,status:"READY"}}});
 const staffDraw=await dispatchNativePersonWishRuntimeCandidate(env,staffContext,access,staffPrincipal,proof,staffRequest,nextClock);
 expect(staffDraw).toMatchObject({status:201,body:{data:{balanceBefore:70,balanceAfter:60,replayed:false}}});
 const staffHash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(staffAttempt))),v=>v.toString(16).padStart(2,"0")).join("");
 const nextDraw=await db.prepare("SELECT event_id eventId FROM candidate_person_wish_native_requests WHERE request_key_hash=?").bind(staffHash).first<{eventId:string}>();
 if(!nextDraw)throw Error("Missing Staff native receipt");
 expect(staffDraw).toMatchObject({body:{data:{eventId:nextDraw.eventId}}});
 expect(await nativeCount.countReceptionSupported(centerId,wishShift)).toBe(2);
 expect(await nativeRuntime("reveal","GET",{...runtimeScope,sourceType:"TIMEKEEPING_SESSION",sourceId:beneficiarySession,eventId:nextDraw.eventId})).toMatchObject({status:200,body:{data:{eventId:nextDraw.eventId,personId}}});
 expect(await dispatchNativePersonWishRuntimeCandidate(env,staffContext,access,staffPrincipal,proof,staffRequest,nextClock)).toMatchObject({status:201,body:{data:{eventId:nextDraw.eventId,replayed:true}}});

 const reverseRepo=new NativeWishReversalRepositoryCandidate(db,()=>new Date("2026-11-17T01:00:50.000Z"));
 const nativeReverseKey={eventId:nextDraw.eventId,personId,centerId,reason:"QA repository reverse",requestKeyHash:"e".repeat(64)};
 const nativeBo=new NativeWishBoEventAdmissionCandidate(db,access,reverseRepo);
 const rewardReader=new PlsWishPublishedItemRead(db,env.MEDIA);
 const previewNative=()=>nativeBo.rewardMedia(staffContext,boPrincipal,centerId,nextDraw.eventId,1,rewardReader);
 const nativePreview=await previewNative();
 expect(nativePreview).toMatchObject({sha256:rewardHash,byteSize:rewardBytes.length,bytesBase64:btoa(String.fromCharCode(...rewardBytes))});
 await expect(nativeBo.rewardMedia(staffContext,boPrincipal,createCanonicalId<"center">(),nextDraw.eventId,1,rewardReader)).rejects.toMatchObject({httpStatus:403});
 await expect(nativeBo.rewardMedia(staffContext,boPrincipal,centerId,nextDraw.eventId,2,rewardReader)).rejects.toMatchObject({httpStatus:404});
 await env.MEDIA.put(rewardKey,new Uint8Array(rewardBytes.length),{httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:rewardHash}});
 try{await expect(previewNative()).rejects.toMatchObject({httpStatus:404});}
 finally{await env.MEDIA.put(rewardKey,rewardBytes,{httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:rewardHash}});}
 const studentOutcome=(await nativeBo.detail(staffContext,boPrincipal,centerId,actualNative.eventId)).outcomes[0]!;
 expect(await nativeBo.rewardMedia(staffContext,boPrincipal,centerId,actualNative.eventId,1,rewardReader)).toMatchObject({itemId:studentOutcome.item_id,revision:studentOutcome.item_revision,rarity:studentOutcome.rarity});
 try{
  await expect(nativeBo.rewardMedia(staffContext,boPrincipal,centerId,actualNative.eventId,1,{preview:async(itemId,revision)=>{
   const value=await rewardReader.preview(itemId,revision);
   await removeAffiliation();
   return value;
  }})).rejects.toMatchObject({httpStatus:404});
 }finally{await restoreAffiliation();}
 const nativePage=await nativeBo.list(staffContext,boPrincipal,centerId,{limit:1,personId});
 expect(nativePage).toMatchObject([{eventId:nextDraw.eventId,personId,status:"COMMITTED"}]);
 expect(nativePage[0]).not.toHaveProperty("outcomes");
 const canonicalLabel=await db.prepare("SELECT full_name personName,gender personGender FROM persons WHERE id=?").bind(personId).first();
 expect(canonicalLabel).not.toBeNull();
 expect(nativePage[0]).toMatchObject(canonicalLabel!);
 const eventLabels=await db.prepare("SELECT c.display_name centerName,p.name policyName,b.name bannerName FROM centers c JOIN pinoria_pls_wish_policy_revisions p ON p.id=? JOIN pinoria_pls_wish_banner_revisions b ON b.id=? WHERE c.id=?").bind(policy.revisionId,banner.revisionId,centerId).first<{centerName:string;policyName:string;bannerName:string}>();
 expect(eventLabels).not.toBeNull();
 expect(nativePage[0]).toMatchObject(eventLabels!);
 const nativeDisplay=await nativeBo.detail(staffContext,boPrincipal,centerId,nextDraw.eventId);
 expect(nativeDisplay.outcomes).toHaveLength(1);
 const itemLabel=await db.prepare("SELECT json_extract(snapshot_json,'$.displayName') itemName FROM pinoria_item_revisions WHERE item_id=? AND revision=?").bind(nativeDisplay.outcomes[0]!.item_id,nativeDisplay.outcomes[0]!.item_revision).first<{itemName:string|null}>();
 expect(itemLabel).not.toBeNull();
 expect(nativeDisplay.outcomes[0]).toMatchObject({...itemLabel,provenance:nativeDisplay.outcomes[0]!.duplicate===1?null:"WISH_DRAW"});
 const older=await nativeBo.list(staffContext,boPrincipal,centerId,{limit:100,personId,before:{createdAt:nativePage[0]!.createdAt,eventId:nativePage[0]!.eventId}});
 expect(older.some(e=>e.eventId===actualNative.eventId&&e.sourceType==="STUDENT_VISIT")).toBe(true);
 expect(older.some(e=>e.eventId===nextDraw.eventId)).toBe(false);
 expect(await nativeBo.list(staffContext,boPrincipal,centerId,{limit:100,personId:createCanonicalId<"person">()})).toEqual([]);
 await expect(nativeBo.list(staffContext,boPrincipal,centerId,{limit:101})).rejects.toMatchObject({httpStatus:400});
 await expect(nativeBo.list(staffContext,boPrincipal,createCanonicalId<"center">(),{limit:10})).rejects.toMatchObject({httpStatus:403});
 expect(await nativeBo.detail(staffContext,boPrincipal,centerId,nextDraw.eventId)).toMatchObject({personId,sourceType:"TIMEKEEPING_SESSION",sourceId:beneficiarySession,status:"COMMITTED",spent:10});
 await expect(nativeBo.invalidate(staffContext,boPrincipal,nativeReverseKey)).rejects.toMatchObject({httpStatus:403});
 await expect(nativeBo.detail(staffContext,staffPrincipal,centerId,nextDraw.eventId)).rejects.toMatchObject({httpStatus:403});
 await expect(nativeBo.detail(staffContext,boPrincipal,createCanonicalId<"center">(),nextDraw.eventId)).rejects.toMatchObject({httpStatus:403});
 await expect(nativeBo.detail(context,principal,centerId,createCanonicalId<"person_pls_event">())).rejects.toMatchObject({httpStatus:404});
 const admitted=await nativeBo.invalidate(context,principal,nativeReverseKey);
 expect(admitted.readback).toMatchObject({personId,status:"INVALIDATED",reversalReason:nativeReverseKey.reason,refundEventId:admitted.receipt.refundEventId});
 const reversed=admitted.receipt;
 expect(await previewNative()).toEqual(nativePreview);
 expect(await nativeBo.list(staffContext,boPrincipal,centerId,{limit:1,personId})).toMatchObject([{eventId:nextDraw.eventId,status:"INVALIDATED",refundEventId:reversed.refundEventId}]);
 expect(reversed).toMatchObject({eventId:nextDraw.eventId,refund:10,balanceBefore:60,balanceAfter:70,replayed:false});
 await db.prepare("UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,close_mutation_id=?,updated_at=? WHERE id=?").bind("2026-11-17T01:01:00.000Z",createCanonicalId<"request">(),"2026-11-17T01:01:00.000Z",beneficiarySession).run();
 await expect(dispatchNativePersonWishRuntimeCandidate(env,staffContext,access,staffPrincipal,proof,{...staffRequest,idempotencyKey:"qa-staff-closed-new"},nextClock)).rejects.toThrow("WISH_NATIVE_SCOPE_UNAVAILABLE");
 expect(await nativeRuntime("reveal","GET",{...runtimeScope,sourceType:"TIMEKEEPING_SESSION",sourceId:beneficiarySession,eventId:nextDraw.eventId}).catch((err:unknown)=>err)).toMatchObject({httpStatus:404});
 expect(await nativeCount.countReceptionSupported(centerId,wishShift)).toBe(1);
 expect(await reverseRepo.reverse(context,nativeReverseKey)).toMatchObject({...reversed,replayed:true});
 expect(await nativeBo.invalidate(context,principal,nativeReverseKey)).toMatchObject({receipt:{...reversed,replayed:true},readback:{status:"INVALIDATED"}});
 await expect(nativeBo.invalidate(context,principal,{...nativeReverseKey,reason:"Different reason"})).rejects.toMatchObject({httpStatus:409});
 await expect(reverseRepo.reverse(otherContext,nativeReverseKey)).rejects.toThrow("WISH_REPLAY_CONFLICT");
 await expect(reverseRepo.reverse(context,{...nativeReverseKey,reason:"Different reason"})).rejects.toThrow("WISH_REPLAY_CONFLICT");
 await expect(reverseRepo.reverse(context,{...nativeReverseKey,centerId:personId})).rejects.toThrow("WISH_REPLAY_CONFLICT");
 await expect(reverseRepo.reverse(context,{...nativeReverseKey,requestKeyHash:"f".repeat(64)})).rejects.toThrow("WISH_REVERSE_SCOPE");
 expect(await personBalance()).toMatchObject({balance:70});
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events WHERE reversal_of=?").bind(nextDraw.eventId).first()).toMatchObject({n:1});
 expect(await db.prepare("SELECT status FROM pinoria_self_item_ownership WHERE self_id=? AND item_id=?").bind(reverseScope.selfId,nativeItem).first()).toMatchObject({status:"ACTIVE"});
 await expect(db.prepare("DELETE FROM candidate_person_wish_native_reverse_requests WHERE draw_id=?").bind(nextDraw.eventId).run()).rejects.toThrow();
 // Independent historical source census: proof-only transactions without replay
 // receipts are deliberately unresolved, even though their ledger net is exact.
 const reconcile=async()=>(await db.prepare(nativeReconciliationSql).bind(context.environment).all<{event_id:string;kind:string;draw_id:string;expected_delta:number;actual_delta:number;resolved:number}>()).results;
 const rows=await reconcile();
 for(const draw of [actualNative,grantDraw,nextDraw])expect(rows.find(r=>r.event_id===draw.eventId)).toMatchObject({kind:"WISH_DRAW",expected_delta:-10,actual_delta:-10,resolved:1});
 expect(rows.find(r=>r.event_id===reversed.refundEventId)).toMatchObject({kind:"WISH_REFUND",draw_id:nextDraw.eventId,expected_delta:10,actual_delta:10,resolved:1});
 expect(rows.find(r=>r.event_id===nativeId)).toMatchObject({kind:"WISH_DRAW",expected_delta:-20,actual_delta:-20,resolved:0});
 expect(rows.find(r=>r.event_id===refundId)).toMatchObject({kind:"WISH_REFUND",expected_delta:10,actual_delta:10,resolved:0});
 expect(rows).toHaveLength(6);
 // Real legacy source census is intentionally not enriched by candidate ledger data.
 // Missing historical Toppi provenance and proof-only native receipts must block cutover.
 await db.prepare("CREATE VIEW candidate_legacy_pls_source_projection AS "+legacyProjectionSql.trim().replace(/;$/,"")).run();

 const unifiedSql=composePersonPlsUnifiedReconciliationCandidate(legacyReconciliationSql,staffReconciliationSql,nativeReconciliationSql,nativeToppiReconciliationSql);
 const unified=await db.prepare(unifiedSql).bind(context.environment).first();
 // Both tests in this file share the local DB: prior synthetic earn and uncommitted debit remain visible.
 const legacyCounts=(await db.prepare("SELECT source_kind,committed,COUNT(*) n FROM candidate_legacy_pls_source_projection GROUP BY source_kind,committed ORDER BY source_kind,committed").all()).results;
 expect(legacyCounts).toEqual([{source_kind:"TOPPI_PRACTICE",committed:1,n:2},{source_kind:"WISH_DRAW",committed:0,n:1},{source_kind:"WISH_DRAW",committed:1,n:1},{source_kind:"WISH_REFUND",committed:1,n:1}]);
 expect(unified).toMatchObject({legacy_sources:5,legacy_extra:0,training_expected:0,training_actual:0,native_sources:6,native_actual:6,native_unresolved:2,missing_events:2,extra_events:0,reconciliation_clean:0});
 expect(Number(unified?.legacy_unresolved)).toBeGreaterThan(0);
 expect((await db.prepare(nativeReconciliationSql).bind("production").all<{resolved:number}>()).results.every(r=>r.resolved===0)).toBe(true);
 const editAt="2026-11-17T01:01:00.000Z",retireAt="2026-11-17T01:02:00.000Z";
 // Repository fixture only: HO admission denial for this non-Founder was already asserted above.
 const editRepo=new PlsWishBannerConfigurationRepository(db,authority,()=>new Date(editAt));
 const retireRepo=new PlsWishBannerConfigurationRepository(db,authority,()=>new Date(retireAt));
 await editRepo.saveDraft(otherContext,{bannerId,expectedDraftVersion:1,expectedPointerVersion:1,centerId,familyId:"default",name:"QA pending Center banner",startsAt:"2026-11-01T00:00:00.000Z",endsAt:"2026-12-01T00:00:00.000Z",pool});
 expect(await configRead.banners()).toMatchObject([{pointerVersion:1,active:true,published:{id:banner.revisionId,center_id:null},pendingDraft:{version:2,center_id:centerId},staleDraft:false,createdAt:at,updatedAt:editAt,createdByUserId:actorUserId,updatedByUserId:otherId,updatedByUser:null}]);
 await retireRepo.retire(context,{bannerId,revisionId:banner.revisionId,expectedPointerVersion:1,reason:"local QA retirement"});
 expect(await configRead.banners()).toMatchObject([{pointerVersion:2,active:false,published:{id:banner.revisionId},pendingDraft:{version:2},staleDraft:true,createdAt:at,updatedAt:retireAt,createdByUserId:actorUserId,updatedByUserId:actorUserId}]);
 await policyRepo.retire(context,{centerId,revisionId:policy.revisionId,expectedPointerVersion:1,reason:"local QA retirement"});
 expect(await configRead.policies()).toMatchObject([{pointerVersion:2,active:false,published:{id:policy.revisionId},pendingDraft:null,staleDraft:false}]);
 const retiredScope=await loadNativeWishScopeCandidate(db,{personId,centerId,sourceType:"STUDENT_VISIT",sourceId:arrived.visit.id});
 const rejectedId=createCanonicalId<"person_pls_event">();
 await expect(writer.commit([
 db.prepare("INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)").bind(rejectedId,personId,centerId,actorUserId,"WISH_DRAW",rejectedId,-10,null,retireAt),
 prepareNativeWishPresenceCandidate(db,retiredScope,rejectedId),
 db.prepare("INSERT INTO candidate_person_wish_native_settlements VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(rejectedId,retiredScope.selfId,retiredScope.selfVersion,policy.revisionId,banner.revisionId,"default",10,1,70,60,retireAt)
 ])).rejects.toThrow();
 expect(await personBalance()).toMatchObject({balance:70});
 expect(await nativeAdmission.draw(staffContext,staffPrincipal,proof,nativeKey)).toMatchObject({...actualNative,replayed:true});
 await expect(nativeAdmission.draw(staffContext,staffPrincipal,proof,{...nativeKey,requestKeyHash:"b".repeat(64)})).rejects.toThrow("WISH_STALE_CONFIG");
 await access.updateRole(context,principal,role,{permissionKeys:["pinoria.wish.view"],expectedUpdatedAt:await roleUpdatedAt()});
 await expect(nativeAdmission.draw(staffContext,staffPrincipal,proof,nativeKey)).rejects.toMatchObject({httpStatus:403});
 expect(await personBalance()).toMatchObject({balance:70});
 expect(await quote.quote(staffContext,staffPrincipal,proof,{centerId,learnerId:learner})).toMatchObject({balance:100,status:"NO_ACTIVE_CONFIGURATION",banners:[]});
 expect(await read.detail(centerId,draw.eventId)).toMatchObject({status:"INVALIDATED",outcomes:event?.outcomes});
 expect(await dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,rewardRequest)).toMatchObject({status:200,body:{data:{itemId:firstReward?.item_id,revision:firstReward?.item_revision,sha256:rewardHash}}});
 await env.MEDIA.delete(rewardKey);
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,rewardRequest)).rejects.toMatchObject({httpStatus:404});
 const visitService=new StudentVisitService(db,()=>new Date("2026-11-17T01:03:00.000Z"));
 const open=await visitService.getOpen(learner,centerId);
 if(!open)throw Error("Missing QA visit");
 await visitService.checkOutStudent(context,{studentProfileId:learner,centerId,checkedOutAt:"2026-11-17T01:03:00.000Z",checkedOutByUserId:actorUserId,reason:"QA closed source",expectedVersion:open.version,expectedVisitId:open.id});
 await access.updateRole(context,principal,role,{permissionKeys:["pinoria.wish.view","pinoria.wish.draw"],expectedUpdatedAt:await roleUpdatedAt()});
 expect(await nativeRuntime("draw","POST",runtimeDrawBody,nativeAttempt)).toMatchObject({status:201,body:{data:{...actualNative,replayed:true}}});
 await expect(nativeRuntime("draw","POST",runtimeDrawBody,"qa-closed-source-new")).rejects.toThrow("WISH_NATIVE_SCOPE_UNAVAILABLE");
 await expect(nativeRuntime("eligibility","GET",{personId,centerId})).rejects.toMatchObject({httpStatus:404});
 expect(await personBalance()).toMatchObject({balance:70});
 // Synthetic terminal corruption fixture: legacy and native IDs must never collide.
 await removeAffiliation();
 try{
  await expect(nativeRuntime("draw","POST",runtimeDrawBody,nativeAttempt)).rejects.toMatchObject({httpStatus:404});
  expect(await nativeCount.countReceptionSupported(centerId,wishShift)).toBe(0);
 }finally{await restoreAffiliation();}
 expect(await nativeCount.countReceptionSupported(centerId,wishShift)).toBe(1);
 await db.prepare("INSERT INTO pinoria_wish_pls_debits(id,student_profile_id,actor_user_id,unit_cost,draw_count,request_key_hash,request_fingerprint,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(actualNative.eventId,learner,actorUserId,10,1,"7".repeat(64),"8".repeat(64),at).run();
 await expect(nativeCount.countReceptionSupported(centerId,wishShift)).rejects.toThrow("WISH_COUNT_UNAVAILABLE");
 expect(await db.prepare(unifiedSql).bind(context.environment).first()).toMatchObject({reconciliation_clean:0});
 const fenceSql=fenceCandidateSql.trim().split(/;\s*\n(?=CREATE |INSERT INTO )/).map(s=>s.trim()).filter(Boolean);
 await db.batch(fenceSql.map(s=>db.prepare(s)));
 expect(await db.prepare("SELECT mode,epoch FROM candidate_person_pls_cutover_control").first()).toMatchObject({mode:"LEGACY",epoch:1});
 expect(await economy()).toEqual({status:200,body:{data:{centerId,mode:"LEGACY",epoch:1}}});
 await db.prepare("UPDATE candidate_person_pls_cutover_control SET mode='DRAIN',epoch=2 WHERE id=1 AND mode='LEGACY' AND epoch=1").run();
 expect(await economy()).toEqual({status:200,body:{data:{centerId,mode:"DRAIN",epoch:2}}});
 const mounted=(path:string,method:string,body:unknown)=>dispatchTosPlsWishRuntime(env,staffContext,access,staffPrincipal,proof,{path,method,body});
 for(const path of ["pinoria/pls-wish/quote","pinoria/pls-wish/draw","pinoria/pls-wish/reception-count","pinoria/person-pls-wish/eligibility"])await expect(mounted(path,"GET",{})).rejects.toMatchObject({httpStatus:409});
 for(const path of ["pinoria/pls-wish/events","pinoria/person-pls-wish/events"])await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{method:"GET",path,resource:{centerId},body:{}})).rejects.toMatchObject({httpStatus:409});
 await expect(ledger.balance(learner,"staging")).rejects.toThrow("PLS_CUTOVER_DRAIN");
 await expect(new PinoriaPresenceService(db).snapshot(centerId,"staging")).rejects.toThrow("PLS_CUTOVER_DRAIN");
 const countReceipts=async()=>db.prepare("SELECT COUNT(*) n FROM command_receipts WHERE command_scope='pinoria.pls.toppi_practice.v1'").first();
 const beforeFence=await countReceipts();
 const fencedEarn={studentProfileId:learner,sourceReceiptId:"qa-fenced-new",sourceLearnerRef:"qa-fenced",rewardCode:"PLS" as const,amount:10,earnedAt:at};
 await expect(new PinoriaPlsLedgerService(db,clock).ingest(base,fencedEarn)).rejects.toThrow("PLS_LEGACY_WRITE_FENCED");
 expect(await countReceipts()).toEqual(beforeFence);
 const newEvent=createCanonicalId<"person_pls_event">();
 await expect(db.prepare("INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)").bind(newEvent,personId,centerId,actorUserId,"STAFF_TRAINING",newEvent,10,null,at).run()).rejects.toThrow("PLS_PERSON_WRITE_FENCED");
 expect(await personBalance()).toMatchObject({balance:70});
 expect(await db.prepare(unifiedSql).bind(context.environment).first()).toMatchObject({reconciliation_clean:0});
 // Isolated mode-routing proof only: intentionally contaminated fixture lacks the empty-activation guard.
 await db.prepare("UPDATE candidate_person_pls_cutover_control SET mode='PERSON',epoch=3 WHERE id=1 AND mode='DRAIN' AND epoch=2").run();
 expect(await economy()).toEqual({status:200,body:{data:{centerId,mode:"PERSON",epoch:3}}});
 for(const path of ["pinoria/pls-wish/quote","pinoria/pls-wish/draw","pinoria/pls-wish/reveal"])await expect(mounted(path,"GET",{})).rejects.toMatchObject({httpStatus:409});
 await expect(mounted("pinoria/person-pls-wish/eligibility","GET",{centerId,personId})).rejects.toMatchObject({httpStatus:404});
 await expect(mounted("pinoria/person-pls-wish/eligibility","GET",{})).rejects.toMatchObject({httpStatus:400});
 await expect(mounted("pinoria/pls-wish/reception-count","GET",{})).rejects.toMatchObject({httpStatus:400});
 await expect(ledger.balance(learner)).rejects.toThrow("PLS_PERSON_READ_ENVIRONMENT_DENIED");
 await expect(new PinoriaPresenceService(db).snapshot(centerId)).rejects.toThrow("PLS_PERSON_READ_ENVIRONMENT_DENIED");
 expect(await ledger.balance(learner,"staging")).toMatchObject({balance:70});
 const closedVisitSnapshot=await new PinoriaPresenceService(db).snapshot(centerId,"staging");
 expect(closedVisitSnapshot.actors.some(a=>a.sources.some(s=>s.sourceId===arrived.visit.id))).toBe(false);
 const nativeEventPath="pinoria/person-pls-wish/events",staffEventPath=nativeEventPath+"/"+nextDraw.eventId;
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{method:"GET",path:"pinoria/pls-wish/events",resource:{centerId},body:{}})).rejects.toMatchObject({httpStatus:409});
 expect(await dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{method:"GET",path:nativeEventPath,resource:{centerId},body:{personId,limit:1}})).toMatchObject({status:200,body:{data:[{eventId:nextDraw.eventId,status:"INVALIDATED"}]}});
 expect(await executeBoAccessAsPrincipal(env,{method:"GET",path:staffEventPath,resource:{centerId},body:{}},principal)).toMatchObject({status:200,body:{data:{eventId:nextDraw.eventId,personId,status:"INVALIDATED"}}});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{method:"GET",path:nativeEventPath,resource:{centerId},body:{learnerId:learner}})).rejects.toMatchObject({httpStatus:400});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{method:"POST",path:staffEventPath+"/invalidate",resource:{centerId},body:{reason:"New attempt"},idempotencyKey:"qa-native-bo-route"})).rejects.toMatchObject({httpStatus:403});
 await expect(dispatchBoPlsWishEvent(env,staffContext,access,boPrincipal,{method:"GET",path:staffEventPath+"/reward-media/1",resource:{centerId}})).rejects.toMatchObject({httpStatus:404});
 expect(await personBalance()).toMatchObject({balance:70});




},120000);
