import "./helpers/enable-legacy-person-actor-fixture-views";
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { PinoriaHouseService } from "../src/modules/pinoria/application/pinoria-house-service";
import { PinoriaPresenceService } from "../src/modules/pinoria/application/pinoria-presence-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const at = "2026-10-17T03:00:00.000Z";
const context = createRequestContext("development");
let centerId: CanonicalId<"center">;
let actorUserId: CanonicalId<"access_user">;

beforeAll(async () => {
  centerId = (await ensureInitialCenter(new D1CenterRepository(db))).id;
  actorUserId = (await ensureFounderBootstrap(db, context, "pap663-founder@pino.invalid")).founderUserId;
});

describe("PAP-663 Pinoria learner experience projection", () => {
  it("projects canonical path, room, companion and resource context for an active learner", async () => {
    const learnerId = await insertLearner("PAP663 Context Learner");
    const path = await db.prepare(`SELECT id,code,display_name FROM path_programs WHERE code='artchitect'`).first<{id:string;code:string;display_name:string}>();
    expect(path).not.toBeNull();
    const spaceId = createCanonicalId<"learning_space">();
    const classId = createCanonicalId<"running_class">();
    await insertClass(spaceId, classId, path!.id, "pap663-art-room", "PAP663 Art Room", "PAP663 Art Cohort");
    await activateSubscriptionAndEnrollment(learnerId, path!.id, classId);

    const house = new PinoriaHouseService(db, () => new Date(at));
    const arrived = await house.checkIn(context, {
      studentProfileId: learnerId,
      centerId,
      presetId: null,
      checkedInAt: at,
      actorUserId,
      idempotencyKeyHash: "1".repeat(64),
      requestFingerprint: "2".repeat(64),
    });
    await addResources(learnerId, 11, 4);
    const companion = await addCompanion(learnerId, arrived.visit.id);

    const actor = (await new PinoriaPresenceService(db).snapshot(centerId)).actors.find((item) => item.sources.some((source) => source.sourceId === arrived.visit.id));
    expect(actor?.experience).toEqual({
      schemaVersion: 1,
      studentProfileId: learnerId,
      path: { id: path!.id, code: "artchitect", displayName: path!.display_name },
      runningClass: { id: classId, operationalName: "PAP663 Art Cohort" },
      learningSpace: { id: spaceId, code: "pap663-art-room", displayName: "PAP663 Art Room" },
      companion: {
        id: companion.companionId,
        species: {
          id: companion.speciesId,
          key: companion.speciesKey,
          displayName: "PAP663 Mori",
          assetKey: "companions/pap663-mori.webp",
          presentationProfileKey: "pap663-mori",
        },
        materializationLevel: 1,
        state: "GROWING",
        stageFeedCount: 0,
      },
      resources: { plsBalance: 11, fruitBalance: 4 },
    });
  });

  it("keeps Path truth but omits ambiguous Running Class and Learning Space", async () => {
    const learnerId = await insertLearner("PAP663 Ambiguous Learner");
    const path = await db.prepare(`SELECT id FROM path_programs WHERE code='pianohouse'`).first<{id:string}>();
    expect(path).not.toBeNull();
    const spaceA = createCanonicalId<"learning_space">(), classA = createCanonicalId<"running_class">();
    const spaceB = createCanonicalId<"learning_space">(), classB = createCanonicalId<"running_class">();
    await insertClass(spaceA, classA, path!.id, `pap663-piano-a-${learnerId.slice(-4)}`, "Piano A", "Piano A");
    await insertClass(spaceB, classB, path!.id, `pap663-piano-b-${learnerId.slice(-4)}`, "Piano B", "Piano B");
    const subscriptionId = await activateSubscriptionAndEnrollment(learnerId, path!.id, classA);
    await insertEnrollment(subscriptionId, classB);
    const arrived = await new PinoriaHouseService(db, () => new Date(at)).checkIn(context, {
      studentProfileId: learnerId,
      centerId,
      presetId: null,
      checkedInAt: at,
      actorUserId,
      idempotencyKeyHash: "3".repeat(64),
      requestFingerprint: "4".repeat(64),
    });
    const experience = (await new PinoriaPresenceService(db).snapshot(centerId)).actors.find((item) => item.sources.some((source) => source.sourceId === arrived.visit.id))?.experience;
    expect(experience?.path?.id).toBe(path!.id);
    expect(experience?.runningClass).toBeNull();
    expect(experience?.learningSpace).toBeNull();
    expect(experience?.companion).toBeNull();
    expect(experience?.resources).toEqual({ plsBalance: 0, fruitBalance: 0 });
  });
});

async function insertLearner(displayName: string): Promise<CanonicalId<"student_profile">> {
  const id = createCanonicalId<"student_profile">();
  await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(id, displayName, at, at).run();
  return id;
}

async function insertClass(spaceId: CanonicalId<"learning_space">, classId: CanonicalId<"running_class">, pathId: string, code: string, spaceName: string, className: string) {
  await db.batch([
    db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,10,12,'ACTIVE',1,?,?)`).bind(spaceId, centerId, code, spaceName, at, at),
    db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,6,'09:00','10:30','FIXED_COHORT',NULL,10,12,'ACTIVE',1,?,?)`).bind(classId, centerId, pathId, spaceId, className, at, at),
  ]);
}

async function activateSubscriptionAndEnrollment(studentProfileId: CanonicalId<"student_profile">, pathId: string, runningClassId: CanonicalId<"running_class">): Promise<CanonicalId<"subscription">> {
  const subscriptionId = createCanonicalId<"subscription">();
  const movementId = createCanonicalId<"service_unit_movement">();
  await db.prepare(`INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,'DRAFT',?,2,?,?,1)`).bind(subscriptionId, studentProfileId, pathId, "2026-10-01", at, at).run();
  await db.prepare(`INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,created_at) VALUES(?,?,'PURCHASED',24,?)`).bind(movementId, subscriptionId, at).run();
  await db.prepare(`UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=version+1 WHERE id=?`).bind(at, at, subscriptionId).run();
  await insertEnrollment(subscriptionId, runningClassId);
  return subscriptionId;
}

async function insertEnrollment(subscriptionId: CanonicalId<"subscription">, runningClassId: CanonicalId<"running_class">) {
  const enrollmentId = createCanonicalId<"enrollment">();
  const seatKey = createCanonicalId();
  await db.prepare(`INSERT INTO enrollments(id,subscription_id,running_class_id,effective_from_local_date,effective_until_exclusive_local_date,planned_entry_local_time,planned_duration_minutes,predecessor_enrollment_id,seat_continuity_key,transition_kind,created_at,updated_at,version) VALUES(?,?,?, ?,NULL,NULL,NULL,NULL,?,NULL,?,?,1)`).bind(enrollmentId, subscriptionId, runningClassId, "2026-10-01", seatKey, at, at).run();
}

async function addResources(studentProfileId: CanonicalId<"student_profile">, pls: number, fruit: number) {
  const receiptId = createCanonicalId<"pinoria_pls_ledger">();
  await db.batch([
    db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,'pinoria.pls.toppi_practice.v1',?,?,?,json_object('ledgerId',?,'studentProfileId',?,'rewardCode','PLS','amount',?,'balanceAfter',?,'sourceReceiptId','pap663','sourceLearnerRef','pap663','earnedAt',?),?)`).bind(receiptId, "5".repeat(64), "6".repeat(64), studentProfileId, receiptId, studentProfileId, pls, pls, at, at),
    db.prepare(`INSERT INTO pinoria_resource_wallets(student_profile_id,resource_type,balance,version,last_mutation_id,created_at,updated_at) VALUES(?,'FRUIT',?,1,NULL,?,?)`).bind(studentProfileId, fruit, at, at),
  ]);
}

async function addCompanion(studentProfileId: CanonicalId<"student_profile">, visitId: CanonicalId<"student_visit">) {
  const speciesId = createCanonicalId<"pinoria_companion_species">();
  const speciesKey = `pap663-mori-${studentProfileId.slice(-6)}`;
  const eggId = createCanonicalId<"pinoria_companion_egg">();
  const companionId = createCanonicalId<"pinoria_companion">();
  await db.batch([
    db.prepare(`INSERT INTO pinoria_companion_species(id,species_key,display_name,egg_asset_key,companion_asset_key,sigil_asset_key,presentation_profile_key,metadata_json,status,created_at,updated_at,version) VALUES(?,?,'PAP663 Mori','eggs/pap663-mori.webp','companions/pap663-mori.webp',NULL,'pap663-mori','{}','ACTIVE',?,?,1)`).bind(speciesId, speciesKey, at, at),
    db.prepare(`INSERT INTO pinoria_companion_eggs(id,student_profile_id,species_id,status,granted_at,ready_at,hatched_at,hatch_visit_id,source_key,version) VALUES(?,?,?,'HATCHED',?,?,?,?,? ,1)`).bind(eggId, studentProfileId, speciesId, at, at, at, visitId, `pap663-${studentProfileId.slice(-6)}`),
    db.prepare(`INSERT INTO pinoria_companions(id,student_profile_id,species_id,hatched_from_egg_id,acquired_at,status) VALUES(?,?,?,?,?,'ACTIVE')`).bind(companionId, studentProfileId, speciesId, eggId, at),
    db.prepare(`INSERT INTO pinoria_companion_progression(companion_id,materialization_level,state,stage_feed_count,readiness_rule_key,updated_at,version) VALUES(?,1,'GROWING',0,NULL,?,1)`).bind(companionId, at),
  ]);
  return { speciesId, speciesKey, companionId };
}