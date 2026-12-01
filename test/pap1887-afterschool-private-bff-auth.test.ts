// PAP-1887 — Afterschool Secure PIN Session (Epic PAP-1832 PNR-IDENTITY).
// Workerd/D1 local QA fixtures only; Core HTTP route must stay unavailable.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ParentPinService } from "../src/modules/identity/application/parent-pin-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { PersonIdentityService } from "../src/modules/identity/application/person-identity-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { PinoriaSelfService } from "../src/modules/pinoria/application/pinoria-self-service";
import { PinoriaWorldService } from "../src/modules/pinoria/application/pinoria-world-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { route } from "../src/transport/http/router";
import { executeAfterschoolPrivateAuthRequest } from "../src/transport/member/afterschool-private-auth-transport";
import { executePrivatePortfolioRequest } from "../src/transport/member/private-portfolio-transport";

const PEPPER = "pap1887-s2-test-only-pin-pepper-material-32bytes";
const KEY = "pap1887-s2-local-only-private-service-binding-secret";
const AT = "2026-08-25T00:00:00.000Z";
const db = env.DB;
let nextPhone = 60000000;

function authorizedEnv() {
  return {
    ...env, APP_ENV: "development" as const, PARENT_PIN_PEPPER: PEPPER,
    AFTERSCHOOL_PIN_BFF_ENABLED: "true" as const,
    AFTERSCHOOL_PIN_BFF_SERVICE_KEY: KEY,
  };
}
function request(path: string, method: string, body?: unknown, bearer?: string) {
  return new Request("https://core.test" + path, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(bearer ? { authorization: "Bearer " + bearer } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
function staffContext() {
  return {
    ...createRequestContext("development"),
    actor: {
      actorType: "user" as const,
      actorId: createCanonicalId<"access_user">(),
      subject: "pap1887-private-qa",
      email: "pap1887-private-qa@pino.invalid",
    },
  };
}
async function fixture() {
  let now = AT;
  const clock = () => new Date(now);
  const phone = "+849" + String(nextPhone++).padStart(8, "0");
  const record = await new ParentUserService(db, clock).create(createRequestContext("development"), {
    displayName: "PAP1887 S2 QA", contacts: [{ identifierType: "PHONE", value: phone, isPrimary: true }],
  });
  const legacy = new ParentPinService(db, PEPPER, clock);
  const issued = await legacy.issueInitialParentPin(staffContext(), record.id, AT);
  return { phone, record, issued, legacy, clock, setNow(value: string) { now = value; } };
}
async function call(
  f: { clock: () => Date },
  r: Request,
  key = KEY,
  envOverride: Parameters<typeof executeAfterschoolPrivateAuthRequest>[0] = authorizedEnv(),
) {
  return executeAfterschoolPrivateAuthRequest(envOverride, r, key, f.clock);
}
async function data<T>(response: Response): Promise<T> {
  expect(response.status).toBe(200);
  return (await response.json<{ data: T }>()).data;
}

describe("PAP-1887 S2 private Worker BFF PIN ingress", () => {
  it("fails closed when feature disabled, absent capability, wrong capability or production", async () => {
    const f = { clock: () => new Date(AT) };
    const r = () => request("/private/afterschool/pin/login", "POST", {
      identifierType: "PHONE", identifierValue: "+84912345678", pin: "123456",
    });
    expect((await executeAfterschoolPrivateAuthRequest({ ...env, APP_ENV: "staging" }, r(), KEY, f.clock)).status).toBe(503);
    expect((await call(f, r(), "incorrect-key-of-same-length-00000000000000")).status).toBe(401);
    expect((await call(f, r(), "")).status).toBe(401);
    expect((await executeAfterschoolPrivateAuthRequest({
      ...authorizedEnv(), APP_ENV: "production",
    }, r(), KEY, f.clock)).status).toBe(503);
  });

  it("rejects unapproved child routes, private path variations, wrong methods and query strings", async () => {
    const f = { clock: () => new Date(AT) };
    for (const [path, method] of [
      ["/private/afterschool/students/child", "GET"],
      ["/private/afterschool/pin/login", "GET"],
      ["/private/afterschool/session?includeStudents=true", "GET"],
      ["/private/afterschool/session/logout", "GET"],
      ["/v1/member/students", "GET"],
    ] as const) expect((await call(f, request(path, method))).status).toBe(404);
  });

  it("first PIN login requires change, then persists 30d and expires bearer exactly on deadline", async () => {
    const f = await fixture();
    const temporary = await data<{ authState: string; token: string; expiresAt: string }>(
      await call(f, request("/private/afterschool/pin/login", "POST", {
        identifierType: "PHONE", identifierValue: f.phone, pin: f.issued.temporaryPin,
      })),
    );
    expect(temporary).toMatchObject({ authState: "PIN_CHANGE_REQUIRED", expiresAt: "2026-08-25T00:15:00.000Z" });
    expect((await call(f, request("/private/afterschool/session", "GET", undefined, temporary.token))).status).toBe(401);
    const changed = await data<{ authState: string; token: string; expiresAt: string }>(
      await call(f, request("/private/afterschool/pin/change", "POST", { newPin: "486293" }, temporary.token)),
    );
    expect(changed).toMatchObject({ authState: "AUTHENTICATED", expiresAt: "2026-09-24T00:00:00.000Z" });
    const persisted = await db.prepare("SELECT expires_at FROM parent_auth_sessions WHERE parent_user_id=? ORDER BY issued_at DESC LIMIT 1")
      .bind(f.record.id).first<{ expires_at: string }>();
    expect(persisted?.expires_at).toBe(changed.expiresAt);
    const session = await data<{ parent: { id: string }; session: { expiresAt: string } }>(
      await call(f, request("/private/afterschool/session", "GET", undefined, changed.token)),
    );
    expect(session.parent.id).toBe(f.record.id);
    expect(session.session.expiresAt).toBe(changed.expiresAt);
    f.setNow("2026-09-23T23:59:59.999Z");
    expect((await call(f, request("/private/afterschool/session", "GET", undefined, changed.token))).status).toBe(200);
    f.setNow("2026-09-24T00:00:00.000Z");
    expect((await call(f, request("/private/afterschool/session", "GET", undefined, changed.token))).status).toBe(401);
  });

  it("lists current Guardian and same-Person Students in active Centers after PIN replacement", async () => {
    const f = await fixture();
    const path = "/private/afterschool/students";
    const read = (token?: string) => call(f, request(path, "GET", undefined, token));
    expect((await read()).status).toBe(401);
    const temporary = await data<{ token: string }>(await call(f, request(
      "/private/afterschool/pin/login", "POST",
      { identifierType: "PHONE", identifierValue: f.phone, pin: f.issued.temporaryPin },
    )));
    expect((await read(temporary.token)).status).toBe(401);
    const session = await data<{ token: string }>(await call(f, request(
      "/private/afterschool/pin/change", "POST", { newPin: "486293" }, temporary.token,
    )));
    const centerId = createCanonicalId<"center">();
    const student = await new StudentProfileService(db).create(staffContext(), {
      displayName: "Guardian QA Student", birthYear: 2018,
      birthMonth: null, birthDay: null, birthPrecision: "YEAR_ONLY",
    });
    const parentPerson = await db.prepare("SELECT person_id FROM parent_user_identity_view WHERE id=?")
      .bind(f.record.id).first<{ person_id: string | null }>();
    expect(parentPerson?.person_id).toBeTruthy();
    const personStudentId = createCanonicalId<"student_profile">();
    const guardianId = createCanonicalId<"guardian_relationship">();
    const personStudentGuardianId = createCanonicalId<"guardian_relationship">();
    await db.batch([
      db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
        .bind(centerId, centerId, "Guardian QA Center", AT, AT),
      db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE',?,?)")
        .bind(student.id, centerId, "PAP-1887 QA", AT),
      db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',0,'ACTIVE',?,?,?,1)")
        .bind(guardianId, student.id, f.record.id, AT, AT, AT),
      db.prepare("INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES(?,'ACTIVE',NULL,?,?,1)")
        .bind(personStudentId, AT, AT),
      db.prepare("INSERT INTO person_student_profile_explicit_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)")
        .bind(personStudentId, parentPerson!.person_id, AT),
      db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE',?,?)")
        .bind(personStudentId, centerId, "PAP-1887 same-Person QA", AT),
      db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',0,'ACTIVE',?,?,?,1)")
        .bind(personStudentGuardianId, personStudentId, f.record.id, AT, AT, AT),
    ]);
    const personStudent = { id: personStudentId, displayName: "PAP1887 S2 QA" };
    expect(await data(await read(session.token))).toEqual([
      {
        id: student.id,
        displayName: "Guardian QA Student",
        centers: [{ id: centerId, displayName: "Guardian QA Center" }],
      },
      {
        id: personStudent.id,
        displayName: personStudent.displayName,
        centers: [{ id: centerId, displayName: "Guardian QA Center" }],
      },
    ]);
    const ownProfile = await call(f, request("/private/afterschool/own-profile", "GET", undefined, session.token), KEY,
      { ...authorizedEnv(), AFTERSCHOOL_OWN_PROFILE_READ_ENABLED: "true" });
    expect(await data(ownProfile)).toEqual({ displayName: "PAP1887 S2 QA", code: null });
    const pinoriaPath = "/private/afterschool/pinoria/" + student.id;
    const pinoriaEnv = { ...authorizedEnv(), AFTERSCHOOL_PINORIA_READ_ENABLED: "true" as const };
    const pinoriaRead = (path: string, method = "GET", bearer = session.token) =>
      call(f, request(path, method, undefined, bearer), KEY, pinoriaEnv);
    expect((await call(f, request(pinoriaPath, "GET", undefined, session.token))).status).toBe(404);
    expect((await pinoriaRead(pinoriaPath, "GET", temporary.token)).status).toBe(401);
    expect((await pinoriaRead(pinoriaPath, "POST")).status).toBe(404);
    expect((await pinoriaRead(pinoriaPath + "?program=MYTIME")).status).toBe(404);
    expect((await pinoriaRead("/private/afterschool/pinoria/" + createCanonicalId<"student_profile">())).status).toBe(404);
    const pinoria = await pinoriaRead(pinoriaPath);
    expect(pinoria.headers.get("cache-control")).toBe("no-store");
    expect(await data(pinoria)).toEqual({ avatar: null, wardrobe: [] });

    const actor = staffContext();
    const actorId = actor.actor.actorId;
    await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)")
      .bind(actorId, AT, AT).run();
    const link = await new PersonIdentityService(db, f.clock).studentLink(student.id);
    if (!link) throw new Error("Expected canonical student Person");
    const self = await new PinoriaSelfService(db, f.clock).createForPerson(actor, link.personId, actorId);
    const itemId = createCanonicalId<"pinoria_item">();
    const checksum = "a".repeat(64);
    const itemAsset = "pinoria/item/uploads/" + checksum + ".png";
    await db.batch([
      db.prepare("INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,rotation_degrees,revision,created_by_user_id,created_at,updated_at,published_at,starter_eligible) VALUES(?,?,?,'WEARABLE','HAIR','PUBLISHED',?,'image/png',10,?,0,0,1,0,1,?,?,?,?,0)")
        .bind(itemId, "pap2459-qa-hair", "QA Hair", itemAsset, checksum, actorId, AT, AT, AT),
      db.prepare("INSERT INTO pinoria_self_item_ownership(self_id,item_id,status,revision,provenance,last_actor_user_id,last_reason,first_granted_at,updated_at) VALUES(?,?,'ACTIVE',1,'BO_MANUAL',?,'fixture',?,?)")
        .bind(self.id, itemId, actorId, AT, AT),
    ]);
    const worldService = new PinoriaWorldService(db, f.clock);
    const world = await worldService.createWorld(actor, actorId, { key: "pap2459-qa-world", displayName: "QA World", worldType: "CORE" });
    const worldAsset = "pinoria/world/uploads/" + checksum + ".png";
    const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 0, 0);
    const itemMetadata = { httpMetadata: { contentType: "image/png" },
      customMetadata: { source: "PNR-ITEM/V1", contentSha256: checksum } };
    await env.MEDIA.put(itemAsset, png, itemMetadata);
    await env.MEDIA.put(worldAsset, png, { httpMetadata: { contentType: "image/png" },
      customMetadata: { source: "PNR-WORLD/V1", contentSha256: checksum } });
    const scene = await worldService.createScene(actor, world.id, { expectedWorldVersion: world.version, key: "visible",
      displayName: "Visible Scene", canvasWidth: 900, canvasHeight: 1600, baseAssetKey: worldAsset });
    const currentWorld = (await worldService.catalog()).worlds.find((candidate) => candidate.id === world.id);
    if (!currentWorld) throw new Error("Expected current World draft");
    await worldService.activateWorld(actor, world.id, currentWorld.version, env.MEDIA);
    const instance = await worldService.grantWorld(actor, actorId, student.id, world.id);
    await worldService.setSceneAccess(actor, actorId, instance.id, scene.id, true);
    await worldService.setLive(actor, actorId, instance.id);
    expect(await data(await pinoriaRead(pinoriaPath))).toEqual({
      avatar: { displayName: "QA World", scenes: [{ id: scene.id, displayName: "Visible Scene" }] },
      wardrobe: [{ id: itemId, displayName: "QA Hair", slot: "HAIR" }],
    });
    const scenePath = pinoriaPath + "/scene/" + scene.id;
    const itemPath = pinoriaPath + "/item/" + itemId;
    for (const path of [scenePath, itemPath]) {
      const image = await pinoriaRead(path);
      expect(image.status).toBe(200);
      expect(image.headers.get("content-type")).toBe("image/png");
      expect(image.headers.get("cache-control")).toBe("no-store");
      expect(new Uint8Array(await image.arrayBuffer())).toEqual(png);
    }
    await env.MEDIA.put(itemAsset, png, { ...itemMetadata,
      customMetadata: { ...itemMetadata.customMetadata, contentSha256: "b".repeat(64) } });
    expect((await pinoriaRead(itemPath)).status).toBe(404);
    await env.MEDIA.put(itemAsset, png, itemMetadata);
    expect((await pinoriaRead(pinoriaPath + "/item/" + scene.id)).status).toBe(404);
    expect((await pinoriaRead(scenePath + "?key=other")).status).toBe(404);
    const deniedImage = await pinoriaRead(itemPath, "GET", temporary.token);
    expect(deniedImage.status).toBe(401);
    expect(deniedImage.headers.get("cache-control")).toBe("no-store");
    await db.prepare("UPDATE pinoria_items SET status='UNPUBLISHED',published_at=NULL,unpublished_at=? WHERE id=?")
      .bind(AT, itemId).run();
    expect((await pinoriaRead(itemPath)).status).toBe(404);
    await db.prepare("UPDATE pinoria_items SET status='PUBLISHED',published_at=?,unpublished_at=NULL WHERE id=?")
      .bind(AT, itemId).run();
    expect((await pinoriaRead(itemPath)).status).toBe(200);
    await worldService.setSceneAccess(actor, actorId, instance.id, scene.id, false);
    expect((await pinoriaRead(scenePath)).status).toBe(404);
    await db.prepare("DELETE FROM student_center_affiliations WHERE student_profile_id=?").bind(student.id).run();
    expect(await data(await read(session.token))).toEqual([{
      id: personStudentId,
      displayName: personStudent.displayName,
      centers: [{ id: centerId, displayName: "Guardian QA Center" }],
    }]);
    await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE',?,?)")
      .bind(student.id, centerId, "PAP-1887 QA", AT).run();
    expect((await pinoriaRead(pinoriaPath)).status).toBe(200);
    const revokedAt = "2026-08-25T00:01:00.000Z";
    f.setNow(revokedAt);
    await db.prepare("UPDATE guardian_relationships SET effective_until_exclusive=? WHERE id IN (?,?)")

      .bind(revokedAt, guardianId, personStudentGuardianId).run();
    expect((await pinoriaRead(pinoriaPath)).status).toBe(404);
    expect((await pinoriaRead(itemPath)).status).toBe(404);
    expect(await data(await read(session.token))).toEqual([{
      id: personStudentId,
      displayName: personStudent.displayName,
      centers: [{ id: centerId, displayName: "Guardian QA Center" }],
    }]);
  });

  it("PAP-2459 reads only the own Person through a default-off private operation", async () => {
    const f = await fixture();
    const path = "/private/afterschool/own-profile";
    const profileEnv = { ...authorizedEnv(), AFTERSCHOOL_OWN_PROFILE_READ_ENABLED: "true" as const };
    const read = (token?: string, target = path, method = "GET", key = KEY, config: Parameters<typeof executeAfterschoolPrivateAuthRequest>[0] = profileEnv) =>
      call(f, request(target, method, undefined, token), key, config);
    const denied = await read();
    expect(denied.status).toBe(401);
    expect(denied.headers.get("cache-control")).toBe("no-store");
    const temporary = await data<{ token: string }>(await call(f, request(
      "/private/afterschool/pin/login", "POST",
      { identifierType: "PHONE", identifierValue: f.phone, pin: f.issued.temporaryPin },
    )));
    expect((await read(temporary.token)).status).toBe(401);
    const session = await data<{ token: string }>(await call(f, request(
      "/private/afterschool/pin/change", "POST", { newPin: "486293" }, temporary.token,
    )));
    const response = await read(session.token);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await data(response)).toEqual({ displayName: "PAP1887 S2 QA", code: null });
    expect((await call(f, request(path, "GET", undefined, session.token))).status).toBe(404);
    expect((await read(session.token, path, "GET", KEY, { ...profileEnv, AFTERSCHOOL_OWN_PROFILE_READ_ENABLED: "TRUE" })).status).toBe(404);
    expect((await read(session.token, path, "GET", KEY, { ...profileEnv, AFTERSCHOOL_OWN_PROFILE_READ_ENABLED: "false" })).status).toBe(404);
    expect((await read(session.token, path, "GET", "")).status).toBe(401);
    expect((await read(session.token, path, "GET", KEY, { ...profileEnv, APP_ENV: "production" })).status).toBe(503);
    for (const target of [path + "?", path + "?personId=" + createCanonicalId(), path + "/" + createCanonicalId(), "/v1/member/own-profile"]) {
      expect((await read(session.token, target)).status).toBe(404);
    }
    expect((await read(session.token, path, "POST")).status).toBe(404);
    for (const target of [path, "/v1/member/own-profile"]) {
      await expect(route(request(target, "GET", undefined, session.token), profileEnv, createRequestContext("development"))).rejects.toMatchObject({ httpStatus: 404 });
    }
    f.setNow("2026-09-24T00:00:00.000Z");
    expect((await read(session.token)).status).toBe(401);
    f.setNow(AT);
    const logout = request("/private/afterschool/session/logout", "POST", undefined, session.token);
    logout.headers.set("Idempotency-Key", createCanonicalId());
    expect(await data(await call(f, logout))).toEqual({ revoked: true });
    expect((await read(session.token)).status).toBe(401);
  });

  it("rejects legacy 90d bearer from the private session boundary", async () => {
    const f = await fixture();
    const temp = await f.legacy.login(staffContext(), {
      identifierType: "PHONE", identifierValue: f.phone, pin: f.issued.temporaryPin, effectiveAt: AT,
    });
    expect(temp.authState).toBe("PIN_CHANGE_REQUIRED");
    if (temp.authState !== "PIN_CHANGE_REQUIRED") throw new Error("Required restricted PIN");
    const legacy = await f.legacy.changePin(staffContext(), temp.token, "957318", AT);
    expect(legacy.expiresAt).toBe("2026-11-23T00:00:00.000Z");
    expect((await call(f, request("/private/afterschool/session", "GET", undefined, legacy.token))).status).toBe(401);
    expect((await call(f, request("/private/afterschool/own-profile", "GET", undefined, legacy.token), KEY,
      { ...authorizedEnv(), AFTERSCHOOL_OWN_PROFILE_READ_ENABLED: "true" })).status).toBe(401);
  });

  it("default Core public fetch never routes to this private BFF entrypoint", async () => {
    await expect(route(
      request("/private/afterschool/pin/login", "POST", {
        identifierType: "PHONE", identifierValue: "+84912345678", pin: "123456",
      }), authorizedEnv(), createRequestContext("development"),
    )).rejects.toMatchObject({ httpStatus: 404 });
  });
});

describe("PAP-2432 independent Portfolio admission with authentic PIN sessions",()=>{
  const portfolioKey="pap2432-local-only-independent-portfolio-reader-key";
  const paths=["/private/afterschool/portfolio/list?program=MYTIME&limit=10","/private/afterschool/portfolio/detail?program=MYTIME&postId=019b0000-0000-7000-8000-000000000001","/private/afterschool/portfolio/media?program=MYTIME&postId=019b0000-0000-7000-8000-000000000001&attachmentId=019b0000-0000-7000-8000-000000000002&editorialVersion=2","/private/afterschool/portfolio/subjects"];
  it("rejects restricted, expired and revoked sessions and never mounts public fetch",async()=>{
    const f=await fixture();
    const temporary=await data<{token:string}>(await call(f,request("/private/afterschool/pin/login","POST",{identifierType:"PHONE",identifierValue:f.phone,pin:f.issued.temporaryPin})));
    const readerEnv={...authorizedEnv(),PRIVATE_PORTFOLIO_READER_ENABLED:"true",PRIVATE_PORTFOLIO_READER_SERVICE_KEY:portfolioKey};
    const read=(path:string,token:string)=>executePrivatePortfolioRequest(readerEnv,request(path,"GET",undefined,token),portfolioKey,f.clock);
    for(const path of paths)expect((await read(path,temporary.token)).status).toBe(401);
    const session=await data<{token:string}>(await call(f,request("/private/afterschool/pin/change","POST",{newPin:"486293"},temporary.token)));
    expect((await read(paths[0]!,session.token)).status).toBe(200);
    expect((await read(paths[3]!,session.token)).status).toBe(200);
    let privateWork=0;
    const forbidden=()=>{privateWork++;throw new Error("Disabled Portfolio performed private work");};
    const bucket=env.MEMBER_MEDIA;
    if(!bucket)throw new Error("Test media binding missing");
    const closedEnv={...authorizedEnv(),DB:new Proxy(db,{get:forbidden}),MEMBER_MEDIA:new Proxy(bucket,{get:forbidden})};
    for(const path of paths){
      expect((await executePrivatePortfolioRequest(closedEnv,request(path,"GET",undefined,session.token),KEY,f.clock)).status).toBe(503);
      expect((await executePrivatePortfolioRequest(readerEnv,request(path,"GET",undefined,session.token),KEY,f.clock)).status).toBe(401);
      expect((await call(f,request(path,"GET",undefined,session.token))).status).toBe(404);
      await expect(route(request(path,"GET",undefined,session.token),authorizedEnv(),createRequestContext("development"))).rejects.toMatchObject({httpStatus:404});
    }
    expect(privateWork).toBe(0);
    f.setNow("2026-09-25T00:00:00.000Z");
    for(const path of paths)expect((await read(path,session.token)).status).toBe(401);
    f.setNow(AT);
    const logout=request("/private/afterschool/session/logout","POST",undefined,session.token);
    logout.headers.set("Idempotency-Key",createCanonicalId());
    expect(await data(await call(f,logout))).toEqual({revoked:true});
    for(const path of paths)expect((await read(path,session.token)).status).toBe(401);
  });
});
