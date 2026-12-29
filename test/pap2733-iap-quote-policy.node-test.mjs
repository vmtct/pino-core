import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {IapQuoteDraftPolicy} from '../src/integrations/iap-quote-policy/iap-quote-draft-policy.ts';
const base=new URL('../src/integrations/iap-quote-policy/',import.meta.url);
const manifest=JSON.parse(readFileSync(new URL('manifest.json',base),'utf8'));
test('IAP policy snapshot matches exact qualified Founder source bytes',()=>{for(const [name,hash] of Object.entries(manifest.files))assert.equal(createHash('sha256').update(readFileSync(new URL('canon/'+name,base))).digest('hex'),hash,name)});
const context={recipient:{mode:'NEW_PARENT_NEW_LEARNER',parentName:'P',learnerName:'L',intakeOnly:true},centerId:'fixture',at:new Date('2026-12-28T17:00:00Z')};
const binding={resolve:async()=>({parentName:'Verified Parent',learnerName:'Verified Learner',earlyRenewal:false,earlyRenewalDeadline:''})};
const valid={firstDue:'2026-12-30',lines:[{program:'AC',pathId:'J01',position:1,start:'',end:'',weekdays:[],courseCount:2,installments:2,benefit:'standard'}]};
test('AC quote draft is normalized by exact IAP policy with authorized labels and server ICT date',async()=>{const result=await new IapQuoteDraftPolicy(binding).validate(valid,context);assert.equal(result.payload.parentName,'Verified Parent');assert.equal(result.payload.learners[0].name,'Verified Learner');assert.equal(result.payload.asOf,'2026-12-29');assert.equal(result.payload._operatorSelection[0].courseCount,2);assert.equal(result.payload._operatorSelection[0].installments,2);assert(!('total' in result.payload));assert(result.policyVersion.includes(manifest.sourceRevision))});
test('invalid path, package, payment, falsified prices and multiple unverified learners fail closed',async()=>{const svc=new IapQuoteDraftPolicy(binding);for(const input of [{...valid,total:1},{...valid,lines:[{...valid.lines[0],price:1}]},{...valid,lines:[{...valid.lines[0],pathId:'PH-F'}]},{...valid,lines:[{...valid.lines[0],position:4,courseCount:4}]},{...valid,lines:[{...valid.lines[0],courseCount:1,installments:4}]},{...valid,lines:[...valid.lines,...valid.lines]}])await assert.rejects(svc.validate(input,context),e=>e.httpStatus===400);await assert.rejects(new IapQuoteDraftPolicy({resolve:async()=>null}).validate(valid,context),e=>e.httpStatus===409)});
test('nonqualified products and MyTime remain explicit unpriced consultation drafts',async()=>{const svc=new IapQuoteDraftPolicy(binding);for(const program of ['PH','LP','LP_PLUS','MYTIME']){const result=await svc.validate({firstDue:null,lines:[{program,pathId:null,position:null,start:'',end:'',weekdays:[],courseCount:null,installments:null,benefit:null}]},context);assert.deepEqual(result.payload,{consultationOnly:true,program,parentName:'Verified Parent',learnerName:'Verified Learner'});await assert.rejects(svc.validate({...valid,lines:[{...valid.lines[0],program}]},context))}});

test('independent recipient cannot masquerade as AC or PH',async()=>{const svc=new IapQuoteDraftPolicy(binding);const ctx={...context,recipient:{mode:'INDEPENDENT_MYTIME',learnerName:'Independent',intakeOnly:true}};await assert.rejects(svc.validate(valid,ctx));const v={firstDue:null,lines:[{program:'MYTIME',pathId:null,position:null,start:'',end:'',weekdays:[],courseCount:null,installments:null,benefit:null}]};assert.equal((await svc.validate(v,ctx)).payload.program,'MYTIME');await assert.rejects(svc.validate({...v,lines:[{...v.lines[0],program:'PH'}]},ctx))});

test('family AC policy validates 3 ordered members, exact course mapping and no price injection',async()=>{
 const ctx={...context,recipient:{mode:'EXISTING_PARENT_EXISTING_LEARNER',parentId:'verified',learners:[{kind:'EXISTING',learnerId:'A'},{kind:'NEW',learnerName:'B'},{kind:'NEW',learnerName:'C'}]}};
 const qualified={parentName:'Canonical Family',learners:[{learnerName:'A verified',earlyRenewal:false,earlyRenewalDeadline:'',academic:{program:'AC',pathId:'J01',position:2}},{learnerName:'B intake',earlyRenewal:false,earlyRenewalDeadline:''},{learnerName:'C intake',earlyRenewal:false,earlyRenewalDeadline:''}]};
 const svc=new IapQuoteDraftPolicy({resolve:async()=>qualified});
 const first={...valid.lines[0],position:2},second={...valid.lines[0],pathId:'J02',position:1,courseCount:1,installments:1},third={...valid.lines[0],pathId:'J02',position:1,courseCount:4,installments:4};
 const request={...valid,lines:[first,second,third]},result=await svc.validate(request,ctx);
 assert.deepEqual(result.payload.learners.map(l=>l.name),['A verified','B intake','C intake']);
 assert.deepEqual(result.payload.learners.map(l=>l.position),[2,1,1]);assert.deepEqual(result.payload._operatorSelection.map(l=>l.courseCount),[2,1,4]);
 assert(!('total' in result.payload));assert(!('schedule' in result.payload));
 for(const lines of [[{...first,position:1},second,third],[{...first,pathId:'J02'},second,third],[{...first,courseCount:4},second,third],[first,{...second,total:100},third],[first,second]])await assert.rejects(svc.validate({...request,lines},ctx),e=>e.httpStatus===400);
 await assert.rejects(new IapQuoteDraftPolicy({resolve:async()=>({...qualified,learners:[{...qualified.learners[0],academic:undefined},...qualified.learners.slice(1)]})}).validate(request,ctx),e=>e.httpStatus===409);
 const consultation={program:'PH',pathId:null,position:null,start:'',end:'',weekdays:[],courseCount:null,installments:null,benefit:null};
 const mixed=await svc.validate({firstDue:null,lines:[first,consultation,third]},ctx);
 assert.equal(mixed.payload.consultationOnly,true);assert.equal(mixed.payload.learners.length,3);assert(!('total' in mixed.payload));assert(!('firstDue' in mixed.payload));
 await assert.rejects(svc.validate({...request,lines:[first,consultation,third]},ctx),e=>e.httpStatus===400);
});
