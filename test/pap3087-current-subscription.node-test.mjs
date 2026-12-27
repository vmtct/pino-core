import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { currentSubscriptionSql } from '../src/modules/membership/application/current-subscription-sql.ts';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE subscriptions(id TEXT PRIMARY KEY, center_id TEXT, student_profile_id TEXT, path_program_id TEXT,
      service_starts_on TEXT, contractual_ends_on TEXT, lifecycle TEXT, created_at TEXT);
    CREATE TABLE learning_path_diaries(id TEXT PRIMARY KEY, status TEXT, student_id TEXT, path_key TEXT, teaching_context_key TEXT);
    INSERT INTO subscriptions VALUES ('a','c','s','p','2026-10-06','2026-12-24','ACTIVE','2026-10-06');
  `);
  db.exec(readFileSync(new URL('../migrations/0231_subscription_diary_consumption.sql',import.meta.url),'utf8'));
  const query=db.prepare('SELECT '+currentSubscriptionSql+' AS eligible FROM subscriptions s WHERE s.id=?');
  return {db, eligible:(instant)=>query.get(instant,instant,'a').eligible};
}
test('Vietnam dates are inclusive without rewriting contractual history',()=>{
  const {db,eligible}=fixture();
  assert.equal(eligible('2026-10-05T16:59:59Z'),0);
  assert.equal(eligible('2026-10-05T17:00:00Z'),1);
  assert.equal(eligible('2026-12-24T16:59:59Z'),1);
  assert.equal(eligible('2026-12-24T17:00:00Z'),0);
  assert.equal(db.prepare('SELECT lifecycle FROM subscriptions').get().lifecycle,'ACTIVE');
  db.exec("UPDATE subscriptions SET contractual_ends_on='2026-12-31'");
  assert.equal(eligible('2026-12-27T00:00:00Z'),1);
  db.close();
});
test('consume existing Diary usage once and exclude depleted contracts',()=>{
  const {db,eligible}=fixture();
  const at='2026-11-01T10:00:00Z';
  db.exec("UPDATE subscriptions SET purchased_sessions=2");
  db.exec("INSERT INTO learning_path_diaries(id,status,subscription_id) VALUES('d1','REGISTERED','a')");
  assert.equal(eligible(at),1);
  db.exec("UPDATE learning_path_diaries SET status='CLOSED'");
  assert.equal(eligible(at),1);
  db.exec("INSERT INTO learning_path_diaries(id,status,subscription_id) VALUES('d2','REGISTERED','a')");
  assert.equal(eligible(at),0);
  db.exec("UPDATE learning_path_diaries SET status='CANCELLED' WHERE id='d2'");
  assert.equal(eligible(at),1);
  db.exec("UPDATE subscriptions SET lifecycle='COMPLETED'");
  assert.equal(eligible(at),0);
  db.close();
});