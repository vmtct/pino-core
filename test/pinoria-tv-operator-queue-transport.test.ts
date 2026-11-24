import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {PinoriaTvPresentationService} from "../src/modules/pinoria/application/pinoria-tv-presentation-service";
import {PinoriaTvReplayOutbox} from "../src/modules/pinoria/application/pinoria-tv-replay-outbox";
import {executeTosLearningAsPrincipal} from "../src/transport/tos/tos-transport";

const db=env.DB,at="2026-10-19T05:00:00.000Z";
let access:AccessService,founder:AccessPrincipal,center:CanonicalId<"center">,other:CanonicalId<"center">;
beforeAll(async()=>{
  const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"tv-queue-founder@pino.invalid");
  await ensurePermissionRegistry(db,createRequestContext("development"));
  access=new AccessService(db);
  founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"tv-queue-founder",email:bootstrap.normalizedEmail};
  center=await seedCenter("queue-main");
  other=await seedCenter("queue-other");
});

describe("PAP-665 Center-scoped authenticated presentation queue inspection",()=>{
  it("PAP-659 health enforces center ACL and omits unverified device facts",async()=>{
    const viewer=await staff("health-viewer",["pinoria.presentation.view"],center);
    const health=await executeTosLearningAsPrincipal(env,{method:"GET",path:"pinoria/presentations/operator-health",body:{centerId:center}},viewer.principal);
    expect(health.status).toBe(200);
    expect((health.body as {data:unknown}).data).toMatchObject({centerId:center,runtimeConnectivity:null,buildIdentity:null,appliedConfigVersion:null,assetHealth:null,rendererAcknowledged:false});
    expect(Array.isArray((health.body as {data:{deviceSessions:unknown[]}}).data.deviceSessions)).toBe(true);
    const queueState=await new PinoriaTvPresentationService(db).inspect(center);
    expect((health.body as {data:{queueRevision:number;queuedCount:number;hasMore:boolean}}).data).toMatchObject({queueRevision:queueState.revision,queuedCount:queueState.queued.length,hasMore:queueState.hasMore});
    const queueAfterHealth=await new PinoriaTvPresentationService(db).inspect(center);
    expect(queueAfterHealth).toEqual(queueState);
    const outsider=await staff("health-outsider",["pinoria.presentation.view"],other);
    const denied=await executeTosLearningAsPrincipal(env,{method:"GET",path:"pinoria/presentations/operator-health",body:{centerId:center}},outsider.principal);
    expect(denied.status).toBe(403);
    const noView=await staff("health-no-view",["tv.launch"],center);
    const forbidden=await executeTosLearningAsPrincipal(env,{method:"GET",path:"pinoria/presentations/operator-health",body:{centerId:center}},noView.principal);
    expect(forbidden.status).toBe(403);
    const audit=await db.prepare("SELECT action,actor_id,subject_id FROM audit_events WHERE action=? AND subject_id=? ORDER BY occurred_at DESC LIMIT 1").bind("PINORIA_PRESENTATION_OPERATOR_HEALTH_INSPECTED",center).first<{action:string;actor_id:string;subject_id:string}>();
    expect(audit).toMatchObject({action:"PINORIA_PRESENTATION_OPERATOR_HEALTH_INSPECTED",actor_id:viewer.userId,subject_id:center});
  });
  it("reads empty queue for authorized Center-scoped operator without claiming",async()=>{
    const operator=await staff("queue-inspector",["pinoria.presentation.view"],center);
    const response=await call(operator,center);
    expect(response.status).toBe(200);
    expect((response.body as {data:unknown}).data).toEqual({current:null,queued:[],hasMore:false,revision:0});
    const audits=await db.prepare("SELECT action,actor_id,subject_id,payload_json FROM audit_events WHERE action=? AND subject_id=? ORDER BY occurred_at DESC LIMIT 1").bind("PINORIA_PRESENTATION_QUEUE_INSPECTED",center).all<{action:string;actor_id:string;subject_id:string;payload_json:string}>();
    expect(audits.results[0]).toMatchObject({action:"PINORIA_PRESENTATION_QUEUE_INSPECTED",actor_id:operator.userId,subject_id:center});
    expect(JSON.parse(audits.results[0]!.payload_json) as Record<string,unknown>).toMatchObject({queuedCount:0,hasMore:false,currentPresentationPresent:false});
  });
  it("reads active and pending D1 presentations without claiming or completing",async()=>{
    const operator=await staff("queue-live-read",["pinoria.presentation.view"],center);
    const student=createCanonicalId<"student_profile">(),visit=createCanonicalId<"student_visit">();
    const active=createCanonicalId<"pinoria_tv_presentation_event">(),pending=createCanonicalId<"pinoria_tv_presentation_event">();
    await db.batch([
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Queue Learner',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(student,at,at),
      db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").bind(visit,student,center,at,at,at),
    ]);
    await db.batch([
      db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at) VALUES(?,?,?,?,'EGG_HATCH',?,?,?)")
        .bind(active,center,student,visit,JSON.stringify({kind:"EGG_HATCH",projection:{visible:"immutable"}}),at,at),
      db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at) VALUES(?,?,?,?,'COMPANION_RITUAL',?,?)")
        .bind(pending,center,student,visit,JSON.stringify({kind:"COMPANION_RITUAL",projection:{private:"do-not-expose"}}),at),
    ]);
    const response=await call(operator,center);
    expect(response.status).toBe(200);
    expect((response.body as {data:unknown}).data).toMatchObject({
      current:{id:active,kind:"EGG_HATCH",projection:{visible:"immutable"}},
      queued:[{id:pending,kind:"COMPANION_RITUAL"}],hasMore:false,
    });
    const after=(await db.prepare("SELECT id,claimed_at,completed_at FROM pinoria_tv_presentation_events WHERE id IN (?,?) ORDER BY sequence")
      .bind(active,pending).all<{id:string;claimed_at:string|null;completed_at:string|null}>()).results;
    expect(after).toEqual([
      {id:active,claimed_at:at,completed_at:null},
      {id:pending,claimed_at:null,completed_at:null},
    ]);
    expect(await countAudits(operator.userId)).toBe(1);
    const replay=await executeTosLearningAsPrincipal(env,
      {method:"GET",path:"pinoria/presentations/snapshot",body:{centerId:center,presentationId:active}},operator.principal);
    expect(replay.status).toBe(200);
    expect((replay.body as {data:unknown}).data).toMatchObject({id:active,kind:"EGG_HATCH",projection:{visible:"immutable"}});
    const wrong=await executeTosLearningAsPrincipal(env,
      {method:"GET",path:"pinoria/presentations/snapshot",body:{centerId:center,presentationId:pending}},operator.principal);
    expect(wrong.status).toBe(409);
    const unauthorized=await staff("queue-replay-denied",["tv.launch"],center);
    const denied=await executeTosLearningAsPrincipal(env,
      {method:"GET",path:"pinoria/presentations/snapshot",body:{centerId:center,presentationId:active}},unauthorized.principal);
    expect(denied.status).toBe(403);
    const receipts=await db.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE action=? AND subject_id=?")
      .bind("PINORIA_PRESENTATION_SNAPSHOT_INSPECTED",center).first<{total:number}>();
    expect(receipts?.total).toBe(1);
    const outsider=await staff("queue-snapshot-other-center",["pinoria.presentation.view"],other);
    const crossCenter=await executeTosLearningAsPrincipal(env,
      {method:"GET",path:"pinoria/presentations/snapshot",body:{centerId:center,presentationId:active}},outsider.principal);
    expect(crossCenter.status).toBe(403);
    const closer=new PinoriaTvPresentationService(db,()=>new Date("2026-10-19T05:02:00.000Z"));
    await expect(closer.closeActiveWithClaimToken(center,active,"stale-claim")).rejects.toMatchObject({httpStatus:409});
    const closed=await closer.closeActiveWithClaimToken(center,active,at);
    expect(closed).toEqual({presentationId:active,completedAt:"2026-10-19T05:02:00.000Z"});
    expect(await closer.closeActiveWithClaimToken(center,active,at)).toEqual(closed);
    const stale=await executeTosLearningAsPrincipal(env,
      {method:"GET",path:"pinoria/presentations/snapshot",body:{centerId:center,presentationId:active}},operator.principal);
    expect(stale.status).toBe(409);
    const afterReceipts=await db.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE action=? AND subject_id=?")
      .bind("PINORIA_PRESENTATION_SNAPSHOT_INSPECTED",center).first<{total:number}>();
    expect(afterReceipts?.total).toBe(1);
  });
  it("refuses WISH close if its mirrored outbox is absent, without completing TV event",async()=>{
    const student=createCanonicalId<"student_profile">(),visit=createCanonicalId<"student_visit">();
    const wish=createCanonicalId<"pinoria_tv_presentation_event">();
    await db.batch([
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Orphan Wish',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(student,at,at),
      db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").bind(visit,student,other,at,at,at),
      db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at) VALUES(?,?,?,?,'WISH_REVEAL',?,?,?)")
        .bind(wish,other,student,visit,JSON.stringify({kind:"WISH_REVEAL",projection:{status:"original"}}),at,at),
    ]);
    const closer=new PinoriaTvPresentationService(db,()=>new Date("2026-10-19T06:00:00.000Z"));
    await expect(closer.closeActiveWithClaimToken(other,wish,at)).rejects.toMatchObject({httpStatus:409});
    const unchanged=await db.prepare("SELECT claimed_at,completed_at FROM pinoria_tv_presentation_events WHERE id=?").bind(wish)
      .first<{claimed_at:string|null;completed_at:string|null}>();
    expect(unchanged).toEqual({claimed_at:at,completed_at:null});
  });
  it("separates presentation control permission from view and scopes it to Center",async()=>{
    const reader=await staff("queue-read-without-control",["pinoria.presentation.view"],center);
    await expect(access.authorize(reader.principal,"pinoria.presentation.control",{centerId:center}))
      .rejects.toMatchObject({httpStatus:403});
    const controller=await staff("queue-control-only",["pinoria.presentation.control"],center);
    await expect(access.authorize(controller.principal,"pinoria.presentation.control",{centerId:center}))
      .resolves.toBeUndefined();
    await expect(access.authorize(controller.principal,"pinoria.presentation.control",{centerId:other}))
      .rejects.toMatchObject({httpStatus:403});
    expect((await call(controller,center)).status).toBe(403);
  });  it("concurrent close requests converge on one persisted completion without double effects",async()=>{
    const raceCenter=await seedCenter("queue-race");
    const student=createCanonicalId<"student_profile">(),visit=createCanonicalId<"student_visit">();
    const presentation=createCanonicalId<"pinoria_tv_presentation_event">();
    await db.batch([
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Race Learner',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(student,at,at),
      db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").bind(visit,student,raceCenter,at,at,at),
      db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at) VALUES(?,?,?,?,'EGG_HATCH',?,?,?)")
        .bind(presentation,raceCenter,student,visit,JSON.stringify({kind:"EGG_HATCH",projection:{immutable:true}}),at,at),
    ]);
    const a=new PinoriaTvPresentationService(db,()=>new Date("2026-10-19T06:20:00.000Z"));
    const b=new PinoriaTvPresentationService(db,()=>new Date("2026-10-19T06:21:00.000Z"));
    const results=await Promise.allSettled([
      a.closeActiveWithClaimToken(raceCenter,presentation,at),
      b.closeActiveWithClaimToken(raceCenter,presentation,at),
    ]);
    const successes=results.filter(result=>result.status==="fulfilled");
    expect(successes.length).toBeGreaterThanOrEqual(1);
    for(const result of results){
      if(result.status==="rejected")expect(result.reason).toMatchObject({httpStatus:409});
    }
    const persisted=await db.prepare("SELECT claimed_at,completed_at FROM pinoria_tv_presentation_events WHERE id=?")
      .bind(presentation).first<{claimed_at:string|null;completed_at:string|null}>();
    expect(persisted?.claimed_at).toBe(at);
    expect(["2026-10-19T06:20:00.000Z","2026-10-19T06:21:00.000Z"]).toContain(persisted?.completed_at);
    for(const result of successes){
      if(result.status==="fulfilled")expect(result.value.completedAt).toBe(persisted?.completed_at);
    }
  });
  it("reads durable close receipts without executing a command and detects key reuse",async()=>{
    const presentation=createCanonicalId<"pinoria_tv_presentation_event">();
    const receipt=createCanonicalId<"command_receipt">();
    const key="a".repeat(64),fingerprint="b".repeat(64);
    const result={presentationId:presentation,completedAt:"2026-10-19T06:31:00.000Z"};
    const service=new PinoriaTvPresentationService(db);
    expect(await service.readCloseReceipt(presentation,key,fingerprint)).toBeNull();
    await db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,'pinoria.presentation.close',?,?,?,?,?)")
      .bind(receipt,key,fingerprint,presentation,JSON.stringify(result),result.completedAt).run();
    expect(await service.readCloseReceipt(presentation,key,fingerprint)).toEqual(result);
    await expect(service.readCloseReceipt(presentation,key,"c".repeat(64))).rejects.toMatchObject({httpStatus:409});
    await expect(service.readCloseReceipt(createCanonicalId<"pinoria_tv_presentation_event">(),key,fingerprint)).rejects.toMatchObject({httpStatus:409});
    await expect(service.readCloseReceipt(presentation,"not-a-hash",fingerprint)).rejects.toMatchObject({httpStatus:409});
    const count=await db.prepare("SELECT COUNT(*) AS total FROM command_receipts WHERE command_scope='pinoria.presentation.close'")
      .first<{total:number}>();
    expect(count?.total).toBe(1);
  });
  it("atomically closes non-Wish with command receipt and audit, then replays safely",async()=>{
    const target=await seedCenter("queue-atomic-close");
    const student=createCanonicalId<"student_profile">(),visit=createCanonicalId<"student_visit">();
    const presentation=createCanonicalId<"pinoria_tv_presentation_event">();
    await db.batch([
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Atomic Learner',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(student,at,at),
      db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").bind(visit,student,target,at,at,at),
      db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at) VALUES(?,?,?,? ,'EGG_HATCH',?,?,?)")
        .bind(presentation,target,student,visit,JSON.stringify({kind:"EGG_HATCH",projection:{ready:true}}),at,at),
    ]);
    const service=new PinoriaTvPresentationService(db,()=>new Date("2026-10-19T06:38:00.000Z"));
    const key="d".repeat(64),fingerprint="e".repeat(64);
    const context=createRequestContext("development");
    const first=await service.closeWithReceipt(context,target,presentation,at,key,fingerprint);
    expect(first).toEqual({presentationId:presentation,completedAt:"2026-10-19T06:38:00.000Z"});
    expect(await service.closeWithReceipt(context,target,presentation,at,key,fingerprint)).toEqual(first);
    await expect(service.closeWithReceipt(context,center,presentation,at,key,fingerprint)).rejects.toMatchObject({httpStatus:409});
    await expect(service.closeWithReceipt(context,target,presentation,at,key,"f".repeat(64))).rejects.toMatchObject({httpStatus:409});
    const record=await db.prepare("SELECT completed_at FROM pinoria_tv_presentation_events WHERE id=?").bind(presentation).first<{completed_at:string}>();
    expect(record?.completed_at).toBe(first.completedAt);
    const receipts=await db.prepare("SELECT COUNT(*) AS total FROM command_receipts WHERE command_scope='pinoria.presentation.close' AND subject_id=?").bind(presentation).first<{total:number}>();
    expect(receipts?.total).toBe(1);
    const audits=await db.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE action='PINORIA_PRESENTATION_OPERATOR_CLOSED' AND subject_id=?").bind(target).first<{total:number}>();
    expect(audits?.total).toBe(1);
  });
  it("rolls back close and audit if receipt insert conflicts with existing subject",async()=>{
    const target=await seedCenter("queue-receipt-collision");
    const student=createCanonicalId<"student_profile">(),visit=createCanonicalId<"student_visit">();
    const presentation=createCanonicalId<"pinoria_tv_presentation_event">();
    const receipt=createCanonicalId<"command_receipt">();
    await db.batch([
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Collision Learner',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(student,at,at),
      db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").bind(visit,student,target,at,at,at),
      db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at) VALUES(?,?,?,? ,'EGG_HATCH',?,?,?)").bind(presentation,target,student,visit,JSON.stringify({kind:"EGG_HATCH",projection:{stillActive:true}}),at,at),
      db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,'pinoria.presentation.close',?,?,?,?,?)").bind(receipt,"1".repeat(64),"2".repeat(64),presentation,JSON.stringify({presentationId:presentation,completedAt:at}),at),
    ]);
    const service=new PinoriaTvPresentationService(db,()=>new Date("2026-10-19T06:44:00.000Z"));
    await expect(service.closeWithReceipt(createRequestContext("development"),target,presentation,at,"3".repeat(64),"4".repeat(64))).rejects.toBeDefined();
    const state=await db.prepare("SELECT claimed_at,completed_at FROM pinoria_tv_presentation_events WHERE id=?").bind(presentation).first<{claimed_at:string|null;completed_at:string|null}>();
    expect(state).toEqual({claimed_at:at,completed_at:null});
    const receipts=await db.prepare("SELECT COUNT(*) AS total FROM command_receipts WHERE command_scope='pinoria.presentation.close' AND subject_id=?").bind(presentation).first<{total:number}>();
    expect(receipts?.total).toBe(1);
    const audits=await db.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE action='PINORIA_PRESENTATION_OPERATOR_CLOSED' AND subject_id=?").bind(target).first<{total:number}>();
    expect(audits?.total).toBe(0);
  });
  it("concurrent distinct-key close attempts persist only one receipt and audit",async()=>{
    const target=await seedCenter("queue-atomic-race");
    const student=createCanonicalId<"student_profile">(),visit=createCanonicalId<"student_visit">();
    const presentation=createCanonicalId<"pinoria_tv_presentation_event">();
    await db.batch([
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Atomic Race',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(student,at,at),
      db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").bind(visit,student,target,at,at,at),
      db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at) VALUES(?,?,?,? ,'EGG_HATCH',?,?,?)").bind(presentation,target,student,visit,JSON.stringify({kind:"EGG_HATCH",projection:{immutable:true}}),at,at),
    ]);
    const context=createRequestContext("development"),fingerprint="9".repeat(64);
    const a=new PinoriaTvPresentationService(db,()=>new Date("2026-10-19T06:50:00.000Z"));
    const b=new PinoriaTvPresentationService(db,()=>new Date("2026-10-19T06:51:00.000Z"));
    const attempts=await Promise.allSettled([
      a.closeWithReceipt(context,target,presentation,at,"7".repeat(64),fingerprint),
      b.closeWithReceipt(context,target,presentation,at,"8".repeat(64),fingerprint),
    ]);
    expect(attempts.filter(x=>x.status==="fulfilled")).toHaveLength(1);
    for(const attempt of attempts){if(attempt.status==="rejected")expect(attempt.reason).toMatchObject({httpStatus:409});}
    const state=await db.prepare("SELECT completed_at FROM pinoria_tv_presentation_events WHERE id=?").bind(presentation).first<{completed_at:string}>();
    expect(["2026-10-19T06:50:00.000Z","2026-10-19T06:51:00.000Z"]).toContain(state?.completed_at);
    const receipts=await db.prepare("SELECT COUNT(*) AS total FROM command_receipts WHERE command_scope='pinoria.presentation.close' AND subject_id=?").bind(presentation).first<{total:number}>();
    expect(receipts?.total).toBe(1);
    const audit=await db.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE action='PINORIA_PRESENTATION_OPERATOR_CLOSED' AND subject_id=?").bind(target).first<{total:number}>();
    expect(audit?.total).toBe(1);
  });
  it("concurrent same-key close requests replay one receipt and one audit",async()=>{
    const target=await seedCenter("queue-same-key-race");
    const student=createCanonicalId<"student_profile">(),visit=createCanonicalId<"student_visit">();
    const presentation=createCanonicalId<"pinoria_tv_presentation_event">();
    await db.batch([
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Replay Race',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(student,at,at),
      db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").bind(visit,student,target,at,at,at),
      db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at) VALUES(?,?,?,? ,'EGG_HATCH',?,?,?)").bind(presentation,target,student,visit,JSON.stringify({kind:"EGG_HATCH",projection:{immutable:true}}),at,at),
    ]);
    const context=createRequestContext("development"),key="5".repeat(64),fingerprint="6".repeat(64);
    const a=new PinoriaTvPresentationService(db,()=>new Date("2026-10-19T06:53:00.000Z"));
    const b=new PinoriaTvPresentationService(db,()=>new Date("2026-10-19T06:54:00.000Z"));
    const attempts=await Promise.allSettled([
      a.closeWithReceipt(context,target,presentation,at,key,fingerprint),
      b.closeWithReceipt(context,target,presentation,at,key,fingerprint),
    ]);
    const state=await db.prepare("SELECT completed_at FROM pinoria_tv_presentation_events WHERE id=?").bind(presentation).first<{completed_at:string}>();
    expect(["2026-10-19T06:53:00.000Z","2026-10-19T06:54:00.000Z"]).toContain(state?.completed_at);
    for(const attempt of attempts){
      if(attempt.status==="fulfilled")expect(attempt.value.completedAt).toBe(state?.completed_at);
      else expect(attempt.reason).toBeDefined();
    }
    const replay=await a.closeWithReceipt(context,target,presentation,at,key,fingerprint);
    expect(replay.completedAt).toBe(state?.completed_at);
    const receipts=await db.prepare("SELECT COUNT(*) AS total FROM command_receipts WHERE command_scope='pinoria.presentation.close' AND subject_id=?").bind(presentation).first<{total:number}>();
    expect(receipts?.total).toBe(1);
    const audit=await db.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE action='PINORIA_PRESENTATION_OPERATOR_CLOSED' AND subject_id=?").bind(target).first<{total:number}>();
    expect(audit?.total).toBe(1);
  });
  it("enforces Center-scoped control ACL and idempotent non-Wish close over TOS POST",async()=>{
    const target=await seedCenter("queue-post-close");
    const student=createCanonicalId<"student_profile">(),visit=createCanonicalId<"student_visit">();
    const presentation=createCanonicalId<"pinoria_tv_presentation_event">();
    await db.batch([
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'TOS Close Learner',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(student,at,at),
      db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").bind(visit,student,target,at,at,at),
      db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at) VALUES(?,?,?,? ,'EGG_HATCH',?,?,?)").bind(presentation,target,student,visit,JSON.stringify({kind:"EGG_HATCH",projection:{immutable:true}}),at,at),
    ]);
    const reader=await staff("post-reader",["pinoria.presentation.view"],target);
    const operator=await staff("post-controller",["pinoria.presentation.control"],target);
    const outsider=await staff("post-outsider",["pinoria.presentation.control"],center);
    const request={method:"POST",path:"pinoria/presentations/close",idempotencyKey:"post-presentation-close-1",body:{centerId:target,presentationId:presentation,expectedClaimedAt:at}};
    expect((await executeTosLearningAsPrincipal(env,request,reader.principal)).status).toBe(403);
    expect((await executeTosLearningAsPrincipal(env,request,outsider.principal)).status).toBe(403);
    const staleBefore=await executeTosLearningAsPrincipal(env,{...request,idempotencyKey:"post-presentation-close-stale",body:{...request.body,expectedClaimedAt:"2026-10-19T00:00:00.000Z"}},operator.principal);
    expect(staleBefore.status).toBe(409);
    const first=await executeTosLearningAsPrincipal(env,request,operator.principal);
    expect(first.status).toBe(200);
    const repeated=await executeTosLearningAsPrincipal(env,request,operator.principal);
    expect(repeated.status).toBe(200);
    expect((repeated.body as {data:unknown}).data).toEqual((first.body as {data:unknown}).data);
    const changedPayload=await executeTosLearningAsPrincipal(env,{...request,body:{...request.body,expectedClaimedAt:"2026-10-19T00:00:00.000Z"}},operator.principal);
    expect(changedPayload.status).toBe(409);
    const alternateKey=await executeTosLearningAsPrincipal(env,{...request,idempotencyKey:"post-presentation-close-alternate"},operator.principal);
    expect(alternateKey.status).toBe(409);
    const receipt=await db.prepare("SELECT COUNT(*) AS total FROM command_receipts WHERE command_scope='pinoria.presentation.close' AND subject_id=?").bind(presentation).first<{total:number}>();
    expect(receipt?.total).toBe(1);
    const audits=await db.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE action='PINORIA_PRESENTATION_OPERATOR_CLOSED' AND subject_id=?").bind(target).first<{total:number}>();
    expect(audits?.total).toBe(1);
    const auditProof=await db.prepare("SELECT actor_id,payload_json FROM audit_events WHERE action='PINORIA_PRESENTATION_OPERATOR_CLOSED' AND subject_id=?").bind(target)
      .first<{actor_id:string;payload_json:string}>();
    expect(auditProof?.actor_id).toBe(operator.userId);
    expect(JSON.parse(auditProof!.payload_json)).toMatchObject({presentationId:presentation,kind:"EGG_HATCH"});
    const after=await db.prepare("SELECT completed_at,payload_json FROM pinoria_tv_presentation_events WHERE id=?").bind(presentation)
      .first<{completed_at:string|null;payload_json:string}>();
    expect(after?.completed_at).toBe((first.body as {data:{completedAt:string}}).data.completedAt);
    expect(JSON.parse(after!.payload_json)).toEqual({kind:"EGG_HATCH",projection:{immutable:true}});
    const queue=await new PinoriaTvPresentationService(db).inspect(target);
    expect(queue.current).toBeNull();
  });
  it("rejects WISH operator close and missing idempotency evidence without side effects",async()=>{
    const target=await seedCenter("queue-post-wish-guard");
    const student=createCanonicalId<"student_profile">(),visit=createCanonicalId<"student_visit">();
    const presentation=createCanonicalId<"pinoria_tv_presentation_event">();
    await db.batch([
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Wish Guard Learner',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(student,at,at),
      db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").bind(visit,student,target,at,at,at),
      db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at) VALUES(?,?,?,? ,'WISH_REVEAL',?,?,?)").bind(presentation,target,student,visit,JSON.stringify({kind:"WISH_REVEAL",projection:{immutable:true}}),at,at),
    ]);
    const controller=await staff("post-wish-controller",["pinoria.presentation.control"],target);
    const request={method:"POST",path:"pinoria/presentations/close",body:{centerId:target,presentationId:presentation,expectedClaimedAt:at}};
    expect((await executeTosLearningAsPrincipal(env,request,controller.principal)).status).toBe(400);
    const blocked=await executeTosLearningAsPrincipal(env,{...request,idempotencyKey:"wish-close-guard-1"},controller.principal);
    expect(blocked.status).toBe(409);
    const state=await db.prepare("SELECT claimed_at,completed_at FROM pinoria_tv_presentation_events WHERE id=?").bind(presentation).first<{claimed_at:string|null;completed_at:string|null}>();
    expect(state).toEqual({claimed_at:at,completed_at:null});
    const receipts=await db.prepare("SELECT COUNT(*) AS total FROM command_receipts WHERE command_scope='pinoria.presentation.close' AND subject_id=?").bind(presentation).first<{total:number}>();
    expect(receipts?.total).toBe(0);
    const audit=await db.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE action='PINORIA_PRESENTATION_OPERATOR_CLOSED' AND subject_id=?").bind(target).first<{total:number}>();
    expect(audit?.total).toBe(0);
  });
  it("returns to Ambient and reads replay snapshot without claiming queued events",async()=>{
    const target=await seedCenter("queue-ambient-replay");
    const student=createCanonicalId<"student_profile">(),visit=createCanonicalId<"student_visit">();
    const current=createCanonicalId<"pinoria_tv_presentation_event">(),queued=createCanonicalId<"pinoria_tv_presentation_event">();
    await db.batch([
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Ambient Learner',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(student,at,at),
      db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").bind(visit,student,target,at,at,at),
      db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at) VALUES(?,?,?,? ,'EGG_HATCH',?,?,?)").bind(current,target,student,visit,JSON.stringify({kind:"EGG_HATCH",projection:{source:"original"}}),at,at),
      db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at) VALUES(?,?,?,? ,'EGG_HATCH',?,?)").bind(queued,target,student,visit,JSON.stringify({kind:"EGG_HATCH",projection:{source:"queued"}}),at),
    ]);
    const controller=await staff("ambient-controller",["pinoria.presentation.control"],target);
    const reader=await staff("ambient-reader",["pinoria.presentation.view"],target);
    const replay={method:"POST",path:"pinoria/presentations/replay-snapshot",body:{centerId:target,presentationId:current}};
    expect((await executeTosLearningAsPrincipal(env,replay,reader.principal)).status).toBe(403);
    const snapshot=await executeTosLearningAsPrincipal(env,replay,controller.principal);
    expect(snapshot.status).toBe(200);
    expect((snapshot.body as {data:{id:string;projection:unknown}}).data).toMatchObject({id:current,projection:{source:"original"}});
    expect((await executeTosLearningAsPrincipal(env,{...replay,body:{centerId:target,presentationId:queued}},controller.principal)).status).toBe(409);
    const before=await new PinoriaTvPresentationService(db).inspect(target);
    expect(before.current?.id).toBe(current);expect(before.queued).toEqual([{id:queued,kind:"EGG_HATCH"}]);
    const ambient={method:"POST",path:"pinoria/presentations/return-to-ambient",idempotencyKey:"ambient-return-1",body:{centerId:target,presentationId:current,expectedClaimedAt:at}};
    expect((await executeTosLearningAsPrincipal(env,ambient,reader.principal)).status).toBe(403);
    const completed=await executeTosLearningAsPrincipal(env,ambient,controller.principal);
    expect(completed.status).toBe(200);
    expect((await executeTosLearningAsPrincipal(env,ambient,controller.principal)).body).toEqual(completed.body);
    const after=await new PinoriaTvPresentationService(db).inspect(target);
    expect(after.current).toBeNull();expect(after.queued).toEqual([{id:queued,kind:"EGG_HATCH"}]);
    expect((await executeTosLearningAsPrincipal(env,replay,controller.principal)).status).toBe(409);
    const replayAudit=await db.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE action='PINORIA_PRESENTATION_OPERATOR_REPLAY_SNAPSHOT_INSPECTED' AND subject_id=?").bind(target).first<{total:number}>();
    expect(replayAudit?.total).toBe(1);
    const receipts=await db.prepare("SELECT COUNT(*) AS total FROM command_receipts WHERE command_scope='pinoria.presentation.close' AND subject_id=?").bind(current).first<{total:number}>();
    expect(receipts?.total).toBe(1);
  });
  it("derives a monotonic Center-scoped revision from durable enqueue, claim and completion",async()=>{
    const target=await seedCenter("queue-revision");
    const student=createCanonicalId<"student_profile">(),visit=createCanonicalId<"student_visit">();
    const event=createCanonicalId<"pinoria_tv_presentation_event">();
    const service=new PinoriaTvPresentationService(db,()=>new Date("2026-10-19T07:35:00.000Z"));
    expect((await service.inspect(target)).revision).toBe(0);
    await db.batch([
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Revision Learner',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(student,at,at),
      db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").bind(visit,student,target,at,at,at),
      db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at) VALUES(?,?,?,? ,'EGG_HATCH',?,?)").bind(event,target,student,visit,JSON.stringify({kind:"EGG_HATCH",projection:{stable:true}}),at),
    ]);
    expect((await service.inspect(target)).revision).toBe(1);
    const claimed=await service.claim(target,"EGG_HATCH");
    expect(claimed?.id).toBe(event);
    expect((await service.inspect(target)).revision).toBe(2);
    expect((await service.inspect(other)).revision).toBeGreaterThanOrEqual(0);
    await service.complete(target,event,"EGG_HATCH");
    const completed=await service.inspect(target);
    expect(completed.revision).toBe(3);
    expect(completed.current).toBeNull();
    expect(completed.queued).toEqual([]);
    expect((await service.inspect(target)).revision).toBe(3);
  });
  it("restricts replay-target availability to Center-control authority without token leakage",async()=>{
    const target=await seedCenter("queue-replay-target");
    const definition=createCanonicalId<"display_definition">();
    const now=new Date().toISOString();
    await db.prepare("INSERT INTO display_definitions(id,display_key,display_name,runtime_type,scope_type,scope_id,orientation,target_aspect_ratio,definition_version,status,config_json,sort_order,created_at,updated_at) VALUES(?,?,?,'PINORIA_HOUSE','CENTER',?,'LANDSCAPE','16:9',1,'ACTIVE','{}',10,?,?)")
      .bind(definition,`replay-target-${definition.slice(-8)}`,"Target TV",target,now,now).run();
    const student=createCanonicalId<"student_profile">(),visit=createCanonicalId<"student_visit">();
    const presentation=createCanonicalId<"pinoria_tv_presentation_event">();
    await db.batch([
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Replay Learner',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(student,now,now),
      db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").bind(visit,student,target,now,now,now),
    ]);
    await db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at) VALUES(?,?,?,?,'EGG_HATCH',?,?,?)")
      .bind(presentation,target,student,visit,JSON.stringify({kind:"EGG_HATCH",projection:{sensitive:"never-return"}}),now,now).run();
    const reader=await staff("replay-target-reader",["pinoria.presentation.view"],target);
    const controller=await staff("replay-target-controller",["pinoria.presentation.control"],target);
    const outsider=await staff("replay-target-outsider",["pinoria.presentation.control"],other);
    const query={method:"GET",path:"pinoria/presentations/replay-target",body:{centerId:target,displayId:definition,presentationId:presentation}};
    expect((await executeTosLearningAsPrincipal(env,query,reader.principal)).status).toBe(403);
    expect((await executeTosLearningAsPrincipal(env,query,outsider.principal)).status).toBe(403);
    const result=await executeTosLearningAsPrincipal(env,query,controller.principal);
    expect(result.status).toBe(200);
    expect((result.body as {data:unknown}).data).toEqual({available:false,target:null});
    expect(JSON.stringify(result.body)).not.toMatch(/token|projection|queued/i);
    const audit=await db.prepare("SELECT action,actor_id,payload_json FROM audit_events WHERE action='PINORIA_PRESENTATION_REPLAY_TARGET_INSPECTED' AND subject_id=? ORDER BY occurred_at DESC LIMIT 1")
      .bind(target).first<{action:string;actor_id:string;payload_json:string}>();
    expect(audit?.actor_id).toBe(controller.userId);
    expect(JSON.parse(audit!.payload_json) as Record<string,unknown>).toMatchObject({displayId:definition,presentationId:presentation,targetAvailable:false});
    // A live anonymous display session must never be shown as an addressable TV.
    const anonymous=createCanonicalId<"display_runtime_session">();
    const expiresAt=new Date(Date.now()+3600_000).toISOString();
    await db.prepare("INSERT INTO display_runtime_sessions(id,display_id,device_id,launched_by_user_id,token_hash,effective_scope_type,effective_scope_id,status,started_at,expires_at,last_seen_at,created_at) VALUES(?,?,NULL,?,?,'CENTER',?,'ACTIVE',?,?,?,?)")
      .bind(anonymous,definition,controller.userId,"f".repeat(64),target,now,expiresAt,now,now).run();
    const anonymousRead=await executeTosLearningAsPrincipal(env,query,controller.principal);
    expect((anonymousRead.body as {data:unknown}).data).toEqual({available:false,target:null});
    await db.prepare("UPDATE display_runtime_sessions SET status='ENDED',ended_at=? WHERE id=?").bind(now,anonymous).run();
    // Registered physical device is addressable but the private session ID isn't.
    const device=createCanonicalId<"display_device">(),physicalSession=createCanonicalId<"display_runtime_session">();
    await db.prepare("INSERT INTO display_devices(id,device_key,display_name,center_id,status,default_display_id,metadata_json,created_at,updated_at) VALUES(?,?,?,?,'ACTIVE',?,'{}',?,?)")
      .bind(device,`replay-target-device-${device.slice(-8)}`,"Physical TV",target,definition,now,now).run();
    await db.prepare("INSERT INTO display_runtime_sessions(id,display_id,device_id,launched_by_user_id,token_hash,effective_scope_type,effective_scope_id,status,started_at,expires_at,last_seen_at,created_at) VALUES(?,?,?,?,?,'CENTER',?,'ACTIVE',?,?,?,?)")
      .bind(physicalSession,definition,device,controller.userId,"e".repeat(64),target,now,expiresAt,now,now).run();
    const physicalRead=await executeTosLearningAsPrincipal(env,query,controller.principal);
    expect((physicalRead.body as {data:unknown}).data).toEqual({available:true,target:{displayId:definition,deviceId:device,sessionId:physicalSession}});
    const dispatchRequest={method:"POST",path:"pinoria/presentations/replay-dispatch",idempotencyKey:`replay-${presentation}`,body:{
      centerId:target,displayId:definition,presentationId:presentation,expectedDeviceId:device,expectedSessionId:physicalSession,
    }};
    const missingDevice={...dispatchRequest,idempotencyKey:"replay-missing-device",body:{...dispatchRequest.body,expectedDeviceId:undefined}};
    const missingSession={...dispatchRequest,idempotencyKey:"replay-missing-session",body:{...dispatchRequest.body,expectedSessionId:undefined}};
    expect((await executeTosLearningAsPrincipal(env,missingDevice,controller.principal)).status).toBe(400);
    expect((await executeTosLearningAsPrincipal(env,missingSession,controller.principal)).status).toBe(400);
    const wrongDevice={...dispatchRequest,idempotencyKey:"replay-wrong-device",body:{...dispatchRequest.body,expectedDeviceId:createCanonicalId<"display_device">()}};
    const wrongSession={...dispatchRequest,idempotencyKey:"replay-wrong-session",body:{...dispatchRequest.body,expectedSessionId:createCanonicalId<"display_runtime_session">()}};
    expect((await executeTosLearningAsPrincipal(env,wrongDevice,controller.principal)).status).toBe(409);
    expect((await executeTosLearningAsPrincipal(env,wrongSession,controller.principal)).status).toBe(409);
    const dispatched=await executeTosLearningAsPrincipal(env,dispatchRequest,controller.principal);
    expect(dispatched.status).toBe(201);
    const repeated=await executeTosLearningAsPrincipal(env,dispatchRequest,controller.principal);
    expect(repeated.status).toBe(200);
    expect(repeated.body).toEqual(dispatched.body);
    // Server-authorized ACK receipt is visible without pretending the TV rendered a frame.
    const commandId=(dispatched.body as {data:{commandId:string}}).data.commandId;
    const healthRequest={method:"GET",path:"pinoria/presentations/operator-health",body:{centerId:target}};
    const beforeAck=await executeTosLearningAsPrincipal(env,healthRequest,reader.principal);
    expect(beforeAck.status).toBe(200);
    const pendingSession=(beforeAck.body as {data:{deviceSessions:Array<{
      sessionId:string;latestReplayCommandId:string|null;latestReplayResolution:string|null;
    }>;rendererAcknowledged:boolean}}).data;
    expect(pendingSession.deviceSessions.find(s=>s.sessionId===physicalSession)).toMatchObject({
      latestReplayCommandId:commandId,latestReplayResolution:"PENDING",
    });
    expect(pendingSession.rendererAcknowledged).toBe(false);
    const revision=await db.prepare("SELECT command_revision revision FROM pinoria_tv_replay_commands WHERE id=?")
      .bind(commandId).first<{revision:number}>();
    expect(await new PinoriaTvReplayOutbox(db).acknowledgeForRuntime(target,definition,physicalSession,commandId,revision!.revision)).toBe(true);
    const afterAck=await executeTosLearningAsPrincipal(env,healthRequest,reader.principal);
    const ackSession=(afterAck.body as {data:{deviceSessions:Array<{
      sessionId:string;latestReplayCommandId:string|null;latestReplayResolution:string|null;latestReplayResolvedAt:string|null;
    }>;rendererAcknowledged:boolean}}).data;
    const confirmedReceipt=ackSession.deviceSessions.find(s=>s.sessionId===physicalSession);
    expect(confirmedReceipt).toMatchObject({
      latestReplayCommandId:commandId,latestReplayResolution:"ACKED",
    });
    expect(typeof confirmedReceipt?.latestReplayResolvedAt).toBe("string");
    expect(ackSession.rendererAcknowledged).toBe(false);
    // A device reassigned to another Center cannot be reused as this Center's physical replay target.
    await db.prepare("UPDATE display_devices SET center_id=? WHERE id=?").bind(other,device).run();
    expect((await executeTosLearningAsPrincipal(env,query,controller.principal)).body).toEqual({
      data:{available:false,target:null},
    });
    expect((await executeTosLearningAsPrincipal(env,{
      ...dispatchRequest,idempotencyKey:"replay-foreign-device",
    },controller.principal)).status).toBe(409);
    await db.prepare("UPDATE display_devices SET center_id=? WHERE id=?").bind(target,device).run();
    const deniedDispatch=await executeTosLearningAsPrincipal(env,{...dispatchRequest,idempotencyKey:`replay-denied-${presentation}`},reader.principal);
    expect(deniedDispatch.status).toBe(403);
    expect(JSON.stringify(physicalRead.body)).not.toMatch(/token|projection|queued/i);
    const wrongPresentation={...query,body:{...query.body,presentationId:createCanonicalId<"pinoria_tv_presentation_event">()}};
    expect((await executeTosLearningAsPrincipal(env,wrongPresentation,controller.principal)).status).toBe(409);
    await db.prepare("UPDATE pinoria_tv_presentation_events SET completed_at=? WHERE id=?").bind(new Date().toISOString(),presentation).run();
    expect((await executeTosLearningAsPrincipal(env,query,controller.principal)).status).toBe(409);
  });
  it("denies an operator with only TV launch permissions",async()=>{
    const operator=await staff("queue-launch-only",["tv.launch"],center);
    expect((await call(operator,center)).status).toBe(403);
    expect(await countAudits(operator.userId)).toBe(0);
  });
  it("denies a valid inspector crossing into another Center",async()=>{
    const operator=await staff("queue-other-center",["pinoria.presentation.view"],center);
    expect((await call(operator,other)).status).toBe(403);
    expect(await countAudits(operator.userId)).toBe(0);
  });
});

async function seedCenter(prefix:string){
  const id=createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(id,`${prefix}-${id.slice(-6)}`,prefix,at,at).run();
  return id;
}
async function staff(prefix:string,permissionKeys:string[],scopeId:CanonicalId<"center">){
  const staffId=createCanonicalId<"staff_member">(),userId=createCanonicalId<"access_user">();
  const email=`${prefix}-${userId.slice(-8)}@pino.invalid`;
  await db.batch([
    db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)").bind(staffId,prefix,email,at,at),
    db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(userId,staffId,at,at),
  ]);
  const roleId=await access.createRole(createRequestContext("development"),founder,{roleKey:`${prefix}-${userId.slice(-8)}`,displayName:prefix,permissionKeys});
  await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType:"CENTER",scopeId});
  return{userId,principal:{userId,staffMemberId:staffId,externalProvider:"local_password",externalSubject:`local-password:${userId}`,email} satisfies AccessPrincipal};
}
async function call(operator:Awaited<ReturnType<typeof staff>>,centerId:CanonicalId<"center">){
  return executeTosLearningAsPrincipal(env,{method:"GET",path:"pinoria/presentations/queue",body:{centerId}},operator.principal);
}
async function countAudits(userId:CanonicalId<"access_user">){
  const result=await db.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE action=? AND actor_id=?").bind("PINORIA_PRESENTATION_QUEUE_INSPECTED",userId).first<{total:number}>();
  return result?.total??0;
}
