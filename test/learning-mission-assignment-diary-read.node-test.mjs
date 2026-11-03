import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {listStudentMissionLinkedDiaries} from '../src/modules/learning-mission/application/student-mission-linked-diary-reader.ts';

const A='assignment-A', B='assignment-B', C='center-A', D='center-B';
const S='student-A', M='mission-A';
function fixture() {
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(`CREATE TABLE learning_path_diaries(id TEXT,center_id TEXT,student_id TEXT,registered_at TEXT);
 CREATE TABLE learning_path_diary_mission_links(id TEXT,diary_id TEXT,linked_at TEXT,
  center_id TEXT,student_profile_id TEXT,mission_id TEXT,assignment_id TEXT);`);
 const diary=(id,center=C,student=S,at='2026-11-01T12:00:00Z')=>
   sqlite.prepare('INSERT INTO learning_path_diaries VALUES(?,?,?,?)').run(id,center,student,at);
 const link=(id,diaryId,assignment=A,center=C,student=S,mission=M)=>
   sqlite.prepare('INSERT INTO learning_path_diary_mission_links VALUES(?,?,?,?,?,?,?)')
    .run(id,diaryId,'2026-11-01T12:00:00Z',center,student,mission,assignment);
 const db={prepare:sql=>({bind:(...args)=>({all:async()=>({results:sqlite.prepare(sql).all(...args)})})})};
 const assignment={id:A,centerId:C,studentId:S,missionId:M};
 return {sqlite,diary,link,db,assignment,close:()=>sqlite.close()};
}
test('PAP-1209 only explicit assignment links qualify, never same Student or Mission',async()=>{
 const x=fixture();try {
  x.diary('d1');x.diary('d2');x.diary('d3');x.diary('d4',D);
  x.link('l1','d1');x.link('l2','d2',B);x.link('l3','d3',A,C,S,'mission-B');
  x.link('l4','d4',A,D);
  let read=0;
  const result=await listStudentMissionLinkedDiaries(x.db,x.assignment,async id=>{read++;return{id}});
  assert.deepEqual(result.diaries.map(x=>x.diaryId),['d1']);
  assert.equal(result.hasMore,false);assert.equal(read,1);
  assert.deepEqual((await listStudentMissionLinkedDiaries(x.db,{...x.assignment,id:B},async id=>({id}))).diaries.map(x=>x.diaryId),['d2']);
 }finally{x.close();}
});
test('PAP-1209 pagination counts authorized Diary reads, not raw hidden rows',async()=>{
 const x=fixture();try {
  for(let i=0;i<5;i++){x.diary('d'+i,C,S,'2026-11-01T12:00:0'+i+'Z');x.link('l'+i,'d'+i);}
  const reader=async id=>id==='d3'?null:{id};
  const p1=await listStudentMissionLinkedDiaries(x.db,x.assignment,reader,{limit:2,offset:0});
  const p2=await listStudentMissionLinkedDiaries(x.db,x.assignment,reader,{limit:2,offset:2});
  assert.deepEqual(p1.diaries.map(x=>x.diaryId),['d4','d2']);
  assert.equal(p1.hasMore,true);
  assert.deepEqual(p2.diaries.map(x=>x.diaryId),['d1','d0']);
  assert.equal(p2.hasMore,false);
 }finally{x.close();}
});
test('PAP-1209 empty/invalid page is honest; no inferred Diary association',async()=>{
 const x=fixture();try {
  x.diary('unlinked');
  assert.deepEqual((await listStudentMissionLinkedDiaries(x.db,x.assignment,async()=>{throw Error('should not read')})).diaries,[]);
  for(const opts of [{limit:0},{limit:101},{offset:-1},{offset:10001},{limit:1.5}]){
   await assert.rejects(listStudentMissionLinkedDiaries(x.db,x.assignment,async()=>null,opts),/MISSION_DIARY_PAGE_INVALID/);
  }
 }finally{x.close();}
});
