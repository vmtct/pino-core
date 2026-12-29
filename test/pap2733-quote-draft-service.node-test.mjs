import test from 'node:test';
import assert from 'node:assert/strict';
import {QuoteDraftService} from '../src/modules/acquisition/application/quote-draft-service.ts';
const uuid=n=>'01800000-0000-7000-8000-'+String(n).padStart(12,'0');
const key='12345678-1234-4234-8234-123456789abc';
const recipient={mode:'NEW_PARENT_NEW_LEARNER',parentName:'Synthetic Parent',learnerName:'Synthetic Learner'};
const input={intentId:key,recipient,draft:{path:'J01',position:1}};
function fixture(){
 let asOf="2026-12-29";
 const calls=[],rows=new Map(),intents=new Map();
 const principal={userId:uuid(1)};
 const scope=(p,a,c)=>({userId:p.userId,staffMemberId:uuid(2),sessionId:uuid(3),assignmentId:uuid(4),responsibilityId:uuid(5),centerId:c,workDate:'2026-12-29',action:a});
 const leader={require:async(p,a,c)=>{calls.push(['admit',a,c]);if(c!==uuid(6)&&c!==uuid(7))throw Error('denied');return scope(p,a,c)}};
 const recipients={resolve:async(p,c,r)=>{calls.push(['recipient',c]);return {...r,intakeOnly:true}}};
 const policy={validate:async(d,c)=>{calls.push(['policy',c.centerId]);if('total' in d)throw Error('price injection');return {policyVersion:'fixture-only',payload:{...d,asOf}}}};
 const row=c=>({id:c.id,status:'draft',revision:1,createdAt:c.at.toISOString(),updatedAt:c.at.toISOString()});
 const recover=c=>{const old=intents.get(c.intentId);return old&&old.scope.userId===c.scope.userId&&old.scope.centerId===c.scope.centerId&&old.fingerprint===c.fingerprint?rows.get(old.id).row:null};
 const repo={
 list:async(s,limit)=>[...rows.values()].filter(x=>x.scope.centerId===s.centerId).map(x=>x.row).slice(0,limit),
 read:async(s,id)=>rows.get(id)?.scope.centerId===s.centerId?rows.get(id).row:null,
 create:async c=>{calls.push(['create',c]);if(intents.has(c.intentId)){const r=recover(c);return r?{outcome:'recovered',row:r}:null}const r=row(c);rows.set(c.id,{scope:c.scope,row:r});intents.set(c.intentId,c);return {outcome:'created',row:r}},
 recover:async c=>{calls.push(['recover',c]);return recover(c)},
 update:async c=>{calls.push(['update',c]);const old=rows.get(c.id);if(old?.scope.centerId!==c.scope.centerId||old.row.revision!==c.expectedRevision)return null;old.row={...old.row,revision:old.row.revision+1};return old.row}
 };
 return {service:new QuoteDraftService(leader,recipients,policy,repo,()=>new Date('2026-12-29T03:00:00Z')),principal,calls,rows,setAsOf:value=>{asOf=value}};
}
test('create and exact recover use server scope and canonical fingerprint independent of key order',async()=>{const f=fixture(),s=f.service,c=uuid(6);const first=await s.create(f.principal,c,input);const again=await s.recover(f.principal,c,{...input,draft:{position:1,path:'J01'}});assert.equal(again.row.id,first.row.id);assert.equal(f.rows.size,1);assert.deepEqual(f.calls.slice(0,3).map(x=>x[0]),['admit','recipient','policy']);const command=f.calls.find(x=>x[0]==='create')[1];assert.equal(command.scope.centerId,c);assert.match(command.fingerprint,/^[0-9a-f]{64}$/);});
test('recovery with changed payload or Center cannot disclose or create a row',async()=>{const f=fixture(),s=f.service;await s.create(f.principal,uuid(6),input);await assert.rejects(s.recover(f.principal,uuid(6),{...input,draft:{path:'J02',position:1}}));await assert.rejects(s.recover(f.principal,uuid(7),input));assert.equal(f.rows.size,1)});
test('list/read and update enforce scoped repository and revision contract',async()=>{const f=fixture(),s=f.service,c=uuid(6),r=(await s.create(f.principal,c,input)).row;assert.equal((await s.list(f.principal,c)).length,1);assert.deepEqual(await s.list(f.principal,uuid(7)),[]);await assert.rejects(s.read(f.principal,uuid(7),r.id));const u={expectedRevision:1,recipient,draft:input.draft};assert.equal((await s.update(f.principal,c,r.id,u)).row.revision,2);await assert.rejects(s.update(f.principal,c,r.id,u));await assert.rejects(s.update(f.principal,uuid(7),r.id,{...u,expectedRevision:2}));});
test('forged request fields and price injection never reach repository',async()=>{const f=fixture(),s=f.service,c=uuid(6);await assert.rejects(s.create(f.principal,c,{...input,actorId:uuid(9)}));await assert.rejects(s.create(f.principal,c,{...input,draft:{total:1}}));await assert.rejects(s.create(f.principal,uuid(9),input));assert.equal(f.rows.size,0);assert.equal(f.calls.filter(x=>x[0]==='create').length,0)});

test('recovery survives server evaluation date rollover without creating another draft',async()=>{const f=fixture(),s=f.service,c=uuid(6),first=await s.create(f.principal,c,input);f.setAsOf('2026-12-30');const again=await s.recover(f.principal,c,input);assert.equal(first.row.id,again.row.id);assert.equal(f.rows.size,1)});
