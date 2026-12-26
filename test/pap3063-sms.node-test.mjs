import test from 'node:test'
import assert from 'node:assert/strict'
import {previewCorrection as preview} from '../src/modules/membership/domain/subscription-correction-preview.ts'
import {appendDraft} from '../src/modules/learning-mission/application/lesson-draft.ts'
const scope={studentId:'student',centerId:'center'}
const r={...scope,kind:'path',reason:'correct',sourceId:'ref',pathId:'LP',weekly:2,id:'id',version:1}
const s={...scope,id:'id',version:1,pathId:'AC',weekly:2,starts:'2026-11-01',ends:'2027-01-01',active:true,sharedBill:false,granted:0}
const f={today:'2026-12-26',globalCorrection:true,founder:true,staging:true,sourceUsed:false,overlapping:false,current:s,
 placements:[1,3].map(weekday=>({weekday,classId:String(weekday),centerId:'center',pathId:'LP',startMinute:1080,endMinute:1170,opens:1050,closes:1260,available:true}))}
test('preview never activates or bills',()=>{const p=preview(r,f);assert(p.allowed&&!p.bill&&!p.activate)})
for(const [reason,change] of Object.entries({STALE:{version:2},SUBJECT:{studentId:'other'},RIGHTS_REVIEW:{sharedBill:true},INACTIVE:{active:false}}))
 test(reason,()=>assert.equal(preview(r,{...f,current:{...s,...change}}).reason,reason))
for(const [k,v] of Object.entries({globalCorrection:false,staging:false,founder:false,sourceUsed:true,placements:[],overlapping:true}))
 test(k,()=>assert.equal(preview(r,{...f,[k]:v}).allowed,false))
test('historical duplicate and future dates',()=>{
 const h={...r,kind:'history',starts:'2026-10-01',ends:f.today},facts={...f,current:null}
 assert(preview(h,facts).allowed)
 assert(!preview({...h,ends:'2027-01-01'},facts).allowed)
 assert(!preview(h,{...facts,overlapping:true}).allowed)
})
test('immutable draft, stale write, replay, no publication',async()=>{
 const map=new Map(),b={get:async k=>map.has(k)?new globalThis.Response(map.get(k)):null,put:async(k,v,o)=>{assert.equal(o.onlyIf.etagDoesNotMatch,'*');if(map.has(k))return null;map.set(k,v);return {}}}
 const d={missionCode:'LP-01',lessonCode:'GA-LP-01',sourceRevision:1,expectedRevision:0,sections:['Checklist nhiệm vụ','Mở rộng','Mục tiêu','Yêu cầu nhiệm vụ','Chuẩn bị','Hướng dẫn','Nghiệm thu','Nguồn học thuật và lưu ý triển khai'].map(heading=>({heading,markdown:'- [ ] work'}))}
 const save=(x,env='staging')=>appendDraft(b,{...d,...x},'founder',env)
 await assert.rejects(save({},'production'));await assert.rejects(save({missionCode:'../bad'}));await assert.rejects(save({sections:[]}))
 await assert.rejects(save({expectedRevision:3}));assert.equal(map.size,0)
 assert.equal((await save({})).revision,1);assert((await save({})).replayed)
 await assert.rejects(save({sourceRevision:2}));await assert.rejects(save({expectedRevision:1}))
 assert.equal((await save({sourceRevision:2,expectedRevision:1})).revision,2)
 assert.equal(map.size,2);assert([...map.keys()].every(k=>k.startsWith('drafts/staging/')))
})
