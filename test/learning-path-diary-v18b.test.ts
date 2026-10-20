import {describe,it,expect} from 'vitest';
import {registerPathDiary,appendPathMission,savePathDiaryDraft,closePathDiary,
  pathDiaryIdentity,isPathDiaryClosed,PathDiaryError} from '../src/modules/learning-mission/domain/path-diary';
const first={id:'d1',studentId:'s1',teachingContextKey:'rc1:2026-10-20',pathKey:'ART',
  mission:{id:'entry1',missionId:'m1',code:'A-001',name:'First Color'}};
const next={id:'entry2',missionId:'m2',code:'A-002',name:'Next Color'};

describe('PAP-724 V18b Path Diary domain',()=>{
 it('uses Student x context x Path, not Mission identity',()=>{
   const withDifferentMission={...first,mission:next};
   expect(pathDiaryIdentity(first)).toBe(pathDiaryIdentity(withDifferentMission));
   expect(pathDiaryIdentity(first)).not.toBe(pathDiaryIdentity({...first,pathKey:'PIANO'}));
   expect(pathDiaryIdentity(first)).not.toBe(pathDiaryIdentity({...first,teachingContextKey:'ad-hoc:2'}));
 });
 it('registers a single Path Diary; unsaved checked UI does not unlock append',()=>{
   const a=registerPathDiary(first);
   expect(a).toMatchObject({id:'d1',status:'REGISTERED',version:1,missions:[{code:'A-001',completed:null}]});
   expect(()=>appendPathMission(a,1,next)).toThrowError(new PathDiaryError('SAVE_ALL_COMPLETED_MISSIONS_BEFORE_APPEND'));
 });
 it('only persisted true draft unlocks same-Path append, reusing Diary ID',()=>{
   const a=registerPathDiary(first);
   const falseDraft=savePathDiaryDraft(a,1,{entry1:false});
   expect(()=>appendPathMission(falseDraft,2,next)).toThrow('SAVE_ALL_COMPLETED_MISSIONS_BEFORE_APPEND');
   const trueDraft=savePathDiaryDraft(falseDraft,2,{entry1:true},{notes:'Good'});
   const b=appendPathMission(trueDraft,3,next);
   expect(b).toMatchObject({id:'d1',status:'REGISTERED',version:4,missions:[{}, {completed:null}]});
   expect(()=>appendPathMission(b,4,{id:'entry3',missionId:'m3',code:'A-003',name:'Third'})).toThrow('SAVE_ALL_COMPLETED_MISSIONS_BEFORE_APPEND');
   expect(()=>closePathDiary(b,4,{interest:4,notes:'Note',confirmedEvidenceCount:1})).toThrow('MISSION_OUTCOMES_REQUIRED');
   const c=savePathDiaryDraft(b,4,{entry2:true});
   expect(appendPathMission(c,5,{id:'entry3',missionId:'m3',code:'A-003',name:'Third'}).missions).toHaveLength(3);
   expect(isPathDiaryClosed(c)).toBe(false);
 });
 it('allows closed=false Mission and validates interest, notes, difficulty and verified media',()=>{
   const a=savePathDiaryDraft(registerPathDiary(first),1,{entry1:false});
   const form={interest:1,notes:'Limited',difficulty:'Needs extra support',confirmedEvidenceCount:1};
   expect(()=>closePathDiary(a,2,{...form,interest:5})).toThrow('INTEREST_INVALID');
   expect(()=>closePathDiary(a,2,{...form,difficulty:null})).toThrow('DIFFICULTY_REQUIRED');
   expect(()=>closePathDiary(a,2,{...form,confirmedEvidenceCount:0})).toThrow('PRIVATE_EVIDENCE_REQUIRED');
   const closed=closePathDiary(a,2,form);
   expect(closed.missions[0]!.completed).toBe(false);
   expect(isPathDiaryClosed(closed)).toBe(true);
   expect(()=>savePathDiaryDraft(closed,closed.version,{})).toThrow('DIARY_CLOSED');
 });
 it('checks stale versions, unknown Mission ids and invalid results',()=>{
   const a=registerPathDiary(first);
   expect(()=>savePathDiaryDraft(a,2,{entry1:true})).toThrow('DIARY_VERSION_CONFLICT');
   expect(()=>savePathDiaryDraft(a,1,{unknown:true})).toThrow('MISSION_ENTRY_NOT_FOUND');
   expect(()=>savePathDiaryDraft(a,1,{entry1:'yes' as never})).toThrow('MISSION_OUTCOME_INVALID');
   expect(()=>appendPathMission(savePathDiaryDraft(a,1,{entry1:true}),2,
      {id:'entry2',missionId:'m2',code:'a-001',name:'Duplicate'})).toThrow('MISSION_ALREADY_IN_DIARY');
 });
});
