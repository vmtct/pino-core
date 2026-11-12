import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createCanonicalId } from '../src/platform/ids/canonical-id.ts';
import { MissionHistoryReader } from '../src/platform/audit/mission-history-reader.ts';

// PAP-1816 / Epic PAP-1676: actual SQLite executes the production history-reader SQL.
function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE audit_events (
    id TEXT PRIMARY KEY,occurred_at TEXT NOT NULL,action TEXT NOT NULL,outcome TEXT NOT NULL,
    subject_type TEXT NOT NULL,subject_id TEXT NOT NULL,environment TEXT NOT NULL,
    payload_json TEXT NOT NULL CHECK(json_valid(payload_json))
  )`);
  class D1Stmt {
    constructor(sql, args = []) { this.sql = sql; this.args = args; }
    bind(...args) { return new D1Stmt(this.sql, args); }
    async first() { return sqlite.prepare(this.sql).get(...this.args) ?? null; }
    async all() { return { results: sqlite.prepare(this.sql).all(...this.args) }; }
  }
  const reader = new MissionHistoryReader({ prepare: sql => new D1Stmt(sql) },
    'pap1816-audit-history-cursor-secret-long-enough', 'staging');
  const subject = createCanonicalId(), center = createCanonicalId(), foreign = createCanonicalId();
  const event = (action, payload, minute, overrides = {}) => {
    const id = createCanonicalId();
    sqlite.prepare(`INSERT INTO audit_events
      (id,occurred_at,action,outcome,subject_type,subject_id,environment,payload_json)
      VALUES(?,?,?,'succeeded',?,?,?,?)`).run(
      id, new Date(Date.UTC(2026, 10, 10, 8, minute)).toISOString(), action,
      overrides.subjectType ?? 'student_mission_assignment', overrides.subjectId ?? subject,
      overrides.environment ?? 'staging', JSON.stringify(payload)
    );
    return id;
  };
  const read = (scope = center, limit = 20, cursor = null) =>
    reader.page({ subject: 'student_mission_assignment', id: subject, limit, cursor },
      'authenticated-bo-user-center-binding', scope);
  return { sqlite, reader, subject, center, foreign, event, read };
}

test('PAP-1816 permits valid same-Center C1 events but shows only Assignment lifecycle history', async () => {
  const f = fixture();
  const assigned = f.event('learning.student_mission_assigned', { centerId: f.center }, 1);
  f.event('learning.student_mission_complete', { centerId: f.center, privateNotes: 'never expose' }, 2);
  f.event('learning.student_mission_reopen', { centerId: f.center, reason: 'private reason' }, 3);
  const result = await f.read();
  assert.deepEqual(result.events.map(x => x.id), [assigned]);
  assert.equal(result.events[0].redacted, true);
  assert.equal(result.events[0].actorId, null);
  assert.equal(result.events[0].before, null);
  assert.equal(result.nextCursor, null);
  assert.ok(!JSON.stringify(result).includes('private'));
});

for (const [name, payload] of [
  ['foreign Center', f => ({ centerId: f.foreign })],
  ['missing Center', () => ({})],
  ['non-text Center', () => ({ centerId: 123 })],
  ['before-only Center', f => ({ before: { centerId: f.center } })],
]) {
  test('PAP-1816 fail-closed C1 provenance: ' + name, async () => {
    const f = fixture();
    f.event('learning.student_mission_assigned', { centerId: f.center }, 1);
    f.event('learning.student_mission_complete', payload(f), 2);
    await assert.rejects(f.read(f.center, 1), /Historical Center provenance cannot be verified/);
  });
}

test('PAP-1816 unknown event remains 409, even with apparently correct Center', async () => {
  const f = fixture();
  f.event('learning.student_mission_assigned', { centerId: f.center }, 1);
  f.event('learning.student_mission_suspicious', { centerId: f.center }, 2);
  await assert.rejects(f.read(), /Historical Center provenance cannot be verified/);
});

test('PAP-1816 UPDATE/CANCEL retain before.Center proof and deny a switched Center', async () => {
  const f = fixture();
  const assigned = f.event('learning.student_mission_assigned', { centerId: f.center }, 1);
  const updated = f.event('learning.student_mission_updated', { before: { centerId: f.center } }, 2);
  const cancelled = f.event('learning.student_mission_cancelled',
    { before: { centerId: f.center }, centerId: f.center }, 3);
  assert.deepEqual((await f.read()).events.map(x => x.id), [cancelled, updated, assigned]);
  const other = fixture();
  other.event('learning.student_mission_assigned', { centerId: other.center }, 1);
  other.event('learning.student_mission_updated',
    { before: { centerId: other.center }, centerId: other.foreign }, 2);
  await assert.rejects(other.read(), /Historical Center provenance cannot be verified/);
});

test('PAP-1816 keyset pages ignore C1 entries and preserve Assignment order', async () => {
  const f = fixture();
  const assigned = f.event('learning.student_mission_assigned', { centerId: f.center }, 1);
  f.event('learning.student_mission_complete', { centerId: f.center }, 2);
  const updated = f.event('learning.student_mission_updated', { before: { centerId: f.center } }, 3);
  f.event('learning.student_mission_reopen', { centerId: f.center }, 4);
  const first = await f.read(f.center, 1);
  assert.deepEqual(first.events.map(x => x.id), [updated]);
  assert.ok(first.nextCursor);
  const second = await f.read(f.center, 1, first.nextCursor);
  assert.deepEqual(second.events.map(x => x.id), [assigned]);
  assert.equal(second.nextCursor, null);
});

test('PAP-1816 isolates environment and subject; leaves global Mission History intact', async () => {
  const f = fixture();
  const assigned = f.event('learning.student_mission_assigned', { centerId: f.center }, 1);
  f.event('learning.student_mission_suspicious', {}, 2, { environment: 'production' });
  f.event('learning.student_mission_suspicious', {}, 3, { subjectId: f.foreign });
  assert.deepEqual((await f.read()).events.map(x => x.id), [assigned]);
  const mission = createCanonicalId();
  const created = f.event('learning.mission_created', {}, 5,
    { subjectId: mission, subjectType: 'learning_mission' });
  const global = await f.reader.page({ subject: 'learning_mission', id: mission, limit: 10, cursor: null },
    'founder-global', null);
  assert.deepEqual(global.events.map(x => x.id), [created]);
});
