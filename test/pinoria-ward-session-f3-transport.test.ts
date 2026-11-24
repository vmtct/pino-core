import "./helpers/enable-legacy-person-actor-fixture-views";
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { PinoriaHouseService } from "../src/modules/pinoria/application/pinoria-house-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeTosLearningAsPrincipal, type TosLearningRequest } from "../src/transport/tos/tos-transport";

const db = env.DB;
const at = "2026-09-05T10:00:00.000Z";
let access: AccessService;
let founder: AccessPrincipal;
let centerId: CanonicalId<"center">;
let studentProfileId: CanonicalId<"student_profile">;
let visitId: CanonicalId<"student_visit">;
let operator: Awaited<ReturnType<typeof staffUser>>;
const variantIds = [
  createCanonicalId<"pinoria_wearable_variant">(),
  createCanonicalId<"pinoria_wearable_variant">(),
  createCanonicalId<"pinoria_wearable_variant">(),
] as const;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "ward-f3-transport-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: "founder", email: bootstrap.normalizedEmail };
  centerId = createCanonicalId<"center">();
  studentProfileId = createCanonicalId<"student_profile">();
  visitId = createCanonicalId<"student_visit">();
  const characterId = createCanonicalId<"pinoria_character">();
  await db.batch([
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'ward-f3-transport','Ward F3 Transport','Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId, at, at),
    db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Ward F3 Transport Learner',2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(studentProfileId, at, at),
    db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,'019c0000-0001-7000-8000-000000000001',?,?,?,1)`).bind(characterId, studentProfileId, JSON.stringify({ hair: "hair", face: "face", outfit: "outfit" }), at, at),
    db.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(visitId, studentProfileId, centerId, at, at, at),
    ...seedVariant(variantIds[0], "ward-f3-transport-head", "HEADWEAR"),
    ...seedVariant(variantIds[1], "ward-f3-transport-face", "FACE"),
    ...seedVariant(variantIds[2], "ward-f3-transport-outfit", "OUTFIT"),
  ]);
  operator = await staffUser("ward-f3-session", ["pinoria.wardrobe.view", "pinoria.wardrobe.grant", "pinoria.wardrobe.manage"], centerId);
  for (const variantId of variantIds) {
    const response = await call(operator, { method: "POST", path: "pinoria/wardrobe/grants", idempotencyKey: `ward-f3-grant-${variantId}`, body: { centerId, studentProfileId, variantId, provenance: "STAFF_GRANT", sourceReference: `ward-f3-transport-${variantId}` } });
    expect(response.status).toBe(201);
  }
});

describe.sequential("PNR-WARD/F3 TOS transport", () => {
  it("opens and resumes the exact visit-bound three-choice set", async () => {
    const opened = await call(operator, { method: "POST", path: "pinoria/wardrobe/session/open", idempotencyKey: "ward-f3-open", body: { centerId, studentProfileId } });
    expect(opened.status).toBe(201);
    const projection = data<{ id: string; visitId: string; status: string; candidates: Array<{ id: string; render: { assetKey: string | null } }> }>(opened);
    expect(projection.visitId).toBe(visitId);
    expect(projection.status).toBe("OPEN");
    expect(projection.candidates).toHaveLength(3);
    expect(new Set(projection.candidates.map((candidate) => candidate.id))).toEqual(new Set(variantIds));
    expect(projection.candidates.every((candidate) => candidate.render.assetKey)).toBe(true);

    const resumed = await call(operator, { method: "GET", path: "pinoria/wardrobe/session", body: { centerId, studentProfileId } });
    expect(resumed.status).toBe(200);
    expect(data<{ id: string; candidates: Array<{ id: string }> }>(resumed)).toMatchObject({ id: projection.id, candidates: projection.candidates.map(({ id }) => ({ id })) });
  });

  it("confirms through the existing Wardrobe manage permission and TV sees the same persisted state", async () => {
    const current = data<{ id: string; candidates: Array<{ id: string; slot: string }> }>(await call(operator, { method: "GET", path: "pinoria/wardrobe/session", body: { centerId, studentProfileId } }));
    const selected = current.candidates[1]!;
    const response = await call(operator, { method: "POST", path: "pinoria/wardrobe/session/select", idempotencyKey: "ward-f3-select", body: { centerId, studentProfileId, candidateSetId: current.id, variantId: selected.id } });
    expect(response.status).toBe(200);
    expect(data<{ session: { status: string; selectedVariantId: string }; loadout: { version: number; slots: Record<string, string | null> } }>(response)).toMatchObject({ session: { status: "SELECTED", selectedVariantId: selected.id }, loadout: { version: 1, slots: { [selected.slot]: selected.id } } });

    const snapshot = await new PinoriaHouseService(db).snapshot(centerId);
    const learner = snapshot.learners.find((item) => item.studentProfileId === studentProfileId);
    expect(learner?.wardSession).toMatchObject({ id: current.id, status: "SELECTED", selectedVariantId: selected.id });
    expect(learner?.wardSession?.candidates.map((candidate) => candidate.id)).toEqual(current.candidates.map((candidate) => candidate.id));
  });

  it("fails closed when staff lacks Wardrobe manage", async () => {
    const denied = await staffUser("ward-f3-read-only", ["pinoria.wardrobe.view"], centerId);
    const response = await call(denied, { method: "POST", path: "pinoria/wardrobe/session/open", idempotencyKey: "ward-f3-denied", body: { centerId, studentProfileId } });
    expect(response).toMatchObject({ status: 403, body: { error: { code: "ACCESS_PERMISSION_DENIED" } } });
  });
});

function seedVariant(variantId: CanonicalId<"pinoria_wearable_variant">, key: string, slot: "FACE" | "HEADWEAR" | "OUTFIT") {
  const wearableId = createCanonicalId<"pinoria_wearable_item">();
  return [
    db.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,slot,rarity,set_id,status,created_at,updated_at,version) VALUES(?,?,?,?, 'COMMON',NULL,'ACTIVE',?,?,1)`).bind(wearableId, key, key, slot, at, at),
    db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,render_mode,asset_key,poster_asset_key,render_metadata_json) VALUES(?,?,?,?,'ACTIVE',?,?,?,'LAYER',?,NULL,'{}')`).bind(variantId, wearableId, `${key}-v1`, `${key} v1`, at, at, JSON.stringify({ wardrobeMvpGrantable: true }), `pinoria/ward/test/${key}.webp`),
  ];
}

async function staffUser(prefix: string, permissionKeys: string[], scopeId: CanonicalId<"center">) {
  const staffId = createCanonicalId<"staff_member">(), userId = createCanonicalId<"access_user">(), email = `${prefix}-${userId.slice(-8)}@pino.invalid`;
  await db.batch([
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(staffId, prefix, email, at, at),
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffId, at, at),
  ]);
  const roleId = await access.createRole(createRequestContext("development"), founder, { roleKey: `${prefix}-${userId.slice(-8)}`, displayName: prefix, permissionKeys });
  await access.assignRole(createRequestContext("development"), founder, { userId, roleId, scopeType: "CENTER", scopeId });
  return { principal: { userId, staffMemberId: staffId, externalProvider: "local_password", externalSubject: `local-password:${userId}`, email } satisfies AccessPrincipal };
}

async function call(user: Awaited<ReturnType<typeof staffUser>>, request: TosLearningRequest) { return executeTosLearningAsPrincipal(env, request, user.principal); }
function data<T>(response: Awaited<ReturnType<typeof executeTosLearningAsPrincipal>>): T { return (response.body as { data: T }).data; }
