import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { CompanionV2Care, computeCropXp } from "../src/modules/pinoria/application/companion-v2-care.ts";
import { dispatchTosCompanionV2Care } from "../src/transport/tos/companion-v2-care.ts";

const id = (n) => "019a0000-0000-7000-8000-" + String(n).padStart(12, "0");
const C1 = id(101), C2 = id(102);
const S1 = id(201), S2 = id(202);
const SELF1 = id(301), CROP_ITEM = id(401);
const STAFF = { userId: id(501), externalSubject: "staff-1", email: "staff@pino.test" };
const ctx = { actor: { actorType: "user", actorId: STAFF.userId, subject: STAFF.externalSubject }, environment: "staging", requestId: id(900) };

const mayFamily = {
  id: "MAY", name: "Mây", kind: "Common", stars: 1, element: "WIND", gen: 1, xpPerLevel: 10, releasePLS: 5,
  food: [{ crop: "B23", xp: 20 }, { crop: "B23@gold", xp: 30 }],
  forms: [
    { globalId: "MAY-01", genId: "MAY-01", name: "Mây" },
    { globalId: "MAY-02", genId: "MAY-02", name: "Vân Miên", from: "MAY-01", level: 3, bond: 20 },
  ],
};
const pinaFamily = {
  id: "PINA", name: "Pina", kind: "Pina", stars: 0, element: "AUTO", gen: 0, xpPerLevel: 10,
  forms: [{ globalId: "PINA-01", genId: "PINA-01", name: "Pina" }],
};

function setup() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`
    CREATE TABLE audit_events(id PRIMARY KEY,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version);
    CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status);
    CREATE TABLE centers(id TEXT PRIMARY KEY);
    CREATE TABLE student_center_affiliations(student_profile_id,center_id);
    CREATE TABLE student_visits(id TEXT PRIMARY KEY,student_profile_id,center_id,checked_in_at,checked_out_at);
    CREATE TABLE session_participations(id PRIMARY KEY,student_profile_id,session_id);
    CREATE TABLE sessions(id PRIMARY KEY,center_id,status,delivered_at);
    CREATE TABLE attendance_records(session_participation_id,status,recorded_at);
    CREATE TABLE pinoria_selfs(id TEXT PRIMARY KEY,student_profile_id TEXT);
    CREATE TABLE pinoria_garden_inventory(self_id TEXT,item_id TEXT,quantity INTEGER,version INTEGER,updated_at TEXT,PRIMARY KEY(self_id,item_id));
  `);
  const old = readFileSync("migrations/0052_pinoria_companion_hatch_runtime.sql", "utf8");
  sql.exec(old.slice(old.indexOf("CREATE TABLE pinoria_companion_species"), old.indexOf("CREATE TABLE pinoria_companions (")));
  sql.exec(readFileSync("migrations/0254_companion_catalog_v2.sql", "utf8"));
  sql.exec(readFileSync("migrations/0257_companion_v2_care.sql", "utf8"));

  sql.prepare("INSERT INTO centers VALUES(?),(?)").run(C1, C2);
  sql.prepare("INSERT INTO student_profiles VALUES(?,'ACTIVE'),(?,'ACTIVE')").run(S1, S2);
  sql.prepare("INSERT INTO student_center_affiliations VALUES(?,?),(?,?)").run(S1, C1, S2, C2);
  sql.prepare("INSERT INTO pinoria_selfs VALUES(?,?)").run(SELF1, S1);
  sql.prepare("INSERT INTO pinoria_garden_inventory VALUES(?,?,2,1,'2026-12-30T00:00:00Z')").run(SELF1, CROP_ITEM);

  function seedSpecies(spId, revId, key, fam) {
    sql.prepare("INSERT INTO pinoria_companion_revisions VALUES(?,?,1,?,0,'2026-12-30T00:00:00Z')").run(revId, key, JSON.stringify(fam));
    const meta = JSON.stringify({ catalogV2: { revisionId: revId, version: 1, family: fam } });
    sql.prepare("INSERT INTO pinoria_companion_species(id,species_key,display_name,egg_asset_key,companion_asset_key,presentation_profile_key,metadata_json,status,created_at,updated_at,version) VALUES(?,?,?,'e.png','a.png','p',?,'ACTIVE','2026-12-30T00:00:00Z','2026-12-30T00:00:00Z',1)").run(spId, key, fam.name, meta);
  }
  const SP_MAY = id(601), SP_PINA = id(602);
  seedSpecies(SP_MAY, id(701), "may", mayFamily);
  seedSpecies(SP_PINA, id(702), "pina", pinaFamily);

  const G_MAY = id(801), G_PINA = id(802), G_C2 = id(803);
  sql.prepare("INSERT INTO pinoria_companion_grants VALUES(?,?,?,?,?,'DIRECT',0,1,'2026-12-30T00:00:00Z')").run(G_MAY, SP_MAY, S1, C1, "src-may");
  sql.prepare("INSERT INTO pinoria_companion_grants VALUES(?,?,?,?,?,'DIRECT',0,0,'2026-12-30T00:00:00Z')").run(G_PINA, SP_PINA, S1, C1, "src-pina");
  sql.prepare("INSERT INTO pinoria_companion_grants VALUES(?,?,?,?,?,'DIRECT',0,1,'2026-12-30T00:00:00Z')").run(G_C2, SP_MAY, S2, C2, "src-c2");

  const db = {
    prepare(q) {
      const stmt = sql.prepare(q);
      return {
        bind(...params) {
          return {
            run: () => ({ meta: { changes: Number(stmt.run(...params).changes ?? 0) } }),
            first: () => stmt.get(...params) ?? null,
            all: () => ({ results: stmt.all(...params) }),
          };
        },
        all() { return this.bind().all(); },
      };
    },
    batch(stmts) {
      sql.exec("BEGIN");
      try {
        const res = stmts.map(s => s.run());
        sql.exec("COMMIT");
        return res;
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  };
  return { sql, db, G_MAY, G_PINA, G_C2, SP_MAY };
}

test("az 1 crop XP math: normal, mutation, favorite+mutation, and species override", () => {
  assert.equal(computeCropXp(mayFamily, "B99").xp, 10);
  assert.equal(computeCropXp(mayFamily, "B99").isFavorite, false);
  assert.equal(computeCropXp(mayFamily, "B99@gold").xp, 15);
  assert.equal(computeCropXp(mayFamily, "B23@prism").xp, 30);
  assert.equal(computeCropXp(mayFamily, "B23").source, "species_override");
  assert.equal(computeCropXp(mayFamily, "B23").xp, 20);
});

test("PAP-3166 full care lifecycle: feed, bond caps, evolve, display, nickname, assign, release, replay", async () => {
  const { sql, db, G_MAY, G_PINA } = setup();
  const care = new CompanionV2Care(db, ctx);

  // Feed non-favorite crop + consume Sky Garden inventory
  const fed = await care.feed({ studentProfileId: S1, centerId: C1, grantId: G_MAY, cropKey: "B99@gold", expectedVersion: 0, itemId: CROP_ITEM }, "k-feed-1");
  assert.equal(fed.xpGained, 15);
  assert.equal(fed.level, 2);
  assert.equal(fed.version, 1);
  assert.equal(sql.prepare("SELECT quantity FROM pinoria_garden_inventory WHERE self_id=?").get(SELF1).quantity, 1);

  // Replay returns same result without consuming inventory twice
  const fedReplay = await care.feed({ studentProfileId: S1, centerId: C1, grantId: G_MAY, cropKey: "B99@gold", expectedVersion: 0, itemId: CROP_ITEM }, "k-feed-1");
  assert.equal(fedReplay.replayed, true);
  assert.equal(sql.prepare("SELECT quantity FROM pinoria_garden_inventory WHERE self_id=?").get(SELF1).quantity, 1);

  // Feed favorite override B23 -> level 4 (15 + 20 = 35 xp, 1+floor(35/10)=4)
  const fed2 = await care.feed({ studentProfileId: S1, centerId: C1, grantId: G_MAY, cropKey: "B23", expectedVersion: 1 }, "k-feed-2");
  assert.equal(fed2.xp, 35);
  assert.equal(fed2.level, 4);

  // Bond cap: session caps at 60, care reaches 100 (B5)
  const b1 = await care.bond({ studentProfileId: S1, centerId: C1, grantId: G_MAY, points: 90, type: "session", expectedVersion: 2 }, "k-bond-1");
  assert.equal(b1.bond, 60);
  assert.equal(b1.bondTier, 4);
  const b2 = await care.bond({ studentProfileId: S1, centerId: C1, grantId: G_MAY, points: 40, type: "care", expectedVersion: 3 }, "k-bond-2");
  assert.equal(b2.bond, 100);
  assert.equal(b2.bondTier, 5);

  // Evolve & reuse old display form
  const ev = await care.evolve({ studentProfileId: S1, centerId: C1, grantId: G_MAY, targetForm: "MAY-02", expectedVersion: 4 }, "k-ev-1");
  assert.equal(ev.currentForm, "MAY-02");
  const disp = await care.display({ studentProfileId: S1, centerId: C1, grantId: G_MAY, form: "MAY-01", expectedVersion: 5 }, "k-disp-1");
  assert.equal(disp.displayForm, "MAY-01");

  // Nickname & assign Avatar (mutual exclusion: second avatar rejected)
  const nick = await care.nickname({ studentProfileId: S1, centerId: C1, grantId: G_MAY, nickname: "Bông", expectedVersion: 6 }, "k-nick-1");
  assert.equal(nick.nickname, "Bông");
  await care.assign({ studentProfileId: S1, centerId: C1, grantId: G_MAY, slot: "avatar", expectedVersion: 7 }, "k-as-1");
  await assert.rejects(
    care.assign({ studentProfileId: S1, centerId: C1, grantId: G_PINA, slot: "avatar", expectedVersion: 0 }, "k-as-2"),
    /Avatar slot already occupied/,
  );

  // Release 1* allowed, Pina blocked, double release blocked
  const rel = await care.release({ studentProfileId: S1, centerId: C1, grantId: G_MAY, expectedVersion: 8 }, "k-rel-1");
  assert.equal(rel.plsCredited, 5);
  await assert.rejects(
    care.release({ studentProfileId: S1, centerId: C1, grantId: G_PINA, expectedVersion: 0 }, "k-rel-pina"),
    /Only 1-3 star/,
  );
  await assert.rejects(
    care.release({ studentProfileId: S1, centerId: C1, grantId: G_MAY, expectedVersion: 9 }, "k-rel-2"),
    /already released/,
  );
});

test("PAP-3166 Center parity, cross-Center denial, and TOS support denial", async () => {
  const { db, G_C2 } = setup();
  const care = new CompanionV2Care(db, ctx);

  // Equivalent Center C2 succeeds identically
  const c2Feed = await care.feed({ studentProfileId: S2, centerId: C2, grantId: G_C2, cropKey: "B99", expectedVersion: 0 }, "k-c2-1");
  assert.equal(c2Feed.xpGained, 10);

  // Cross-Center denied
  await assert.rejects(
    care.feed({ studentProfileId: S2, centerId: C1, grantId: G_C2, cropKey: "B99", expectedVersion: 1 }, "k-cross"),
    /not eligible/,
  );

  // TOS transport blocks support sessions on writes
  const access = { authorize: async () => {} };
  await assert.rejects(
    dispatchTosCompanionV2Care(db, ctx, access, STAFF, {
      method: "POST", path: "pinoria/companions/v2/feed", idempotencyKey: "k-sup",
      body: { studentProfileId: S2, centerId: C2, grantId: G_C2, cropKey: "B99", expectedVersion: 1 },
    }, true),
    /Support sessions/,
  );
});
