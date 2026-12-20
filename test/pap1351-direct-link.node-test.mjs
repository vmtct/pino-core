import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE subscriptions(id TEXT PRIMARY KEY,student_profile_id TEXT,
    path_program_id TEXT,center_id TEXT,lifecycle TEXT,service_starts_on TEXT,
    contractual_ends_on TEXT,created_at TEXT);`);
  for (const path of ['migrations/0152_learning_path_diaries_v18b.sql','migrations/0231_subscription_diary_consumption.sql']) {
    db.exec(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));
  }
  function sale(id, end, count, state='ACTIVE') {
    db.prepare("INSERT INTO subscriptions VALUES(?, 'student','piano','seller',?,'2026-12-01',?,'2026-11-20',?)")
      .run(id,state,end,count);
  }
  function log(id, date='2026-12-10', student='student', path='piano') {
    db.prepare(`INSERT INTO learning_path_diaries
      (id,center_id,student_id,teaching_context_key,path_key,registered_at,registered_by_user_id,created_at,updated_at)
      VALUES (?,'visiting',?,?,?,'2027-01-01','teacher','now','now')
      ON CONFLICT(student_id,teaching_context_key,path_key) DO NOTHING`)
      .run(id,student,id+':'+date,path);
    return db.prepare('SELECT subscription_id FROM learning_path_diaries WHERE id=?').get(id).subscription_id;
  }
  const usage = id => db.prepare("SELECT * FROM subscription_diary_usage WHERE id=? AND center_id='seller'").get(id);
  return {db,sale,log,usage};
}

test('cross-center FEFO, next pack, then overage without blocking', t => {
  const {db,sale,log,usage}=fixture(t);
  sale('B','2026-12-31',1);
  sale('A','2026-12-15',1);
  db.exec('BEGIN IMMEDIATE');
  assert.equal(log('one'),'A');
  assert.equal(log('two'),'B');
  assert.equal(usage('A').overage,0);
  assert.equal(log('three'),'A');
  db.exec('COMMIT');
  assert.equal(usage('A').remaining_sessions,-1);
  assert.equal(usage('A').overage,1);
  assert.equal(usage('B').remaining_sessions,0);
});

test('teaching date inclusive, invalid calendar and mismatches stay unlinked', t => {
  const {sale,log}=fixture(t);
  sale('A','2026-12-15',4);
  assert.equal(log('start','2026-12-01'),'A');
  assert.equal(log('end','2026-12-15'),'A');
  for (const day of ['2026-11-30','2026-12-16','2026-12-00','bad']) assert.equal(log(day,day),null);
  assert.equal(log('student2',undefined,'other'),null);
  assert.equal(log('art',undefined,'student','art'),null);
});

test('missing evidence and cancelled packages do not block Diary', t => {
  const {sale,log,usage}=fixture(t);
  sale('legacy','2026-12-31',null);
  sale('cancel','2026-12-31',3,'CANCELLED');
  assert.equal(log('one'),null);
  assert.equal(usage('legacy').remaining_sessions,null);
  assert.throws(()=>sale('bad','2026-12-31',0),/CHECK/);
});

test('retry, note change, closing and later purchase preserve the original link', t => {
  const {db,sale,log,usage}=fixture(t);
  sale('A','2026-12-31',1);
  assert.equal(log('one'),'A');
  sale('B','2026-12-12',3);
  db.exec("UPDATE learning_path_diaries SET notes='practice',interest=3,status='CLOSED',closed_at='now',closed_by_user_id='teacher'");
  assert.equal(log('one'),'A');
  assert.equal(usage('A').consumed_sessions,1);
  assert.equal(usage('B').consumed_sessions,0);
});

test('equal end dates use purchase time then stable id', t => {
  const {db,sale,log}=fixture(t);
  for (const id of ['Z','B','A']) sale(id,'2026-12-31',1);
  db.exec("UPDATE subscriptions SET created_at='2026-11-01' WHERE id='Z'");
  assert.equal(log('first'),'Z');
  assert.equal(log('second'),'A');
  assert.equal(log('third'),'B');
  assert.equal(log('extra'),'Z');
});
