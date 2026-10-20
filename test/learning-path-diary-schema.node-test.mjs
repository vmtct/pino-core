import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

function db() {
 const s=new DatabaseSync(':memory:');
 s.exec('PRAGMA foreign_keys=ON;');
 s.exec(readFileSync(new URL('../migrations/0130_learning_path_diaries_v18b.sql',import.meta.url),'utf8'));
 const addDiary=(id='d1',path='ART')=>s.prepare(
  'INSERT INTO learning_path_diaries(id,center_id,student_id,teaching_context_key,path_key,registered_at,registered_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)'
 ).run(id,'center1','student1','rc1:2026-10-20',path,'now','teacher1','now','now');
 const addMission=(id,code,ordinal,diary='d1')=>s.prepare(
  'INSERT INTO learning_path_diary_missions(id,diary_id,mission_code_snapshot,mission_name_snapshot,ordinal,assigned_at,assigned_by_user_id) VALUES(?,?,?,?,?,?,?)'
 ).run(id,diary,code,code,ordinal,'now','teacher1');
 return {s,addDiary,addMission};
}

test('path parent unique per Student/context/Path; different Path independent',()=>{
 const x=db(); x.addDiary();
 assert.throws(()=>x.addDiary('d2'),/UNIQUE/);
 assert.doesNotThrow(()=>x.addDiary('d2','PIANO'));
 x.addMission('m1','ART-01',1);
 assert.throws(()=>x.addMission('m2','ART-02',2),/PATH_DIARY_DRAFT_NOT_SAVED/);
 assert.doesNotThrow(()=>x.addMission('m2','PIANO-01',1,'d2'));
 x.s.close();
});

test('database hard gate: unsaved, saved false, saved true, append, close, immutability',()=>{
 const x=db(); x.addDiary();x.addMission('m1','ART-01',1);
 const close=()=>x.s.prepare("UPDATE learning_path_diaries SET status='CLOSED',interest=4,notes='Note',closed_at='now',closed_by_user_id='t' WHERE id='d1'").run();
 assert.throws(close,/PATH_DIARY_MISSIONS_NOT_SAVED/);
 x.s.prepare('UPDATE learning_path_diary_missions SET completed=0,outcome_saved_at=?,outcome_saved_by_user_id=? WHERE id=?').run('now','teacher1','m1');
 x.s.prepare("UPDATE learning_path_diaries SET draft_saved_at='now',draft_saved_by_user_id='teacher1',version=2 WHERE id='d1'").run();
 assert.throws(()=>x.addMission('m2','ART-02',2),/PATH_DIARY_SAVE_ALL_BEFORE_APPEND/);
 x.s.prepare('UPDATE learning_path_diary_missions SET completed=1,outcome_saved_at=?,outcome_saved_by_user_id=? WHERE id=?').run('later','teacher1','m1');
 x.addMission('m2','ART-02',2);
 assert.throws(close,/PATH_DIARY_MISSIONS_NOT_SAVED/);
 x.s.prepare('UPDATE learning_path_diary_missions SET completed=0,outcome_saved_at=?,outcome_saved_by_user_id=? WHERE id=?').run('later','teacher1','m2');
 close();
 assert.throws(()=>x.addMission('m3','ART-03',3),/PATH_DIARY_NOT_OPEN/);
 assert.throws(()=>x.s.prepare("DELETE FROM learning_path_diaries WHERE id='d1'").run(),/PATH_DIARY_DELETE_DENIED/);
 assert.throws(()=>x.s.prepare("UPDATE learning_path_diary_missions SET completed=1 WHERE id='m2'").run(),/PATH_DIARY_CLOSED/);
 x.s.close();
});

test('database rejects illegal rating, interest 1 without difficulty, and identity mutation',()=>{
 const x=db();x.addDiary();x.addMission('m1','ART-01',1);
 x.s.prepare('UPDATE learning_path_diary_missions SET completed=1,outcome_saved_at=?,outcome_saved_by_user_id=? WHERE id=?').run('now','teacher1','m1');
 assert.throws(()=>x.s.prepare("UPDATE learning_path_diaries SET interest=5 WHERE id='d1'").run(),/CHECK/);
 assert.throws(()=>x.s.prepare("UPDATE learning_path_diaries SET status='CLOSED',interest=1,notes='N',closed_at='now',closed_by_user_id='t' WHERE id='d1'").run(),/CHECK/);
 assert.throws(()=>x.s.prepare("UPDATE learning_path_diaries SET path_key='PIANO' WHERE id='d1'").run(),/PATH_DIARY_IDENTITY_IMMUTABLE/);
 x.s.close();
});
