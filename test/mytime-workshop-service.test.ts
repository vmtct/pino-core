// PAP-2163: application unit tests; fake ports are not persistence or ACL evidence.
import {describe,it,expect,vi} from "vitest";
import {createFounderRequestContext,createRequestContext,type RequestContext} from "../src/app/request-context";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {MyTimeWorkshopService,type WorkshopEvent,type WorkshopReceipt,type WorkshopStore,type WorkshopCaller,type WorkshopCommand} from "../src/modules/learning-mission/application/mytime-workshop-service";
const id=(n:number)=>"01a03c6e-cc58-7d81-ac8e-"+String(n).padStart(12,"0");
const actor=id(1),a=id(2),b=id(3);
const ho:WorkshopCaller={surface:"HO",actorId:actor,context:createFounderRequestContext("development",{actorType:"founder",subject:actor})};
const bo:WorkshopCaller={surface:"BO",actorId:actor,context:{...createRequestContext("development"),actor:{actorType:"user",actorId:parseCanonicalId<"access_user">(actor),subject:"synthetic"}}};
const fields={name:"Workshop",centerId:a,startAt:"2026-11-29T14:00:00+07:00",endAt:"2026-11-29T17:00:00+07:00",missionIds:[id(4)],eventLeadStaffId:id(5),academicLeadStaffId:id(6),otherStaffIds:[id(7),id(8)]};
const key=(n:number)=>"workshop-command-000-"+n;
function fixture(){
 const rows=new Map<string,WorkshopEvent>(),receipts=new Map<string,WorkshopReceipt>();
 const rk=(actorId:string,action:string,k:string)=>actorId+":"+action+":"+k;
 const commit=vi.fn((_context:RequestContext,command:WorkshopCommand)=>{const {event,expectedVersion}=command;if(expectedVersion!==null&&rows.get(event.id)?.version!==expectedVersion)return Promise.resolve();rows.set(event.id,event);receipts.set(rk(command.actorId,command.action,command.keyHash),{fingerprint:command.fingerprint,eventId:event.id,committedVersion:event.version});return Promise.resolve();});
 const store:WorkshopStore={
  get:(i,c)=>{const row=rows.get(i);return Promise.resolve(row&&(c===null||row.centerId===c)?row:null);},
  list:(c,limit)=>Promise.resolve([...rows.values()].filter(r=>c===null||r.centerId===c).slice(0,limit)),
  receipt:(a,act,k)=>Promise.resolve(receipts.get(rk(a,act,k))??null),
  commit
 };
 const authority={authorizeHo:vi.fn(()=>Promise.resolve()),authorizeBoRead:vi.fn((_caller:WorkshopCaller,center:string)=>center===a?Promise.resolve():Promise.reject(new Error("denied")))};
 const refs={requireActiveCenter:vi.fn(()=>Promise.resolve()),requireActiveMission:vi.fn(()=>Promise.resolve()),requireActiveSpecialty:vi.fn(()=>Promise.resolve()),requireActiveStaff:vi.fn(()=>Promise.resolve())};
 return {service:new MyTimeWorkshopService(store,authority,refs),store,authority,refs,commit};
}
describe("PAP-2163 Workshop application contract (fake ports)",()=>{
 it("creates, replays, updates and cancels with guarded delegated commit",async()=>{
  const x=fixture(),first=await x.service.create(ho,{idempotencyKey:key(1),fields});
  expect(first.event.version).toBe(1);expect(x.refs.requireActiveStaff).toHaveBeenCalledTimes(4);
  expect(await x.service.create(ho,{idempotencyKey:key(1),fields})).toMatchObject({event:{id:first.event.id},committedVersion:1,replayed:true});
  await expect(x.service.create(ho,{idempotencyKey:key(1),fields:{...fields,name:"Other"}})).rejects.toThrow();
  const updated=await x.service.patch(ho,{eventId:first.event.id,expectedVersion:1,idempotencyKey:key(2),fields:{name:"Changed"}});
  expect(updated.event).toMatchObject({name:"Changed",version:2});
  expect(x.refs.requireActiveStaff).toHaveBeenCalledTimes(4);
  await expect(x.service.patch(ho,{eventId:first.event.id,expectedVersion:1,idempotencyKey:key(3),fields:{name:"Stale"}})).rejects.toThrow();
  const cancel=await x.service.cancel(ho,{eventId:first.event.id,expectedVersion:2,idempotencyKey:key(4)});
  expect(cancel.event).toMatchObject({status:"CANCELLED",version:3,missionIds:[id(4)]});
  await expect(x.service.patch(ho,{eventId:first.event.id,expectedVersion:3,idempotencyKey:key(5),fields:{name:"No"}})).rejects.toThrow();
  expect(x.commit).toHaveBeenCalledTimes(3);
 });
 it("BO read scoped only and cannot perform mutation or global list",async()=>{
  const x=fixture(),one=await x.service.create(ho,{idempotencyKey:key(1),fields});
  const two=await x.service.create(ho,{idempotencyKey:key(2),fields:{...fields,centerId:b}});
  expect((await x.service.list(bo,a)).events.map(r=>r.id)).toEqual([one.event.id]);
  await expect(x.service.detail(bo,two.event.id,a)).rejects.toThrow();
  await expect(x.service.list(bo,null)).rejects.toThrow();
  await expect(x.service.list(bo,b)).rejects.toThrow();
  await expect(x.service.create(bo,{idempotencyKey:key(3),fields})).rejects.toThrow();
  await expect(x.service.list({...bo,surface:"HO"},null)).rejects.toThrow();
  expect(x.commit).toHaveBeenCalledTimes(2);
 });
});
