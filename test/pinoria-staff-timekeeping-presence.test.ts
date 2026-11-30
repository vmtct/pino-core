import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { StaffPinoriaIdentityService } from "../src/app/staff-pinoria-identity-service";
import { PinoriaSelfService } from "../src/modules/pinoria/application/pinoria-self-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { PersonIdentityService } from "../src/modules/identity/application/person-identity-service";
import { PinoriaHouseService } from "../src/modules/pinoria/application/pinoria-house-service";
import { PinoriaPresenceService } from "../src/modules/pinoria/application/pinoria-presence-service";
import { PinoriaStaffTimekeepingPresenceBridge } from "../src/modules/pinoria/application/pinoria-staff-timekeeping-presence-bridge";
import { CenterTimeContextAdapter } from "../src/modules/workforce/application/center-time-context-adapter";
import type { WorkforceShiftAuthorizer } from "../src/modules/workforce/application/shift-operations-service";
import { StaffMemberService } from "../src/modules/workforce/application/staff-member-service";
import { WorkforceTimekeepingService, type TimekeepingPresenceBridge } from "../src/modules/workforce/application/timekeeping-service";
import type { ShiftAssignmentId } from "../src/modules/workforce/domain/shift-operations";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { installPersonActorFixtureViews } from "./helpers/person-actor-fixture-views";

const db = env.DB;
const context = () => createRequestContext("development");
const centerRepository = new D1CenterRepository(db);
const centerService = new CenterService(centerRepository);
const centerTime = new CenterTimeContextAdapter(centerService);
let centerId: CanonicalId<"center">;
let staffId: CanonicalId<"staff_member">;
let userId: CanonicalId<"access_user">;
let principal: AccessPrincipal;
let now: Date;
let assignmentSlot = 0;

const authorizer: WorkforceShiftAuthorizer = {
  authorizeSurface: () => Promise.resolve(),
  authorize: () => Promise.resolve(),
};

beforeAll(async () => {
  centerId = (await ensureInitialCenter(centerRepository)).id;
});

// PAP-2273 · Core migration verification and M3 handoff: seed a canonical linked Person/Student pair for service tests.
async function insertLinkedLearner(studentId: CanonicalId<"student_profile">, fullName: string, birthYear: number, at: string) {
  const personId = createCanonicalId<"person">();
  await db.batch([
    db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(studentId, at, at),
    db.prepare("INSERT INTO persons(id,full_name,birth_year,birth_precision,created_at,updated_at,version) VALUES(?,?,?,'YEAR_ONLY',?,?,1)").bind(personId, fullName, birthYear, at, at),
    db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(studentId, personId, at),
  ]);
  return personId;
}

beforeEach(async () => {
  now = new Date("2026-09-07T01:00:00.000Z");
  staffId = await insertStaff(`Presence Staff ${createCanonicalId().slice(-6)}`);
  userId = createCanonicalId<"access_user">();
  await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffId, now.toISOString(), now.toISOString()).run();
  principal = { userId, staffMemberId: staffId, externalProvider: "local_password", externalSubject: `presence-${userId}`, email: `${userId}@pino.invalid` };
});

describe("PNR-SELF F2 Staff Timekeeping presence", () => {
  it("fails closed before unresolved former-learner identity can split, then reuses the explicit learner Self", async () => {
    const learnerId = createCanonicalId<"student_profile">();
    const unlinkedStaffId = await insertStaff(`Former Learner Unresolved ${createCanonicalId().slice(-6)}`);
    const unlinkedUserId = createCanonicalId<"access_user">();
    const at = now.toISOString();
    await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(unlinkedUserId, unlinkedStaffId, at, at).run();
    const expectedPersonId = await insertLinkedLearner(learnerId, "Former Learner Unresolved", 2010, at);
    await db.prepare(`INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE','PAP-1249-staff-presence-fixture',?,?,1)`).bind(learnerId,centerId,at,userId).run();
    const people = new PersonIdentityService(db, () => now);
    const learnerPerson = await people.ensureForStudent(context(), learnerId);
    expect(learnerPerson.id).toBe(expectedPersonId);
    const learnerSelf = await new PinoriaSelfService(db, () => now).ensureForPerson(context(), learnerPerson.id);
    const unresolvedPrincipal: AccessPrincipal = {
      userId: unlinkedUserId,
      staffMemberId: unlinkedStaffId,
      externalProvider: "local_password",
      externalSubject: `presence-${unlinkedUserId}`,
      email: `${unlinkedUserId}@pino.invalid`,
    };
    const assignmentId = await activeAssignment(unlinkedStaffId, unlinkedUserId);
    const service = new WorkforceTimekeepingService(db, authorizer, new StaffMemberService(db), centerTime, () => now, new PinoriaStaffTimekeepingPresenceBridge(db, () => now));

    await expect(service.checkInSelf(context(), unresolvedPrincipal, centerId, assignmentId)).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
    expect(await people.personForStaff(unlinkedStaffId)).toBeNull();
    expect(await service.getCurrentSelfSession(unresolvedPrincipal)).toBeNull();

    const linked = await new StaffPinoriaIdentityService(db, () => now).linkToStudentPerson(context(), unlinkedStaffId, learnerId);
    expect(linked).toMatchObject({ personId: learnerPerson.id, pinoriaSelfId: learnerSelf.id });
    const checkedIn = await service.checkInSelf(context(), unresolvedPrincipal, centerId, assignmentId);
    const actor = (await new PinoriaPresenceService(db).snapshot(centerId)).actors.find((item) => item.sources.some((source) => source.sourceId === checkedIn.id));
    expect(actor?.pinoriaSelfId).toBe(learnerSelf.id);
  });

  it("projects Staff-only check-in/out as one canonical Self ARRIVAL and DEPARTURE", async () => {
    await new StaffPinoriaIdentityService(db, () => now).resolveOrCreate(context(), staffId);
    const service = timekeeping();
    const assignmentId = await activeAssignment(staffId);
    const checkedIn = await service.checkInSelf(context(), principal, centerId, assignmentId, replay("a", "b"));
    const replayed = await service.checkInSelf(context(), principal, centerId, assignmentId, replay("a", "b"));
    expect(replayed.id).toBe(checkedIn.id);

    const identity = new PersonIdentityService(db);
    const person = await identity.personForStaff(staffId);
    expect(person).not.toBeNull();
    const projection = new PinoriaPresenceService(db);
    const snapshot = await projection.snapshot(centerId);
    const actor = snapshot.actors.find((item) => item.sources.some((source) => source.sourceId === checkedIn.id));
    expect(actor).toMatchObject({ actorType: "STAFF", characterId: null, experience: null });
    expect(actor?.sources).toEqual([{ actorType: "STAFF", sourceType: "TIMEKEEPING_SESSION", sourceId: checkedIn.id, openedAt: checkedIn.checkInAt }]);
    const arrival = await projection.events(centerId, 0, 200);
    const ownArrival = arrival.events.filter((item) => item.kind === "PRESENCE_EVENT" && item.sourceId === checkedIn.id);
    expect(ownArrival).toHaveLength(1);
    expect(ownArrival[0]).toMatchObject({ type: "ARRIVAL", actorType: "STAFF", sourceType: "TIMEKEEPING_SESSION" });

    now = new Date("2026-09-07T02:00:00.000Z");
    const closed = await service.checkOutSelf(context(), principal, replay("c", "d"));
    const replayedClose = await service.checkOutSelf(context(), principal, replay("c", "d"));
    expect(replayedClose).toMatchObject({ id: closed.id, status: "CLOSED" });
    expect((await projection.snapshot(centerId)).actors.some((item) => item.pinoriaSelfId === actor?.pinoriaSelfId)).toBe(false);
    const all = await projection.events(centerId, 0, 200);
    expect(all.events.flatMap((item) => item.kind === "PRESENCE_EVENT" && item.sourceId === checkedIn.id ? [item.type] : [])).toEqual(["ARRIVAL", "DEPARTURE"]);
    const duplicate = await db.prepare(`SELECT source_type,source_id,event_type,count(*) count FROM pinoria_presence_events WHERE source_type='TIMEKEEPING_SESSION' AND source_id=? GROUP BY source_type,source_id,event_type HAVING count(*)>1`).bind(checkedIn.id).all();
    expect(duplicate.results).toEqual([]);
  });

  it("reads cursor and active sources in one snapshot statement", async () => {
    await new StaffPinoriaIdentityService(db, () => now).resolveOrCreate(context(), staffId);
    const service = timekeeping();
    const checkedIn = await service.checkInSelf(context(), principal, centerId, await activeAssignment(staffId), replay("5", "6"));
    let prepares = 0;
    const singleStatementDb: Pick<D1Database, "prepare"> = {
      prepare(query: string) {
        if(query.includes("sqlite_master")||query.includes("SELECT mode,epoch FROM candidate_person_pls_cutover_control"))return db.prepare(query);
        prepares += 1;
        if (prepares > 1) throw new Error("SNAPSHOT_TORN_READ");
        return db.prepare(query);
      },
    };
    const snapshot = await new PinoriaPresenceService(singleStatementDb as D1Database).snapshot(centerId);
    expect(prepares).toBe(1);
    expect(snapshot.cursor).toBeGreaterThan(0);
    expect(snapshot.actors.some((actor) => actor.sources.some((source) => source.sourceId === checkedIn.id))).toBe(true);
  });

  it("rolls back the TimekeepingSession and audit when the atomic presence write fails", async () => {
    const broken: TimekeepingPresenceBridge = {
      planCheckIn: () => Promise.resolve([db.prepare(`INSERT INTO pinoria_presence_events(id) VALUES('invalid')`)]),
      planCheckOut: () => Promise.resolve([]),
    };
    const service = timekeeping(broken);
    const assignmentId = await activeAssignment(staffId);
    await expect(service.checkInSelf(context(), principal, centerId, assignmentId)).rejects.toBeTruthy();
    expect(await service.getCurrentSelfSession(principal)).toBeNull();
    const audit = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_TIMEKEEPING_CHECKED_IN' AND json_extract(payload_json,'$.staffMemberId')=?`).bind(staffId).first<{ count: number }>();
    expect(audit?.count).toBe(0);
  });

  it("fails a changed payload under the same idempotency key without duplicating presence", async () => {
    await new StaffPinoriaIdentityService(db, () => now).resolveOrCreate(context(), staffId);
    const service = timekeeping();
    const first = await activeAssignment(staffId);
    const second = await activeAssignment(staffId);
    const key = "e".repeat(64);
    await service.checkInSelf(context(), principal, centerId, first, { idempotencyKeyHash: key, requestFingerprint: "f".repeat(64) });
    await expect(service.checkInSelf(context(), principal, centerId, second, { idempotencyKeyHash: key, requestFingerprint: "0".repeat(64) })).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_CONFLICT" });
    const count = await db.prepare(`SELECT count(*) count FROM pinoria_presence_events e JOIN workforce_timekeeping_sessions t ON t.id=e.source_id WHERE e.source_type='TIMEKEEPING_SESSION' AND t.staff_member_id=?`).bind(staffId).first<{ count: number }>();
    expect(count?.count).toBe(1);
    now = new Date("2026-09-07T02:00:00.000Z");
    await service.checkOutSelf(context(), principal);
  });

  it("keeps one actor across former-learner + Staff dual sources and emits no second hero", async () => {
    const learnerId = createCanonicalId<"student_profile">();
    const at = now.toISOString();
    const expectedPersonId = await insertLinkedLearner(learnerId, "Former Learner", 2010, at);
    await db.prepare(`INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE','PAP-1249-staff-presence-fixture',?,?,1)`).bind(learnerId,centerId,at,userId).run();
    const people = new PersonIdentityService(db, () => now);
    const learnerPerson = await people.ensureForStudent(context(), learnerId);
    expect(learnerPerson.id).toBe(expectedPersonId);
    await people.linkStaffToPerson(context(), staffId, learnerPerson.id);
    const house = new PinoriaHouseService(db, () => now);
    const preset = (await house.listPresets())[0]!;
    const legacyCharacterId=createCanonicalId<"pinoria_character">();
    const presetRow=await db.prepare(`SELECT config_json FROM pinoria_character_presets WHERE id=?`).bind(preset.id).first<{config_json:string}>();
    if(!presetRow)throw new Error("missing legacy preset fixture");
    await db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,pinoria_self_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,NULL,?,?,?,?,1)`).bind(legacyCharacterId,learnerId,preset.id,presetRow.config_json,at,at).run();
    const learner = await house.checkIn(context(), { studentProfileId: learnerId, centerId, presetId: null, checkedInAt: at, actorUserId: userId, ...replay("1", "2") });
    const projection = new PinoriaPresenceService(db);
    const afterLearner = await projection.events(centerId, 0, 200);
    const learnerArrival = afterLearner.events.find((item) => item.kind === "PRESENCE_EVENT" && item.sourceId === learner.visit.id);
    expect(learnerArrival).toMatchObject({ type: "ARRIVAL", actorType: "LEARNER" });

    now = new Date("2026-09-07T01:10:00.000Z");
    const service = timekeeping();
    const staffSession = await service.checkInSelf(context(), principal, centerId, await activeAssignment(staffId));
    const dual = await projection.snapshot(centerId);
    const actor = dual.actors.find((item) => item.sources.some((source) => source.sourceId === staffSession.id));
    expect(actor?.actorType).toBe("STAFF");
    expect(new Set(actor?.sources.map((source) => source.sourceType))).toEqual(new Set(["STUDENT_VISIT", "TIMEKEEPING_SESSION"]));
    expect(actor?.experience?.studentProfileId).toBe(learnerId);
    expect(dual.actors.filter((item) => item.pinoriaSelfId === actor?.pinoriaSelfId)).toHaveLength(1);
    const afterStaff = await projection.events(centerId, afterLearner.cursor, 200);
    expect(afterStaff.events).toHaveLength(1);
    expect(afterStaff.events[0]).toMatchObject({ kind: "RECONCILE_REQUIRED", sourceType: "TIMEKEEPING_SESSION", sourceId: staffSession.id });

    now = new Date("2026-09-07T01:20:00.000Z");
    await house.checkOut(context(), { studentProfileId: learnerId, centerId, expectedVisitId: learner.visit.id, expectedVersion: learner.visit.version, checkedOutAt: now.toISOString(), actorUserId: userId, reason: "Switch to Staff source", ...replay("3", "4") });
    const retained = await projection.snapshot(centerId);
    expect(retained.actors.find((item) => item.pinoriaSelfId === actor?.pinoriaSelfId)?.sources).toHaveLength(1);
    expect(retained.actors.find((item) => item.pinoriaSelfId === actor?.pinoriaSelfId)?.sources[0]?.sourceType).toBe("TIMEKEEPING_SESSION");
    expect(retained.actors.find((item) => item.pinoriaSelfId === actor?.pinoriaSelfId)?.experience).toBeNull();
    const afterLearnerClose = await projection.events(centerId, afterStaff.cursor, 200);
    expect(afterLearnerClose.events).toHaveLength(1);
    expect(afterLearnerClose.events[0]).toMatchObject({ kind: "RECONCILE_REQUIRED", sourceType: "STUDENT_VISIT" });

    now = new Date("2026-09-07T02:00:00.000Z");
    await service.checkOutSelf(context(), principal);
    const afterFinal = await projection.events(centerId, afterLearnerClose.cursor, 200);
    expect(afterFinal.events).toHaveLength(1);
    expect(afterFinal.events[0]).toMatchObject({ kind: "PRESENCE_EVENT", type: "DEPARTURE", actorType: "STAFF", sourceType: "TIMEKEEPING_SESSION", sourceId: staffSession.id });
    expect((await projection.snapshot(centerId)).actors.some((item) => item.pinoriaSelfId === actor?.pinoriaSelfId)).toBe(false);

    // The old learner-only TV feed remains intact until F3 cuts over to unified presence.
    expect((await house.events(centerId, 0, 200)).events.filter((item) => item.studentProfileId === learnerId).map((item) => item.type)).toEqual(["ARRIVAL", "DEPARTURE"]);
    expect(await db.prepare(`SELECT enabled FROM pinoria_presence_legacy_bridge WHERE singleton=1`).first<{enabled:number}>()).toEqual({enabled:1});
  });

  it("legacy learner departure reconciles instead of removing a Self with an open Staff source", async () => {
    const learnerId=createCanonicalId<"student_profile">(),at=now.toISOString();
    const expectedPersonId=await insertLinkedLearner(learnerId,"Legacy Overlap Learner",2011,at);
    await db.prepare(`INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE','PAP-1249-staff-presence-fixture',?,?,1)`).bind(learnerId,centerId,at,userId).run();
    const house=new PinoriaHouseService(db,()=>now),preset=(await house.listPresets())[0]!;
    const legacyCharacterId=createCanonicalId<"pinoria_character">(),presetRow=await db.prepare(`SELECT config_json FROM pinoria_character_presets WHERE id=?`).bind(preset.id).first<{config_json:string}>();
    if(!presetRow)throw new Error("missing overlap preset fixture");
    await db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,pinoria_self_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,NULL,?,?,?,?,1)`).bind(legacyCharacterId,learnerId,preset.id,presetRow.config_json,at,at).run();
    const learner=await house.checkIn(context(),{studentProfileId:learnerId,centerId,presetId:null,checkedInAt:at,actorUserId:userId,...replay("b","c")});
    const people=new PersonIdentityService(db,()=>now),person=await people.personForStudent(learnerId);
    expect(person).not.toBeNull();
    expect(person!.id).toBe(expectedPersonId);
    await people.linkStaffToPerson(context(),staffId,person!.id);
    const staffSession=createCanonicalId<"timekeeping_session">();
    await db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at) VALUES(?,?,?,NULL,'2026-09-07','OPEN',?,NULL,NULL,?,?)`).bind(staffSession,staffId,centerId,at,at,at).run();

    now=new Date("2026-09-07T01:20:00.000Z");
    const closedAt=now.toISOString(),departureId=createCanonicalId<"pinoria_house_event">();
    await db.prepare(`UPDATE student_visits SET checked_out_at=?,checked_out_by_user_id=?,checkout_reason='legacy overlap probe',updated_at=?,version=version+1 WHERE id=?`).bind(closedAt,userId,closedAt,learner.visit.id).run();
    const character=await db.prepare(`SELECT id FROM pinoria_characters WHERE student_profile_id=?`).bind(learnerId).first<{id:string}>();
    expect(character).not.toBeNull();
    await db.prepare(`INSERT INTO pinoria_house_events(id,center_id,event_type,student_profile_id,visit_id,character_id,occurred_at,payload_json,created_at) VALUES(?,?,'DEPARTURE',?,?,?,?,json_object('displayName','Legacy Overlap Learner'),?)`).bind(departureId,centerId,learnerId,learner.visit.id,character!.id,closedAt,closedAt).run();

    expect(await db.prepare(`SELECT id FROM pinoria_presence_events WHERE id=?`).bind(departureId).first()).toBeNull();
    expect(await db.prepare(`SELECT stream_kind,source_type,source_id FROM pinoria_presence_projection_stream WHERE source_type='STUDENT_VISIT' AND source_id=? AND occurred_at=? ORDER BY sequence DESC LIMIT 1`).bind(learner.visit.id,closedAt).first()).toMatchObject({stream_kind:"RECONCILE_REQUIRED",source_type:"STUDENT_VISIT",source_id:learner.visit.id});
    const learnerPerson=await new PersonIdentityService(db).personForStudent(learnerId);
    expect(learnerPerson).not.toBeNull();
    const identity=await new PinoriaSelfService(db).forPerson(learnerPerson!.id);
    expect(identity).not.toBeNull();
    const retained=(await new PinoriaPresenceService(db).snapshot(centerId)).actors.find((actor)=>actor.pinoriaSelfId===identity!.id);
    expect(retained?.sources.some((source)=>source.sourceType==="TIMEKEEPING_SESSION"&&source.sourceId===staffSession)).toBe(true);
  });

  it("provisions identity and mirrors a post-migration legacy House-only learner write", async () => {
    const learnerId=createCanonicalId<"student_profile">(),characterId=createCanonicalId<"pinoria_character">(),visitId=createCanonicalId<"student_visit">(),eventId=createCanonicalId<"pinoria_house_event">(),at=now.toISOString();
    // PAP-2273 · Core migration verification and M3 handoff: isolate the runtime legacy-write compatibility contract after real-table service/CAS tests.
    await installPersonActorFixtureViews(db);
    await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version,fixture_person_linked) VALUES(?,'Legacy Bridge Learner',2012,'YEAR_ONLY','ACTIVE',?,?,1,0)`).bind(learnerId,at,at).run();
    await db.prepare(`INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE','PAP-1249-staff-presence-fixture',?,?,1)`).bind(learnerId,centerId,at,userId).run();
    expect(await db.prepare(`SELECT person_id FROM person_student_profile_links WHERE student_profile_id=?`).bind(learnerId).first()).toBeNull();
    const preset=await db.prepare(`SELECT id,config_json FROM pinoria_character_presets WHERE status='ACTIVE' ORDER BY sort_order,id LIMIT 1`).first<{id:string;config_json:string}>();
    expect(preset).not.toBeNull();
    await db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,pinoria_self_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,NULL,?,?,?,?,1)`).bind(characterId,learnerId,preset!.id,preset!.config_json,at,at).run();
    await db.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,recorded_by_user_id,check_in_reason,created_at,updated_at,version) VALUES(?,?,?,?,?,'legacy runtime bridge probe',?,?,1)`).bind(visitId,learnerId,centerId,at,userId,at,at).run();
    await db.prepare(`INSERT INTO pinoria_house_events(id,center_id,event_type,student_profile_id,visit_id,character_id,occurred_at,payload_json,created_at) VALUES(?,?,'ARRIVAL',?,?,?,?,json_object('displayName','Legacy Bridge Learner'),?)`).bind(eventId,centerId,learnerId,visitId,characterId,at,at).run();
    const identity=await db.prepare(`SELECT l.person_id,ps.id pinoria_self_id FROM person_student_profile_links l JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE l.student_profile_id=?`).bind(learnerId).first<{person_id:string;pinoria_self_id:string}>();
    expect(identity).not.toBeNull();
    expect(await db.prepare(`SELECT actor_type,source_type,source_id,pinoria_self_id FROM pinoria_presence_events WHERE id=?`).bind(eventId).first()).toMatchObject({actor_type:"LEARNER",source_type:"STUDENT_VISIT",source_id:visitId,pinoria_self_id:identity!.pinoria_self_id});
    expect(await db.prepare(`SELECT stream_kind,presence_event_id FROM pinoria_presence_projection_stream WHERE presence_event_id=?`).bind(eventId).first()).toMatchObject({stream_kind:"PRESENCE_EVENT",presence_event_id:eventId});
    expect(await db.prepare(`SELECT enabled FROM pinoria_presence_legacy_bridge WHERE singleton=1`).first<{enabled:number}>()).toEqual({enabled:1});
  });
});

function replay(keyNibble: string, fingerprintNibble: string) {
  return { idempotencyKeyHash: keyNibble.repeat(64), requestFingerprint: fingerprintNibble.repeat(64) };
}
function timekeeping(bridge: TimekeepingPresenceBridge = new PinoriaStaffTimekeepingPresenceBridge(db, () => now)) {
  return new WorkforceTimekeepingService(db, authorizer, new StaffMemberService(db), centerTime, () => now, bridge);
}
async function insertStaff(label: string): Promise<CanonicalId<"staff_member">> {
  const id = createCanonicalId<"staff_member">();
  const at = "2026-09-07T00:00:00.000Z";
  await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(id, label, at, at).run();
  return id;
}
async function activeAssignment(memberId: CanonicalId<"staff_member">, assignedByUserId: CanonicalId<"access_user"> = userId): Promise<ShiftAssignmentId> {
  const at = "2026-09-07T00:00:00.000Z";
  const templateId = createCanonicalId<"shift_template">();
  const offset = assignmentSlot++ * 2;
  const start = `${String(Math.floor(offset / 60)).padStart(2, "0")}:${String(offset % 60).padStart(2, "0")}`;
  const endOffset = offset + 1;
  const end = `${String(Math.floor(endOffset / 60)).padStart(2, "0")}:${String(endOffset % 60).padStart(2, "0")}`;
  await db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'Presence',?,?,'ACTIVE',?,?)`).bind(templateId, centerId, `PRES-${templateId.slice(-8)}`, start, end, at, at).run();
  const id = createCanonicalId<"shift_assignment">();
  const workDate = await workDateForNow();
  await db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`).bind(id, memberId, centerId, workDate, templateId, `${workDate}T${start}`, `${workDate}T${end}`, JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:templateId}), assignedByUserId, at, assignedByUserId, at, at, at).run();
  return id;
}
async function workDateForNow(): Promise<string> {
  const center = await centerTime.getCenterTimeContext(centerId);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: center!.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
