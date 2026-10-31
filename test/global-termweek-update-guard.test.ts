import {describe,it,expect} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {OperatingCycleService, type ActiveCenterProvider} from "../src/modules/operating-cycle/application/operating-cycle-service";
import {parseRhythmKey,type Term,type TermWeek} from "../src/modules/operating-cycle/domain/operating-cycle";
import type {OperatingCycleRepository} from "../src/modules/operating-cycle/domain/operating-cycle-repository";

const at="2026-10-31T00:00:00.000Z";
const context=createRequestContext("staging");
const globalId=createCanonicalId<"term">();
const centerTermId=createCanonicalId<"term">();
const centerId=createCanonicalId<"center">();
const weekId=createCanonicalId<"term-week">();
const otherWeekId=createCanonicalId<"term-week">();
const term=(id:Term["id"],scopeType:"GLOBAL"|"CENTER"):Term=>({
 id,scopeType,centerId,code:"2026",displayName:"Term 2026",
 startDate:"2026-11-01",endDate:"2026-11-30",createdAt:at,updatedAt:at,
});
const week=(id:TermWeek["id"],termId:Term["id"]):TermWeek=>({
 id,termId,code:"W01",ordinal:1,startDate:"2026-11-01",
 endDate:"2026-11-07",rhythmKey:parseRhythmKey("BUILD"),createdAt:at,updatedAt:at,
});
const input={code:"W01A",ordinal:1,startDate:"2026-11-01",endDate:"2026-11-07",
 rhythmKey:"SHOWCASE",expectedUpdatedAt:at,idempotencyKeyHash:"hash-for-local-test",
 requestFingerprint:"fingerprint-for-local-test"};
function harness(scope:"GLOBAL"|"CENTER",id:TermWeek["id"]=weekId){
 const original=week(id,scope==="GLOBAL"?globalId:centerTermId);
 let actual=original,replay:TermWeek|null=null,writes=0,events=0;
 const repository={
  findTermById:(termId:Term["id"])=>Promise.resolve(termId===globalId?term(globalId,"GLOBAL"):
   termId===centerTermId?term(centerTermId,"CENTER"):null),
  findTermWeekById:(requested:TermWeek["id"])=>Promise.resolve(requested===original.id?actual:null),
  replayUpdatedTermWeek:()=>Promise.resolve(replay),
  updateTermWeekWithAuditAndReceipt:(updated:TermWeek,expected:string,event:unknown)=>{
   expect(expected).toBe(at);expect(event).toBeDefined();
   writes++;events++;actual=updated;replay=updated;
   return Promise.resolve();
  },
 } as unknown as OperatingCycleRepository;
 const service=new OperatingCycleService(repository,{} as ActiveCenterProvider,()=>new Date("2026-10-31T01:00:00Z"));
 return {service,record:()=>actual,writes:()=>writes,events:()=>events,setReplay:(v:TermWeek)=>{replay=v;}};
}
describe("PAP-1197 HO Global TermWeek update",()=>{
 it("uses canonical id, audited CAS and idempotent replay",async()=>{
  const h=harness("GLOBAL");
  const first=await h.service.updateGlobalTermWeekWithAudit(context,weekId,input);
  expect(first).toMatchObject({id:weekId,termId:globalId,code:"W01A",rhythmKey:"SHOWCASE"});
  expect(first.updatedAt).not.toBe(at);
  expect(h.writes()).toBe(1);expect(h.events()).toBe(1);
  expect(await h.service.updateGlobalTermWeekWithAudit(context,weekId,input)).toEqual(first);
  expect(h.writes()).toBe(1);
 });
 it("does not update a Center TermWeek or allow Center-scoped replay",async()=>{
  const h=harness("CENTER");
  await expect(h.service.updateGlobalTermWeekWithAudit(context,weekId,input))
   .rejects.toMatchObject({httpStatus:404});
  h.setReplay(week(weekId,centerTermId));
  await expect(h.service.updateGlobalTermWeekWithAudit(context,weekId,input))
   .rejects.toMatchObject({httpStatus:404});
  expect(h.writes()).toBe(0);
 });
 it("rejects stale CAS and foreign replay identities",async()=>{
  const h=harness("GLOBAL");
  await expect(h.service.updateGlobalTermWeekWithAudit(context,weekId,{
   ...input,expectedUpdatedAt:"2026-10-30T00:00:00.000Z",
  })).rejects.toMatchObject({httpStatus:409});
  h.setReplay(week(otherWeekId,globalId));
  await expect(h.service.updateGlobalTermWeekWithAudit(context,weekId,input))
   .rejects.toMatchObject({httpStatus:404});
  expect(h.writes()).toBe(0);
 });
});
