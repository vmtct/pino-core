import {describe,it,expect,vi} from 'vitest';
import {StaffMissionRegistrationCandidate,type StaffMissionRegistrationAdmission} from '../src/modules/learning-mission/application/staff-mission-registration-candidate';
import {createRequestContext,type RequestContext} from '../src/app/request-context';
import {parseCanonicalId} from '../src/platform/ids/canonical-id';

const id=(n:number)=>'01990000-0000-7000-8000-'+String(n).padStart(12,'0');
const actor=parseCanonicalId<'access_user'>(id(1)), staff=parseCanonicalId<'staff_member'>(id(2)), person=parseCanonicalId<'person'>(id(3));
const center=id(4),mission=id(5);
const ctx:RequestContext={...createRequestContext('development'),actor:{actorType:'user',actorId:actor,subject:'synthetic'}};
const input={centerId:center,missionId:mission,idempotencyKey:'staff-register-test'};
function fixture(){
 const guard={tag:'guard'} as unknown as D1PreparedStatement;
 let prior:{request_fingerprint:string;result_json:string}|null=null;
 let row:Record<string,unknown>|null=null;
 const statements:{sql:string,args:unknown[]}[]=[];
 const prepare=vi.fn((sql:string)=>{
   const item={sql,args:[] as unknown[]};
   return {bind:(...args:unknown[])=>{item.args=args;statements.push(item);return {...item,first:()=>{
     if(sql.includes('command_receipts'))return Promise.resolve(prior);
     if(sql.includes('staff_mission_assignment_candidates'))return Promise.resolve(row);
     throw Error('unexpected read');
   }};}};
 });
 const batch=vi.fn((q:unknown[])=>{
   const entries=q as {sql:string,args:unknown[]}[];
   const insert=entries[1]!, receipt=entries[3]!;
   if(!insert.sql.includes('INSERT INTO staff_mission_assignment_candidates')||!entries[2]!.sql.includes('INSERT INTO audit_events')||
     !receipt.sql.includes('INSERT INTO command_receipts')||q[0]!==guard)throw Error('batch order');
   const [id,center_id,staff_member_id,person_id,mission_id,mission_version,mission_code_snapshot,mission_name_snapshot,pls_value_snapshot,assigned_at,assigned_by_user_id]=insert.args;
   row={id,center_id,staff_member_id,person_id,mission_id,mission_version,mission_code_snapshot,mission_name_snapshot,pls_value_snapshot,assigned_at,assigned_by_user_id};
   prior={request_fingerprint:String(receipt.args[3]),result_json:String(receipt.args[5])};
   return Promise.resolve([]);
 });
 const authorizeSelf=vi.fn(()=>Promise.resolve({staffMemberId:staff,personId:person}));
 const proveNew=vi.fn(()=>Promise.resolve({facts:{staffMemberId:staff,personId:person,actorStaffMemberId:staff,centerId:center,missionId:mission,activeEmployment:true,centerEligible:true,mission:{category:"Staff Training",status:"ACTIVE"},prerequisitesSatisfied:true},definition:{version:3,code:"TRAIN",name:"Training",plsValue:60},assertions:[guard]}));
 const admission:StaffMissionRegistrationAdmission={
   authorizeSelf,proveNew,
 };
 const service=new StaffMissionRegistrationCandidate({prepare,batch} as unknown as D1Database,admission,()=>new Date('2026-11-28T08:01:00Z'));
 return {service,admission,batch,statements,authorizeSelf,proveNew};
}
describe('PAP-2425 unmounted registration batch contract',()=>{
 it('atomically plans guard, insert, audit and receipt; replay does not write',async()=>{
   const x=fixture();
   const first=await x.service.register(ctx,input);
   expect(first).toMatchObject({staffMemberId:staff,personId:person,centerId:center,missionId:mission,missionVersion:3,plsValueSnapshot:60});
   expect(await x.service.register(ctx,input)).toEqual(first);
   expect(x.batch).toHaveBeenCalledTimes(1);
   expect(x.authorizeSelf).toHaveBeenCalledTimes(2);
   expect(x.proveNew).toHaveBeenCalledTimes(1);
 });
 it('rejects absent direct user or missing transaction guards before writes',async()=>{
   const x=fixture();
   await expect(x.service.register(createRequestContext('development'),input)).rejects.toThrow('DIRECT_ACTOR_REQUIRED');
   const p=await x.proveNew();
   vi.mocked(x.proveNew).mockResolvedValue({...p,assertions:[]});
   await expect(x.service.register(ctx,input)).rejects.toThrow('PROOF_MISMATCH');
   expect(x.batch).not.toHaveBeenCalled();
 });
 it('rejects negative Mission PLS before writes',async()=>{
   const x=fixture();
   const proof=await x.proveNew();
   vi.mocked(x.proveNew).mockResolvedValue({...proof,definition:{...proof.definition,plsValue:-1}});
   await expect(x.service.register(ctx,input)).rejects.toThrow('DEFINITION_INVALID');
   expect(x.batch).not.toHaveBeenCalled();
 });
 it('fails closed on transaction rejection, no successful readback fabricated',async()=>{
   const x=fixture();
   x.batch.mockRejectedValueOnce(Error('source assertion failed'));
   await expect(x.service.register(ctx,input)).rejects.toThrow('source assertion failed');
   expect(x.authorizeSelf).toHaveBeenCalledTimes(2);
 });
 it('does not replay after access denial',async()=>{
   const x=fixture();
   await x.service.register(ctx,input);
   vi.mocked(x.authorizeSelf).mockRejectedValueOnce(Error('scope denied'));
   await expect(x.service.register(ctx,input)).rejects.toThrow('scope denied');
   expect(x.batch).toHaveBeenCalledTimes(1);
 });
});
