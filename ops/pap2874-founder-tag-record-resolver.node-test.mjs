import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import test from "node:test";
import {Miniflare, convertV4MiniflareOptions} from "miniflare";
import {TagAssociationKernel} from "../src/modules/global-tags/application/tag-association-kernel.ts";
import {resolveFounderTagRecord} from "../src/app/founder-tag-record-resolver.ts";

const id = n => "019d1000-0001-7000-8000-" + String(n).padStart(12, "0");
const [founder, scoped, disabled, miss, draft, archived, published, inactive, role, path, center] =
  [1,2,3,4,5,6,7,8,9,10,11].map(id);
const at = "2000-01-01T00:00:00.000Z";
const replay = {idempotencyKeyHash:"a".repeat(64),requestFingerprint:"b".repeat(64)};
const ctx = subject => ({environment: "staging", requestId: id(30), actor: {actorType: "founder", subject}});
const mission = "learning_mission";
const specialty = "learning_specialty_v2";
const workshop = "mytime_workshop_event";
const scheduled = id(12), cancelled = id(13);
const source = name => readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8");

test("the resolver validates trust, environment, kind and canonical identity before preparing statements", () => {
  assert.throws(() => resolveFounderTagRecord({...ctx(founder), environment: "production"}, mission, miss), {code: "TAG_RECORD_FOUNDER_REQUIRED"});
  assert.throws(() => resolveFounderTagRecord({...ctx(founder), actor: {actorType: "user", actorId: founder}}, mission, miss),
    {code: "TAG_RECORD_FOUNDER_REQUIRED"});
  assert.throws(() => resolveFounderTagRecord(ctx(founder), "constructor", miss), {code: "TAG_RECORD_KIND_UNADMITTED"});
  assert.throws(() => resolveFounderTagRecord(ctx(founder), specialty, "arbitrary-id"), {code: "TAG_ASSOCIATION_ID_INVALID"});
});

test("workerd D1 keeps central tag authority across native lifecycle states and rechecks Founder scope", async t => {
  const worker = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: "export default {fetch(){return new Response('local-only')}}",
    compatibilityDate: "2025-01-01", d1Databases: {DB: "pap2874-synthetic-local-only"},
    d1Persist: false, host: "127.0.0.1", port: 0,
  }));
  t.after(() => worker.dispose());
  const db = await worker.getD1Database("DB");
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec(source("0001_platform_foundation.sql"));
    sqlite.exec(`CREATE TABLE access_users(id TEXT PRIMARY KEY,status TEXT);
      CREATE TABLE access_roles(id TEXT PRIMARY KEY,status TEXT,role_key TEXT,role_type TEXT);
      CREATE TABLE access_role_assignments(user_id TEXT,role_id TEXT,status TEXT,scope_type TEXT,
        scope_id TEXT,effective_from TEXT,effective_until TEXT);
      CREATE TABLE path_programs(id TEXT PRIMARY KEY,status TEXT);
      CREATE TABLE centers(id TEXT PRIMARY KEY);
      CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY);
      CREATE TABLE probe_effects(id TEXT PRIMARY KEY);`);
    sqlite.exec(source("0117_learning_mission_catalog_greenfield.sql"));
    sqlite.exec(source("0170_specialty_unlock_v2_catalog.sql"));
    sqlite.exec(source("0194_mytime_workshop_events.sql"));
    sqlite.exec(source("0224_global_tag_registry.sql"));
    sqlite.exec(source("0225_global_tag_associations.sql"));
    sqlite.exec(source("0226_global_tag_association_cutover.sql"));
    const schema=sqlite.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
    await db.batch(schema.map(row => db.prepare(row.sql)));
  } finally {
    sqlite.close();
  }
  const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
  await run("INSERT INTO access_users VALUES (?,'active'),(?,'active'),(?,'disabled')", founder, scoped, disabled);
  await run("INSERT INTO access_roles VALUES (?,'active','founder','system')", role);
  for (const actor of [founder, disabled, scoped]) {
    await run("INSERT INTO access_role_assignments VALUES (?,?,'active',?,?,?,NULL)", actor, role,
      actor === scoped ? "CENTER" : "GLOBAL", actor === scoped ? center : null, at);
  }
  await run("INSERT INTO path_programs VALUES (?,'ACTIVE')", path);
  for (const [record, status] of [[miss,"ACTIVE"],[inactive,"INACTIVE"]]) {
    await run(`INSERT INTO learning_missions (id,code,name,level,status,created_at,updated_at,created_by_user_id,updated_by_user_id)
      VALUES (?,?,'Fixture',1,?,?,?,?,?)`,record,record,status,at,at,founder,founder);
  }
  for (const [record, status] of [[draft,"DRAFT"],[published,"ACTIVE"],[archived,"ARCHIVED"]]) {
    await run(`INSERT INTO learning_specialties_v2 (id,path_program_id,name,status,created_at,updated_at,created_by_user_id,updated_by_user_id)
      VALUES (?,?,'Fixture',?,?,?,?,?)`,record,path,status,at,at,founder,founder);
  }
  await run("INSERT INTO centers VALUES (?)", center);
  for (const record of [scheduled,cancelled]) {
    await run("INSERT INTO mytime_workshop_events (id,name,center_id,start_at,end_at,created_at,updated_at,created_by_user_id,updated_by_user_id,last_audit_event_id) VALUES (?,'QA Workshop',?,'2030-01-01T08:00:00.000Z','2030-01-01T09:00:00.000Z',?,?,?,?,?)",
      record,center,at,at,founder,founder,record);
  }
  await run("UPDATE mytime_workshop_events SET status='CANCELLED',version=2,last_audit_event_id=? WHERE id=?",id(14),cancelled);
  const pick = (k, record, actor=founder) => resolveFounderTagRecord(ctx(actor),k,record);
  for (const [record, version] of [[scheduled,1],[cancelled,2]]) {
    const authority=pick(workshop,record);
    assert.equal((await authority.authorizedRecord(db,"view").first()).version,version);
    assert.equal((await authority.authorizedRecord(db,"manage").first()).version,version);
    await authority.commitFence(db,replay).first();
    assert.equal(await pick(workshop,record,scoped).authorizedRecord(db,"manage").first(),null);
    assert.equal(await pick(workshop,record,disabled).authorizedRecord(db,"view").first(),null);
  }
  await assert.rejects(pick(workshop,id(99)).commitFence(db,replay).first(),/overflow/i);
  for (const [k, record] of [[mission, miss], [specialty, draft]]) {
    const authority=pick(k,record);
    assert.equal((await authority.authorizedRecord(db,"view").first()).version,1);
    assert.equal((await authority.authorizedRecord(db,"manage").first()).version,1);
    await authority.commitFence(db,replay).first();
    assert.equal(await pick(k,record,scoped).authorizedRecord(db,"view").first(),null);
    assert.equal(await pick(k,record,disabled).authorizedRecord(db,"manage").first(),null);
    await assert.rejects(pick(k,id(99)).commitFence(db,replay).first(), /overflow/i);
  }
  for (const [k, record] of [[mission,inactive],[specialty,published],[specialty,archived]]) {
    const authority=pick(k,record);
    assert.ok(await authority.authorizedRecord(db,"view").first());
    assert.equal((await authority.authorizedRecord(db,"manage").first()).version,1);
    await authority.commitFence(db,replay).first();
  }
  const tag = id(25);
  await run("INSERT INTO global_tag_definitions VALUES (?,'qa-lifecycle','QA tag',NULL,'neutral','ACTIVE',1,?,?,?,?)",
    tag,at,founder,at,founder);
  const recordKinds = [[mission, miss], [mission, inactive], [specialty, draft], [specialty, published], [specialty, archived], [workshop,scheduled], [workshop,cancelled]];
  const native = [[mission,"learning_missions"],[specialty,"learning_specialties_v2"],[workshop,"mytime_workshop_events"]];
  const readBusiness = async () => Promise.all(native.map(([,table])=>
    db.prepare("SELECT id, status, version, updated_at FROM " + table + " ORDER BY id").all().then(result=>result.results)));
  const original = await readBusiness();
  const writer = new TagAssociationKernel(db,[mission,specialty,workshop].map(kind=>({
    kind,
    authorizedRecord: (connection, context, ref, mode) => pick(kind,ref.id,context.actorId).authorizedRecord(connection,mode),
    commitFence: (connection, context, ref) => pick(kind,ref.id,context.actorId).commitFence(connection,context.replay),
    prepareRecordMutation: () => { throw Error("Association writer must not mutate business state"); },
  })),undefined,"association-set");
  const input = recordKinds.map(([kind,id])=>({target:{kind,id},command:{operation:"attach",expectedVersion:0,tagId:tag}}));
  const command = {actorId:founder,requestId:id(30),environment:"staging",replay};
  const written = await writer.executeBulk(command,input);
  assert.deepEqual(written.map(r=>[r.snapshot.version,r.snapshot.tagIds]),recordKinds.map(()=>[1,[tag]]));
  assert.deepEqual((await writer.executeBulk(command,input)).map(r=>r.replayed),recordKinds.map(()=>true));
  assert.deepEqual(await readBusiness(),original);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM global_tag_association_receipts").first()).n,recordKinds.length);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM global_tag_write_permits").first()).n,0);
  const remove = [scheduled,cancelled].map((id,index)=>({target:{kind:workshop,id},command:index ?
    {operation:"replace",expectedVersion:1,tagIds:[]} : {operation:"detach",expectedVersion:1,tagId:tag}}));
  const removeContext={...command,replay:{idempotencyKeyHash:"c".repeat(64),requestFingerprint:"d".repeat(64)}};
  const stale=remove.map((item,index)=> index ? {...item,command:{...item.command,expectedVersion:0}} : item);
  await assert.rejects(writer.executeBulk(removeContext,stale),{code:"TAG_RECORD_VERSION_CONFLICT"});
  assert.equal((await db.prepare("SELECT count(*) AS n FROM global_tag_associations WHERE record_kind=?").bind(workshop).first()).n,2);
  const removed=await writer.executeBulk(removeContext,remove);
  assert.deepEqual(removed.map(r=>[r.snapshot.version,r.snapshot.tagIds]),[[2,[]],[2,[]]]);
  assert.deepEqual((await writer.executeBulk(removeContext,remove)).map(r=>r.replayed),[true,true]);
  assert.deepEqual(await readBusiness(),original);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM global_tag_association_receipts").first()).n,recordKinds.length+2);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM global_tag_write_permits").first()).n,0);
  await assert.rejects(run("DELETE FROM learning_missions WHERE id=?", miss), /MISSION_DELETE_NOT_ALLOWED/);
  await assert.rejects(run("DELETE FROM learning_specialties_v2 WHERE id=?", draft), /SPECIALTY_V2_DELETE_NOT_ALLOWED/);
  await assert.rejects(run("DELETE FROM mytime_workshop_events WHERE id=?", scheduled), /WORKSHOP_DELETE_NOT_ALLOWED/);
  await assert.rejects(run("DELETE FROM mytime_workshop_events WHERE id=?", cancelled), /WORKSHOP_DELETE_NOT_ALLOWED/);
  const queued=pick(specialty,draft);
  assert.ok(await queued.authorizedRecord(db,"manage").first());
  await run("UPDATE learning_specialties_v2 SET status='ACTIVE' WHERE id=?",draft);
  await queued.commitFence(db,replay).first();
  assert.equal((await queued.authorizedRecord(db,"manage").first()).version,1);
  await assert.rejects(db.batch([
    db.prepare("INSERT INTO probe_effects VALUES (?)").bind(id(29)),
    db.prepare("UPDATE access_role_assignments SET effective_until=? WHERE user_id=?").bind(at,founder),
    queued.commitFence(db,replay),
  ]), /overflow/i);
  assert.equal(await db.prepare("SELECT id FROM probe_effects").first(),null);
  await run("UPDATE access_role_assignments SET effective_until=? WHERE user_id=?",at,founder);
  await assert.rejects(queued.commitFence(db,replay).first(),/overflow/i);
  await assert.rejects(pick(mission,miss).commitFence(db,replay).first(),/overflow/i);
  await assert.rejects(pick(workshop,cancelled).commitFence(db,replay).first(),/overflow/i);
});
