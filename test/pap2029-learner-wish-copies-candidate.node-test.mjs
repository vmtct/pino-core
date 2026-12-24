import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

// Minimal native receipt projections. No production routes or D1 writes.
function fixture(t) {
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 const run=sql=>db.exec(sql);
 run(`PRAGMA foreign_keys=ON;
 CREATE TABLE candidate_person_wish_draw_presence(event_id TEXT PRIMARY KEY,source_type TEXT);
 CREATE TABLE candidate_person_wish_native_settlements(event_id TEXT PRIMARY KEY,self_id TEXT,draw_count INTEGER);
 CREATE TABLE candidate_person_wish_native_outcomes(event_id TEXT,ordinal INTEGER,item_id TEXT,item_revision INTEGER,duplicate INTEGER,PRIMARY KEY(event_id,ordinal));
 CREATE TABLE candidate_person_wish_native_commits(event_id TEXT PRIMARY KEY);
 CREATE TABLE candidate_person_wish_native_reversal_commits(draw_id TEXT PRIMARY KEY);
 INSERT INTO candidate_person_wish_native_commits VALUES('old');
 INSERT INTO candidate_person_wish_draw_presence VALUES('d','STUDENT_VISIT');
 INSERT INTO candidate_person_wish_native_settlements VALUES('d','self',10);`);
 run(readFileSync(new URL('../ops/pap2029-learner-wish-copies-candidate.sql',import.meta.url),'utf8'));
 for(let i=1;i<=10;i++) db.prepare("INSERT INTO candidate_person_wish_native_outcomes VALUES ('d',?,'item',7,?)").run(i,Number(i>1));
 const rows=()=>db.prepare('SELECT status FROM candidate_wish_copies ORDER BY ordinal').all().map(r=>r.status);
 return {run,rows};
}
const draw="INSERT INTO candidate_person_wish_native_commits VALUES('d')";
const reverse="INSERT INTO candidate_person_wish_native_reversal_commits VALUES('d')";
const consume="INSERT INTO candidate_wish_copy_uses VALUES('d',2,7,'self','use')";
test('ten copies, no replay, reversal removes all availability',t=>{
 const {run,rows}=fixture(t);
 assert.deepEqual(rows(),[]);
 run(draw);
 assert.throws(()=>run(draw),/REPLAY/);
 assert.deepEqual(rows(),Array(10).fill('AVAILABLE'));
 run(reverse);
 assert.deepEqual(rows(),Array(10).fill('REVERSED'));
 assert.throws(()=>run(consume),/UNAVAILABLE/);
});
test('consumption binds owner, ordinal, revision and unique receipt',t=>{
 const {run,rows}=fixture(t);
 run(draw);
 for(const bad of [consume.replace('self','other'),consume.replace(',7,',',8,')])
  assert.throws(()=>run(bad),/UNAVAILABLE/);
 run(consume);
 for(const bad of [consume,consume.replace(',2,',',3,').replace('INSERT','INSERT OR REPLACE')])
  assert.throws(()=>run(bad),/UNAVAILABLE/);
 assert.throws(()=>run('DELETE FROM candidate_wish_copy_uses'),/IMMUTABLE/);
 assert.throws(()=>run(reverse),/CONSUMED/);
 assert.equal(rows()[1],'CONSUMED');
 assert.equal(rows().filter(x=>x==='AVAILABLE').length,9);
});
test('missing outcomes abort, caller rollback restores pre-commit state',t=>{
 const {run,rows}=fixture(t);
 run('BEGIN; DELETE FROM candidate_person_wish_native_outcomes WHERE ordinal=3');
 assert.throws(()=>run(draw),/COUNT/);
 run('ROLLBACK; BEGIN;'+draw+';ROLLBACK');
 assert.deepEqual(rows(),[]);
 run(draw);
 assert.equal(rows().length,10);
});
test('no historical backfill or staff grants',t=>{
 const {run,rows}=fixture(t);
 assert.throws(()=>run("INSERT INTO candidate_wish_copy_sources VALUES('old')"),/HISTORY/);
 run("UPDATE candidate_person_wish_draw_presence SET source_type='TIMEKEEPING_SESSION'");
 run(draw);
 assert.deepEqual(rows(),[]);
});
