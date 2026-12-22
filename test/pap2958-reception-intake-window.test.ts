import { expect, it } from "vitest";
import { hasCurrentReceptionWindow } from "../src/modules/workforce/application/reception-intake-window";

type Args = Parameters<typeof hasCurrentReceptionWindow>;
const scope = {centerId:"qa", workDate:"2026-12-20", shiftTemplateId:"evening", assignmentId:"shift"} as Args[3];
const principal = {staffMemberId:"staff"} as Args[2];
const at = (time:string) => scope.workDate + "T" + time;
const slots = {resolveOwnFrontDeskAssignment: () => Promise.resolve({
  slot:{key:scope}, assignmentId:scope.assignmentId,
})} as unknown as Args[0];
const work: Args[1] = {resolve: assignmentId => Promise.resolve<Awaited<ReturnType<Args[1]["resolve"]>>>({
  assignmentId, reconciliationRequired:false, timeBasis:"SHIFT_TEMPLATE", coverageMode:"CUSTOM_RANGE",
  windows:[{startsLocal:at("17:30"), endsLocal:at("18:00"), sourceType:"CUSTOM_RANGE", sourceIds:[]}],
})};

it("PAP-2958 applies the effective interval including start and excluding end", async () => {
  const run = (time:string) => hasCurrentReceptionWindow(slots,work,principal,scope,()=>at(time));
  expect(await run("17:29")).toBe(false);
  expect(await run("17:30")).toBe(true);
  expect(await run("17:59")).toBe(true);
  expect(await run("18:00")).toBe(false);
});

it("PAP-2958 never infers coverage between sessions or from unresolved work", async () => {
  const day = await work.resolve(scope.assignmentId);
  const split: Args[1] = {resolve:()=>Promise.resolve<Awaited<ReturnType<Args[1]["resolve"]>>>({...day,windows:[...day.windows,
    {startsLocal:at("19:00"),endsLocal:at("20:00"),sourceType:"SESSION",sourceIds:[]} ]})};
  expect(await hasCurrentReceptionWindow(slots,split,principal,scope,()=>at("18:30"))).toBe(false);
  const unresolved = {resolve:()=>Promise.resolve({...day,reconciliationRequired:true})};
  expect(await hasCurrentReceptionWindow(slots,unresolved,principal,scope,()=>at("17:45"))).toBe(false);
});

it("PAP-2958 requires fresh own assignment identity and Center day",async()=>{
  const now = () => at("17:35");
  const absent = {resolveOwnFrontDeskAssignment:()=>Promise.resolve(null)};
  expect(await hasCurrentReceptionWindow(absent,work,principal,scope,now)).toBe(false);
  expect(await hasCurrentReceptionWindow(slots,work,principal,{...scope,centerId:"other" as Args[3]["centerId"]},now)).toBe(false);
  expect(await hasCurrentReceptionWindow(slots,work,principal,{...scope,assignmentId:"new" as Args[3]["assignmentId"]},now)).toBe(false);
  expect(await hasCurrentReceptionWindow(slots,work,principal,scope,()=>"2026-12-21T17:35")).toBe(false);
});
