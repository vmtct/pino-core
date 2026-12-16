import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import test from "node:test";
import {Miniflare, convertV4MiniflareOptions} from "miniflare";
import {TagAssociationKernel} from "../src/modules/global-tags/application/tag-association-kernel.ts";
import {missionTagAssociationAdapter} from "../src/modules/learning-mission/application/mission-tag-association-adapter.ts";

const id = n => "019d1000-0001-7000-8000-" + String(n).padStart(12, "0");
const [founder, manager, founderRole, managerRole, tag, mission, inactive] = [1,2,3,4,5,6,7].map(id);
const at = "2026-12-01T00:00:00.000Z";
const missionRef = {kind: "learning_mission", id: mission};
const context = (n, actorId = founder) => ({
  actorId, requestId: id(20), environment: "staging",
  replay: {
    idempotencyKeyHash: n.toString(16).padStart(64, "0"),
    requestFingerprint: n.toString(16).padStart(64, "0"),
  },
});

test("Mission tag writes preserve native CAS, record ACL, lifecycle, and audit", async t => {
  const miniflare = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: "export default {fetch(){return new Response('local-only')}}",
    compatibilityDate: "2025-01-01", d1Databases: {DB: "pap2822-synthetic-local-only"},
    d1Persist: false, host: "127.0.0.1", port: 0,
  }));
  t.after(() => miniflare.dispose());
  const db = await miniflare.getD1Database("DB");
  const sqlite = new DatabaseSync(":memory:");
  try {
    const migration = name => readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8");
    sqlite.exec(migration("0001_platform_foundation.sql"));
    sqlite.exec(`CREATE TABLE access_users (id TEXT PRIMARY KEY, status TEXT);
      CREATE TABLE access_roles (id TEXT PRIMARY KEY, status TEXT, role_key TEXT, role_type TEXT);
      CREATE TABLE access_role_assignments (user_id TEXT, role_id TEXT, status TEXT, scope_type TEXT,
        scope_id TEXT, effective_from TEXT, effective_until TEXT);`);
    sqlite.exec(migration("0117_learning_mission_catalog_greenfield.sql"));
    sqlite.exec(migration("0224_global_tag_registry.sql"));
    sqlite.exec(migration("0225_global_tag_associations.sql"));
    const schema = sqlite.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
    await db.batch(schema.map(({sql}) => db.prepare(sql)));
  } finally {
    sqlite.close();
  }
  const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
  await run("INSERT INTO access_users VALUES (?,'active'),(?,'active')", founder, manager);
  await run("INSERT INTO access_roles VALUES (?,'active','founder','system'),(?,'active','manager','system')", founderRole, managerRole);
  await run("INSERT INTO access_role_assignments VALUES (?,?,'active','GLOBAL',NULL,?,NULL),(?,?,'active','CENTER',?, ?,NULL)",
    founder, founderRole, at, manager, managerRole, id(8), at);
  for (const [record, status] of [[mission, "ACTIVE"], [inactive, "INACTIVE"]]) {
    await run(`INSERT INTO learning_missions
      (id,code,name,level,status,pls_value,created_at,updated_at,created_by_user_id,updated_by_user_id)
      VALUES (?,?,'QA Mission',1,?,17,?,?,?,?)`, record, record, status, at, at, founder, founder);
  }
  await run("INSERT INTO global_tag_definitions VALUES (?,'review-tag','QA tag',NULL,'neutral','ACTIVE',1,?,?,?,?)",
    tag, at, founder, at, founder);
  const kernel = new TagAssociationKernel(db, [missionTagAssociationAdapter]);
  const attach = {operation: "attach", expectedVersion: 1, tagId: tag};
  await assert.rejects(kernel.execute(context(1, manager), missionRef, attach), {code: "TAG_RECORD_DENIED"});
  await assert.rejects(kernel.execute(context(1), {...missionRef, id: inactive}, attach), {code: "TAG_RECORD_DENIED"});
  assert.deepEqual(await kernel.read(context(1), missionRef), {version: 1, tags: []});
  const saved = await kernel.execute(context(1), missionRef, attach);
  assert.equal(saved.snapshot.version, 2);
  assert.deepEqual((await kernel.read(context(1), missionRef)).tags.map(x => x.id), [tag]);
  assert.equal((await kernel.execute(context(1), missionRef, attach)).replayed, true);
  await assert.rejects(kernel.execute(context(2), missionRef, attach), {code: "TAG_RECORD_VERSION_CONFLICT"});
  const record = await db.prepare("SELECT version, pls_value, name FROM learning_missions WHERE id = ?").bind(mission).first();
  assert.deepEqual(record, {version: 2, pls_value: 17, name: "QA Mission"});
  await run("UPDATE access_role_assignments SET effective_until = ? WHERE user_id = ?", at, founder);
  await assert.rejects(kernel.read(context(1), missionRef), {code: "TAG_RECORD_DENIED"});
  await assert.rejects(kernel.execute(context(1), missionRef, attach), {code: "TAG_RECORD_DENIED"});
  const audit = await db.prepare("SELECT action, subject_id, actor_id FROM audit_events").first();
  assert.deepEqual(audit, {action: "global_tag.associations_changed", subject_id: mission, actor_id: founder});
});
