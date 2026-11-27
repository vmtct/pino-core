import {env} from "cloudflare:test";
import {canonicalStudentFixtureStatements} from "./helpers/canonical-person-actor-fixtures";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {prepareNewStaffPinCredential,StaffPinService} from "../src/modules/access-control/application/staff-pin-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {PinoriaHouseService} from "../src/modules/pinoria/application/pinoria-house-service";
import {PinoriaPresenceService} from "../src/modules/pinoria/application/pinoria-presence-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

const db=env.DB,at="2026-08-26T01:00:00.000Z",context=createRequestContext("development");
let access:AccessService,founder:AccessPrincipal,centerId:CanonicalId<"center">,studentId:CanonicalId<"student_profile">,staffId:CanonicalId<"staff_member">,userId:CanonicalId<"access_user">;

beforeAll(async()=>{
  const bootstrap=await ensureFounderBootstrap(db,context,"pinoria-founder@pino.invalid");
  await ensurePermissionRegistry(db,context);access=new AccessService(db);founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider: "local_password",externalSubject:"founder",email:bootstrap.normalizedEmail};
  centerId=createCanonicalId<"center">();studentId=createCanonicalId<"student_profile">();staffId=createCanonicalId<"staff_member">();userId=createCanonicalId<"access_user">();
  await db.batch([
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'pinoria-house','Pinoria House','Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId,at,at),
    ...canonicalStudentFixtureStatements(db,{studentProfileId:studentId,fullName:"An Learner",birthYear:2018,birthPrecision:"YEAR_ONLY",createdAt:at}).statements,
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(staffId,"Front Desk","frontdesk@pino.invalid",at,at),
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId,staffId,at,at),
  ]);
  const roleId=await access.createRole(context,founder,{roleKey:"pinoria-tos",displayName:"PINO TOS",permissionKeys:["student.arrival.manage"]});
  await access.assignRole(context,founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});
  await db.prepare(`INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE','PAP-1249-rollout-test',?,?,1)`).bind(studentId,centerId,at,userId).run();
});

describe("PINO House rollout",()=>{
  it("configures a six-digit staff PIN and resolves an opaque session",async()=>{
    const pins=new StaffPinService(db,"test-pepper-that-is-at-least-thirty-two-characters",()=>new Date(at));
    const credential=await prepareNewStaffPinCredential(db,userId,"frontdesk@pino.invalid","246810","test-pepper-that-is-at-least-thirty-two-characters",at,"ACTIVE"); await db.batch([credential.statement]);
    const login=await pins.login(context,{loginIdentifier:"FRONTDESK@PINO.INVALID",pin:"246810"});
    expect(login.token).not.toContain("246810");expect(await pins.resolve(login.token)).toMatchObject({userId,staffMemberId:staffId,externalProvider:"staff_pin"});
    await pins.revoke(login.token);await expect(pins.resolve(login.token)).rejects.toMatchObject({code:"ACCESS_STAFF_PIN_SESSION_INVALID"});
  });

  it("checks in before Character onboarding and keeps unified presence replay-safe",async()=>{
    const house=new PinoriaHouseService(db,()=>new Date(at));
    const input={studentProfileId:studentId,centerId,presetId:null,checkedInAt:at,actorUserId:userId,idempotencyKeyHash:"c".repeat(64),requestFingerprint:"d".repeat(64)};
    const arrived=await house.checkIn(context,input),replayed=await house.checkIn(context,input);
    expect(replayed.visit.id).toBe(arrived.visit.id);expect(arrived.character).toBeNull();
    const snapshot=await house.snapshot(centerId);expect(snapshot.learners).toHaveLength(1);expect(snapshot.learners[0]?.character).toBeNull();
    const presence=new PinoriaPresenceService(db),beforeOut=await presence.events(centerId,0);
    expect(beforeOut.events.filter(event=>event.kind==="PRESENCE_EVENT").map(event=>event.type)).toEqual(["ARRIVAL"]);
    await house.checkOut(context,{studentProfileId:studentId,centerId,expectedVisitId:arrived.visit.id,expectedVersion:arrived.visit.version,checkedOutAt:"2026-08-26T02:00:00.000Z",actorUserId:userId,reason:"Learner collected",idempotencyKeyHash:"e".repeat(64),requestFingerprint:"f".repeat(64)});
    expect((await house.snapshot(centerId)).learners).toHaveLength(0);
    expect((await presence.events(centerId,0)).events.filter(event=>event.kind==="PRESENCE_EVENT").map(event=>event.type)).toEqual(["ARRIVAL","DEPARTURE"]);
    const returned=await house.checkIn(context,{...input,checkedInAt:"2026-08-26T03:00:00.000Z",idempotencyKeyHash:"1".repeat(64),requestFingerprint:"2".repeat(64)});
    expect(returned.visit.id).not.toBe(arrived.visit.id);
    expect(returned.visit.version).toBe(arrived.visit.version);
    const stale={studentProfileId:studentId,centerId,expectedVisitId:arrived.visit.id,expectedVersion:arrived.visit.version,checkedOutAt:"2026-08-26T04:00:00.000Z",actorUserId:userId,reason:"Stale visit",idempotencyKeyHash:"3".repeat(64),requestFingerprint:"4".repeat(64)};
    await expect(house.checkOut(context,stale)).rejects.toMatchObject({httpStatus:409});
    expect((await house.snapshot(centerId)).learners[0]?.visit.id).toBe(returned.visit.id);
    expect((await presence.events(centerId,0)).events.filter(event=>event.kind==="PRESENCE_EVENT").map(event=>event.type)).toEqual(["ARRIVAL","DEPARTURE","ARRIVAL"]);
    const current={...stale,expectedVisitId:returned.visit.id,reason:"Learner collected after return",idempotencyKeyHash:"5".repeat(64),requestFingerprint:"6".repeat(64)};
    expect((await house.checkOut(context,current)).visit.id).toBe(returned.visit.id);
    expect((await house.checkOut(context,current)).visit.id).toBe(returned.visit.id);
    expect((await house.snapshot(centerId)).learners).toHaveLength(0);
    expect((await presence.events(centerId,0)).events.filter(event=>event.kind==="PRESENCE_EVENT").map(event=>event.type)).toEqual(["ARRIVAL","DEPARTURE","ARRIVAL","DEPARTURE"]);
  });

  it("reconciles a 45-character House snapshot without truncation",async()=>{
    const preset=await db.prepare(`SELECT id,config_json FROM pinoria_character_presets WHERE sort_order=1`).first<{id:string;config_json:string}>();expect(preset).not.toBeNull();
    for(let index=0;index<45;index++){const learner=createCanonicalId<"student_profile">(),character=createCanonicalId<"pinoria_character">(),visit=createCanonicalId<"student_visit">();await db.batch([
      ...canonicalStudentFixtureStatements(db,{studentProfileId:learner,fullName:`House Learner ${String(index+1).padStart(2,"0")}`,birthYear:2018,birthPrecision:"YEAR_ONLY",createdAt:at}).statements,
      db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(character,learner,preset!.id,preset!.config_json,at,at),
      db.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,recorded_by_user_id,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,1)`).bind(visit,learner,centerId,at,userId,at,at),
    ]);}
    const snapshot=await new PinoriaHouseService(db).snapshot(centerId);expect(snapshot.learners).toHaveLength(45);expect(new Set(snapshot.learners.map(item=>item.character!.id))).toHaveLength(45);
  });
});
