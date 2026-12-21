import "./helpers/enable-legacy-person-actor-fixture-views";
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { getPermissionDefinition } from "../src/modules/access-control/domain/permission-registry";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { DisplayPlatformService } from "../src/modules/display/application/display-platform-service";
import { createCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB;
const context=()=>createRequestContext("development");
const service=new DisplayPlatformService(db);
let access:AccessService,founder:AccessPrincipal,canThoId=createCanonicalId<"center">();
const otherCenterId=createCanonicalId<"center">();

beforeAll(async()=>{
  const now=new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'can-tho','Cần Thơ','Asia/Ho_Chi_Minh','active',?,?)`).bind(canThoId,now,now),
    db.prepare(`INSERT OR IGNORE INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'other-tv-center','Other TV Center','Asia/Ho_Chi_Minh','active',?,?)`).bind(otherCenterId,now,now),
  ]);
  const actual=await db.prepare(`SELECT id FROM centers WHERE center_key='can-tho'`).first<{id:string}>();
  canThoId=parseCanonicalId<"center">(actual!.id);
  const bootstrap=await ensureFounderBootstrap(db,context(),"tv-founder@pino.invalid");
  access=new AccessService(db);
  founder=await access.validatePrincipal({userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${bootstrap.founderUserId}`,email:bootstrap.normalizedEmail});
});

describe("TV Platform foundation",()=>{
  it("registers bounded TV permissions",()=>{
    expect(getPermissionDefinition("tv.view")).toMatchObject({surfaceApplicability:"BOTH",allowedScopes:["GLOBAL","CENTER"],accessKind:"read"});
    expect(getPermissionDefinition("tv.launch")).toMatchObject({surfaceApplicability:"TOS",allowedScopes:["GLOBAL","CENTER"],accessKind:"mutation"});
    expect(getPermissionDefinition("tv.manage")).toMatchObject({surfaceApplicability:"BO",allowedScopes:["GLOBAL","CENTER"],accessKind:"mutation"});
  });

  it("code-provisions Reception Pinoria with immutable landscape definition metadata",async()=>{
    await service.listAuthorized(access,founder,"tv.view");
    const row=await db.prepare(`SELECT * FROM display_definitions WHERE display_key=?`).bind("reception-pinoria-"+canThoId).first<{id:string;runtime_type:string;scope_type:string;scope_id:string|null;orientation:string;target_aspect_ratio:string;definition_version:number;status:string;}>();
    expect(row).toMatchObject({runtime_type:"PINORIA_HOUSE",scope_type:"CENTER",scope_id:canThoId,orientation:"LANDSCAPE",target_aspect_ratio:"16:9",definition_version:1,status:"ACTIVE"});
    await expect(db.prepare(`UPDATE display_definitions SET orientation='PORTRAIT',target_aspect_ratio='9:16' WHERE id=?`).bind(row!.id).run()).rejects.toThrow(/DISPLAY_DEFINITION_CONTRACT_IMMUTABLE/);
  });

  it("filters TV cards by effective CENTER/GLOBAL launch scope",async()=>{
    await service.listAuthorized(access,founder,"tv.view");
    const staff=await staffPrincipal("tv-center-staff@pino.invalid");
    const role=await access.createRole(context(),founder,{roleKey:`tv-center-${staff.userId.slice(-8)}`,displayName:"TV Center launcher",permissionKeys:["tv.launch","tv.view"]});
    await access.assignRole(context(),founder,{userId:staff.userId,roleId:role,scopeType:"CENTER",scopeId:canThoId});
    const globalId=createCanonicalId<"display_definition">(),now=new Date().toISOString();
    await db.prepare(`INSERT INTO display_definitions(id,display_key,display_name,description,runtime_type,scope_type,scope_id,orientation,target_aspect_ratio,definition_version,status,config_json,sort_order,created_at,updated_at) VALUES(?,'global-tv-test','Global TV',NULL,'TEST','GLOBAL',NULL,'PORTRAIT','9:16',1,'ACTIVE','{}',99,?,?)`).bind(globalId,now,now).run();
    const list=await service.listAuthorized(access,staff.principal,"tv.launch");
    expect(list.map(x=>x.key)).toContain("reception-pinoria-"+canThoId);
    expect(list.map(x=>x.key)).not.toContain("global-tv-test");
    expect(list.map(x=>x.key)).not.toContain("reception-pinoria-"+otherCenterId);
    const all=await service.listAuthorized(access,founder,"tv.view");
    for(const id of [canThoId,otherCenterId]){
      expect(all.filter(x=>x.key==="reception-pinoria-"+id)).toHaveLength(1);
    }
  });

  it("launches a bounded opaque runtime session whose authority derives from the Display",async()=>{
    await service.listAuthorized(access,founder,"tv.view");
    const display=await db.prepare(`SELECT id FROM display_definitions WHERE display_key=?`).bind("reception-pinoria-"+canThoId).first<{id:string}>();
    const staff=await staffPrincipal("tv-launch@pino.invalid");
    const role=await access.createRole(context(),founder,{roleKey:`tv-launch-${staff.userId.slice(-8)}`,displayName:"TV launch",permissionKeys:["tv.launch"]});
    await access.assignRole(context(),founder,{userId:staff.userId,roleId:role,scopeType:"CENTER",scopeId:canThoId});
    const launched=await service.launch(access,staff.principal,parseCanonicalId<"display_definition">(display!.id));
    expect(launched.runtimeToken).toMatch(/^[0-9a-f]{64}$/);
    const ctx=await service.runtimeContext(launched.runtimeToken,display!.id);
    expect(ctx.display).toMatchObject({key:"reception-pinoria-"+canThoId,scopeType:"CENTER",scopeId:canThoId,orientation:"LANDSCAPE"});
    const persisted=await db.prepare(`SELECT token_hash FROM display_runtime_sessions WHERE id=?`).bind(launched.session.id).first<{token_hash:string}>();
    expect(persisted?.token_hash).toHaveLength(64);
    expect(persisted?.token_hash).not.toBe(launched.runtimeToken);
  });

  it("reads minimal active presentation status through a valid runtime session only",async()=>{
    await service.listAuthorized(access,founder,"tv.view");
    const display=await db.prepare("SELECT id FROM display_definitions WHERE display_key=?").bind("reception-pinoria-"+canThoId).first<{id:string}>();
    const launched=await service.launch(access,founder,parseCanonicalId<"display_definition">(display!.id));
    const {readTvRuntimePresentationStatus}=await import("../src/index");
    const empty=await readTvRuntimePresentationStatus(db,launched.runtimeToken,display!.id);
    expect(empty).toEqual({data:{activePresentationId:null}});
    await expect(readTvRuntimePresentationStatus(db,"invalid-token",display!.id)).rejects.toMatchObject({httpStatus:403});
    expect(JSON.stringify(empty)).not.toContain("projection");
  });
  it("reflects active-to-closed presentation through authorized runtime status without a new claim",async()=>{
    await service.listAuthorized(access,founder,"tv.view");
    const display=await db.prepare("SELECT id FROM display_definitions WHERE display_key=?").bind("reception-pinoria-"+canThoId).first<{id:string}>();
    const launched=await service.launch(access,founder,parseCanonicalId<"display_definition">(display!.id));
    const {readTvRuntimePresentationStatus}=await import("../src/index");
    const {PinoriaTvPresentationService}=await import("../src/modules/pinoria/application/pinoria-tv-presentation-service");
    const student=createCanonicalId<"student_profile">();
    const visit=createCanonicalId<"student_visit">();
    const presentation=createCanonicalId<"pinoria_tv_presentation_event">();
    const at=new Date().toISOString();
    await db.batch([
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'TV Status Learner',2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(student,at,at),
      db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").bind(visit,student,canThoId,at,at,at),
      db.prepare("INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at) VALUES(?,?,?,?,'EGG_HATCH',?,?,?)")
        .bind(presentation,canThoId,student,visit,JSON.stringify({kind:"EGG_HATCH",projection:{private:"do-not-emit"}}),at,at),
    ]);
    expect(await readTvRuntimePresentationStatus(db,launched.runtimeToken,display!.id))
      .toEqual({data:{activePresentationId:presentation}});
    const projector=new PinoriaTvPresentationService(db);
    const key="d".repeat(64),fingerprint="e".repeat(64);
    const closed=await projector.closeWithReceipt(context(),canThoId,presentation,at,key,fingerprint);
    expect(closed.presentationId).toBe(presentation);
    expect(await readTvRuntimePresentationStatus(db,launched.runtimeToken,display!.id))
      .toEqual({data:{activePresentationId:null}});
    const receipt=await db.prepare("SELECT COUNT(*) AS total FROM command_receipts WHERE command_scope='pinoria.presentation.close' AND subject_id=?")
      .bind(presentation).first<{total:number}>();
    expect(receipt?.total).toBe(1);
  });
  it("resolves only one authorized active TV session for replay target, never exposes token",async()=>{
    await service.listAuthorized(access,founder,"tv.view");
    const row=await db.prepare("SELECT id FROM display_definitions WHERE display_key=?").bind("reception-pinoria-"+canThoId)
      .first<{id:string}>();
    const display=parseCanonicalId<"display_definition">(row!.id);
    // Isolate this local D1 test from prior launched display sessions.
    await db.prepare("UPDATE display_runtime_sessions SET status='ENDED' WHERE display_id=? AND status='ACTIVE'")
      .bind(display).run();
    const first=await service.launch(access,founder,display);
    expect(await service.resolveUniqueActiveRuntimeTarget(canThoId,display))
      .toEqual({sessionId:first.session.id,deviceId:null});
    expect(await service.resolveUniqueActiveRuntimeTarget(otherCenterId,display)).toBeNull();
    const second=await service.launch(access,founder,display);
    expect(await service.resolveUniqueActiveRuntimeTarget(canThoId,display)).toBeNull();
    await db.prepare("UPDATE display_runtime_sessions SET status='ENDED' WHERE id=?")
      .bind(first.session.id).run();
    expect(await service.resolveUniqueActiveRuntimeTarget(canThoId,display))
      .toEqual({sessionId:second.session.id,deviceId:null});
    // A nonexpired ACTIVE session with an old heartbeat is not a live TV target.
    await db.prepare("UPDATE display_runtime_sessions SET last_seen_at=? WHERE id=?")
      .bind(new Date(Date.now()-90_000).toISOString(),second.session.id).run();
    expect(await service.resolveUniqueActiveRuntimeTarget(canThoId,display)).toBeNull();
    await service.runtimeContext(second.runtimeToken,display);
    expect(await service.resolveUniqueActiveRuntimeTarget(canThoId,display))
      .toEqual({sessionId:second.session.id,deviceId:null});
    await db.prepare("UPDATE display_runtime_sessions SET started_at='1999-01-01T00:00:00Z',expires_at='2000-01-01T00:00:00Z' WHERE id=?")
      .bind(second.session.id).run();
    expect(await service.resolveUniqueActiveRuntimeTarget(canThoId,display)).toBeNull();
  });

  it("fails closed for foreign scope and expired runtime sessions",async()=>{
    const display=await db.prepare(`SELECT id FROM display_definitions WHERE display_key=?`).bind("reception-pinoria-"+canThoId).first<{id:string}>();
    const staff=await staffPrincipal("tv-foreign@pino.invalid");
    const role=await access.createRole(context(),founder,{roleKey:`tv-foreign-${staff.userId.slice(-8)}`,displayName:"TV foreign",permissionKeys:["tv.launch"]});
    await access.assignRole(context(),founder,{userId:staff.userId,roleId:role,scopeType:"CENTER",scopeId:otherCenterId});
    await expect(service.launch(access,staff.principal,parseCanonicalId<"display_definition">(display!.id))).rejects.toMatchObject({httpStatus:403});

    const launched=await service.launch(access,founder,parseCanonicalId<"display_definition">(display!.id));
    await db.prepare(`UPDATE display_runtime_sessions SET started_at='1999-01-01T00:00:00.000Z', expires_at='2000-01-01T00:00:00.000Z' WHERE id=?`).bind(launched.session.id).run();
    await expect(service.runtimeContext(launched.runtimeToken,display!.id)).rejects.toMatchObject({httpStatus:403});
  });


  it("requires BO surface entitlement at the exact Device Center",async()=>{
    await service.listAuthorized(access,founder,"tv.view");
    const reception=await db.prepare(`SELECT id FROM display_definitions WHERE display_key=?`).bind("reception-pinoria-"+canThoId).first<{id:string}>();
    const staff=await staffPrincipal("tv-bo-surface@pino.invalid");
    const tvOnly=await access.createRole(context(),founder,{roleKey:`tv-only-${staff.userId.slice(-8)}`,displayName:"TV only",permissionKeys:["tv.manage","tv.view"]});
    await access.assignRole(context(),founder,{userId:staff.userId,roleId:tvOnly,scopeType:"CENTER",scopeId:canThoId});
    await expect(service.registerDevice(access,staff.principal,{key:`bo-denied-${staff.userId.slice(-6)}`,displayName:"Denied BO Screen",centerId:canThoId,defaultDisplayId:reception!.id},true)).rejects.toMatchObject({httpStatus:403});
    const bo=await access.createRole(context(),founder,{roleKey:`tv-bo-${staff.userId.slice(-8)}`,displayName:"TV BO",permissionKeys:["team.bo.access"]});
    await access.assignRole(context(),founder,{userId:staff.userId,roleId:bo,scopeType:"CENTER",scopeId:canThoId});
    await expect(service.registerDevice(access,staff.principal,{key:`bo-allowed-${staff.userId.slice(-6)}`,displayName:"Allowed BO Screen",centerId:canThoId,defaultDisplayId:reception!.id},true)).resolves.toHaveProperty("id");
  });

  it("PAP-1252 BO TV health is Center-bound, BO-authorized, and never returns runtime tokens",async()=>{
    const {dispatchDisplayPlatformTransport}=await import("../src/transport/bo/display-platform-transport");
    await service.listAuthorized(access,founder,"tv.view");
    const display=await db.prepare("SELECT id FROM display_definitions WHERE display_key=?").bind("reception-pinoria-"+canThoId).first<{id:string}>();
    const screen=await service.registerDevice(access,founder,{key:"bo-health-pap1252",displayName:"BO Health QA Device",centerId:canThoId,defaultDisplayId:display!.id});
    const launched=await service.launch(access,founder,parseCanonicalId<"display_definition">(display!.id),parseCanonicalId<"display_device">(screen.id));
    const staff=await staffPrincipal("pap1252-bo-health@pino.invalid");
    const request=(centerId:string)=>({method:"GET",path:"tv/operator-health",resource:{centerId}});
    await expect(dispatchDisplayPlatformTransport(env,context(),access,staff.principal,request(canThoId))).rejects.toMatchObject({httpStatus:403});
    const viewer=await access.createRole(context(),founder,{roleKey:"pap1252-view",displayName:"Center TV viewer",permissionKeys:["tv.view"]});
    await access.assignRole(context(),founder,{userId:staff.userId,roleId:viewer,scopeType:"CENTER",scopeId:canThoId});
    await expect(dispatchDisplayPlatformTransport(env,context(),access,staff.principal,request(canThoId))).rejects.toMatchObject({httpStatus:403});
    const bo=await access.createRole(context(),founder,{roleKey:"pap1252-bo",displayName:"BO surface",permissionKeys:["team.bo.access"]});
    await access.assignRole(context(),founder,{userId:staff.userId,roleId:bo,scopeType:"CENTER",scopeId:canThoId});
    const response=await dispatchDisplayPlatformTransport(env,context(),access,staff.principal,request(canThoId));
    expect(response?.status).toBe(200);
    const data=(response?.body as {data:{centerId:string;deviceSessions:Array<{sessionId:string;deviceId:string;displayId:string;heartbeatFresh:boolean;rendererAcknowledged:boolean}>}}).data;
    expect(data.centerId).toBe(canThoId);
    expect(data.deviceSessions).toEqual(expect.arrayContaining([expect.objectContaining({
      sessionId:launched.session.id,deviceId:screen.id,displayId:display!.id,
      heartbeatFresh:true,rendererAcknowledged:false,
    })]));
    expect(JSON.stringify(data)).not.toContain(launched.runtimeToken);
    await expect(dispatchDisplayPlatformTransport(env,context(),access,staff.principal,request(otherCenterId))).rejects.toMatchObject({httpStatus:403});
    await expect(dispatchDisplayPlatformTransport(env,context(),access,staff.principal,{method:"GET",path:"tv/operator-health"})).rejects.toMatchObject({httpStatus:400});
  });

  it("PAP-1333 projects only fresh session-bound FALLBACK/PUBLISHED facts, without ACK or cross-Center leakage",async()=>{
    const {dispatchDisplayPlatformTransport}=await import("../src/transport/bo/display-platform-transport");
    await service.listAuthorized(access,founder,"tv.view");
    const found=await db.prepare("SELECT id FROM display_definitions WHERE display_key=?").bind("reception-pinoria-"+canThoId).first<{id:string}>();
    const display=parseCanonicalId<"display_definition">(found!.id);
    const device=await service.registerDevice(access,founder,{
      key:"pap1333-health-projection",displayName:"PAP-1333 Health QA",
      centerId:canThoId,defaultDisplayId:display,
    });
    const deviceId=parseCanonicalId<"display_device">(device.id);
    const launch=await service.launch(access,founder,display,deviceId);
    const read=async(centerId:string)=>{
      const result=await dispatchDisplayPlatformTransport(env,context(),access,founder,{
        method:"GET",path:"tv/operator-health",resource:{centerId},
      });
      return (result?.body as {data:{deviceSessions:Array<{
        sessionId:string;rendererAcknowledged:boolean;
        observationStatus:string;latestObservation:null|{
          configSource:string;appliedConfigRevision:number;buildDigest:string;
          assetStatus:string;observedAt:string;fresh:boolean;
        };
      }>}}).data.deviceSessions.find(row=>row.sessionId===launch.session.id);
    };
    const before=await read(canThoId);
    expect(before).toMatchObject({rendererAcknowledged:false,observationStatus:"NONE",latestObservation:null});
    const digest="a".repeat(64),receivedAt=new Date().toISOString();
    await db.prepare(`INSERT INTO pinoria_tv_runtime_observations(
      session_id,center_id,display_id,device_id,build_digest,config_source,
      applied_config_revision,asset_status,received_at
    ) VALUES(?,?,?,?,?,'FALLBACK',0,'UNKNOWN',?)`).bind(
      launch.session.id,canThoId,display,device.id,digest,receivedAt,
    ).run();
    const fresh=await read(canThoId);
    expect(fresh?.observationStatus).toBe("FRESH");
    expect(fresh?.latestObservation).toEqual({
      configSource:"FALLBACK",appliedConfigRevision:0,
      buildDigest:digest,assetStatus:"UNKNOWN",observedAt:receivedAt,fresh:true,
    });
    expect(fresh?.rendererAcknowledged).toBe(false);
    expect(JSON.stringify(fresh)).not.toContain(launch.runtimeToken);
    expect(await read(otherCenterId)).toBeUndefined();

    await db.prepare("UPDATE pinoria_tv_runtime_observations SET received_at=? WHERE session_id=?")
      .bind(new Date(Date.now()-90_000).toISOString(),launch.session.id).run();
    const stale=await read(canThoId);
    expect(stale).toMatchObject({observationStatus:"STALE",latestObservation:null});
    // Published v1 retains a positive revision; it is independent of FALLBACK v2.
    const published=await service.launch(access,founder,display,deviceId);
    await db.prepare(`INSERT INTO pinoria_tv_runtime_observations(
      session_id,center_id,display_id,device_id,build_digest,config_source,
      applied_config_revision,asset_status,received_at
    ) VALUES(?,?,?,?,?,'PUBLISHED',3,'READY',?)`).bind(
      published.session.id,canThoId,display,device.id,"b".repeat(64),new Date().toISOString(),
    ).run();
    const result=await dispatchDisplayPlatformTransport(env,context(),access,founder,{
      method:"GET",path:"tv/operator-health",resource:{centerId:canThoId},
    });
    const sessions=(result?.body as {data:{deviceSessions:Array<{
      sessionId:string;latestObservation:null|{configSource:string;appliedConfigRevision:number}
    }>}}).data.deviceSessions;
    expect(sessions.find(row=>row.sessionId===published.session.id)?.latestObservation)
      .toMatchObject({configSource:"PUBLISHED",appliedConfigRevision:3});
  });

  it("revokes active runtime authority when its managed device is disabled",async()=>{
    await service.listAuthorized(access,founder,"tv.view");
    const display=await db.prepare(`SELECT id FROM display_definitions WHERE display_key=?`).bind("reception-pinoria-"+canThoId).first<{id:string}>();
    const device=await service.registerDevice(access,founder,{key:`revoke-${Date.now()}`,displayName:"Revocable Screen",centerId:canThoId,defaultDisplayId:display!.id});
    const launched=await service.launch(access,founder,parseCanonicalId<"display_definition">(display!.id),parseCanonicalId<"display_device">(device.id));
    await service.updateDevice(access,founder,parseCanonicalId<"display_device">(device.id),{status:"REVOKED"});
    await expect(service.runtimeContext(launched.runtimeToken,display!.id)).rejects.toMatchObject({httpStatus:403});
    const session=await db.prepare(`SELECT status FROM display_runtime_sessions WHERE id=?`).bind(launched.session.id).first<{status:string}>();
    expect(session?.status).toBe("ENDED");
    const audits=await db.prepare(`SELECT action,actor_type,actor_id,payload_json FROM audit_events WHERE subject_type='display_device' AND subject_id=? ORDER BY occurred_at,id`).bind(device.id).all<{action:string;actor_type:string;actor_id:string|null;payload_json:string}>();
    expect(audits.results.map(row=>row.action)).toEqual(["DISPLAY_DEVICE_REGISTERED","DISPLAY_DEVICE_UPDATED"]);
    expect(audits.results.every(row=>row.actor_type==="user"&&row.actor_id===founder.userId)).toBe(true);
    expect(audits.results.some(row=>row.payload_json.includes(launched.runtimeToken))).toBe(false);
  });

  it("registers devices only inside authority and rejects a foreign Center default TV",async()=>{
    await service.listAuthorized(access,founder,"tv.view");
    const reception=await db.prepare(`SELECT id FROM display_definitions WHERE display_key=?`).bind("reception-pinoria-"+canThoId).first<{id:string}>();
    const staff=await staffPrincipal("tv-device@pino.invalid");
    const role=await access.createRole(context(),founder,{roleKey:`tv-device-${staff.userId.slice(-8)}`,displayName:"TV device manager",permissionKeys:["tv.manage","tv.view"]});
    await access.assignRole(context(),founder,{userId:staff.userId,roleId:role,scopeType:"CENTER",scopeId:canThoId});
    const device=await service.registerDevice(access,staff.principal,{key:`reception-${staff.userId.slice(-6)}`,displayName:"Reception Screen",centerId:canThoId,defaultDisplayId:reception!.id});
    expect(device.id).toBeTruthy();
    await expect(service.registerDevice(access,staff.principal,{key:`foreign-${staff.userId.slice(-6)}`,displayName:"Foreign Screen",centerId:otherCenterId})).rejects.toMatchObject({httpStatus:403});
  });
});

async function staffPrincipal(email:string){
  const userId=createCanonicalId<"access_user">(),staffMemberId=createCanonicalId<"staff_member">(),now=new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffMemberId,email,now,now),
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId,staffMemberId,now,now),
  ]);
  return{userId,staffMemberId,principal:await access.validatePrincipal({userId,staffMemberId,externalProvider:"local_password",externalSubject:`local-password:${userId}`,email})};
}
