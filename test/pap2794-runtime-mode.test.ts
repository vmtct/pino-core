import {describe,expect,it} from "vitest";
import {resolveSubscriptionUnitWriteMode,readSubscriptionUnitWriteMode} from "../src/modules/membership/application/subscription-unit-runtime-mode";
import {saleActivationGuardDraft} from "../ops/pap2794-sale-activation-guard-draft";
import {serviceUnitWriteFenceDraft} from "../ops/pap2796-service-unit-write-fence-draft";
import {contractualRecurringSourceSql} from "../src/modules/participation/application/contractual-recurring-admission";
import {contractualSwapSourceSql} from "../src/modules/participation/application/contractual-occurrence-swap-admission";
import type {SqlExecutor} from "../src/platform/persistence/sql-executor";

const guards=[
 {name:"service_unit_retired_insert_guard",tbl_name:"service_unit_movements",sql:serviceUnitWriteFenceDraft},
 {name:"subscription_activate_guard",tbl_name:"subscriptions",sql:saleActivationGuardDraft[1]},
 {name:"participation_contractual_recurring_guard",tbl_name:"session_participations",sql:"CREATE TRIGGER participation_contractual_recurring_guard BEFORE INSERT ON session_participations WHEN NEW.participation_basis='RECURRING' AND NEW.commercial_consequence='NO_SERVICE_UNIT' AND NOT EXISTS("+contractualRecurringSourceSql("TRIGGER")+") BEGIN SELECT RAISE(ABORT,'PARTICIPATION_SOURCE_CONFLICT'); END"},
 {name:"participation_contractual_swap_guard",tbl_name:"session_participations",sql:"CREATE TRIGGER participation_contractual_swap_guard BEFORE INSERT ON session_participations WHEN NEW.participation_basis='OCCURRENCE_SWAP' AND NEW.commercial_consequence='NO_SERVICE_UNIT' AND NOT EXISTS("+contractualSwapSourceSql("TRIGGER")+") BEGIN SELECT RAISE(ABORT,'PARTICIPATION_SOURCE_CONFLICT'); END"},
];
describe("PAP-2794/2796 runtime cutover authority",()=>{
 it("does not turn on the new writers during compatibility-only migration",()=>{
  expect(resolveSubscriptionUnitWriteMode("staging",[])).toBe("LEGACY_COMPATIBILITY");
  expect(resolveSubscriptionUnitWriteMode("staging",guards.slice(1))).toBe("LEGACY_COMPATIBILITY");
  expect(resolveSubscriptionUnitWriteMode("production",guards.slice(1))).toBe("LEGACY_COMPATIBILITY");
 });
 it("admits only complete compatible Staging schema with the durable fence",()=>{
  expect(resolveSubscriptionUnitWriteMode("staging",guards)).toBe("RETIRED");
  expect(resolveSubscriptionUnitWriteMode("development",guards)).toBe("RETIRED");
  expect(()=>resolveSubscriptionUnitWriteMode("production",guards)).toThrow("cutover schema is not ready");
 });
 it("fails closed for partial or incorrect guards; never falls back to legacy writes",()=>{
  for(const index of [1,2,3])expect(()=>resolveSubscriptionUnitWriteMode("staging",guards.filter((_,i)=>i!==index))).toThrow("cutover schema is not ready");
  for(const index of [0,1,2,3]){
   expect(()=>resolveSubscriptionUnitWriteMode("staging",guards.map((g,i)=>i===index?{...g,sql:"CREATE TRIGGER counterfeit"}:g))).toThrow("cutover schema is not ready");
   expect(()=>resolveSubscriptionUnitWriteMode("staging",guards.map((g,i)=>i===index?{...g,tbl_name:"unrelated"}:g))).toThrow("cutover schema is not ready");
  }
  expect(()=>resolveSubscriptionUnitWriteMode("staging",[...guards,guards[0]!])).toThrow("cutover schema is not ready");
 });
 it("uses one bounded live schema read, no data writes, no cache or request flag",async()=>{
  let snapshot=guards.slice(1),reads=0;
  const executor={prepare:(sql:string)=>{expect(sql).toMatch(/^SELECT name,tbl_name,sql FROM sqlite_master/);reads++;return{bind:(...names:string[])=>{expect(names).toEqual(guards.map(g=>g.name));return{all:()=>Promise.resolve({results:snapshot})};}};}} as unknown as SqlExecutor;
  expect(await readSubscriptionUnitWriteMode(executor,"staging")).toBe("LEGACY_COMPATIBILITY");
  snapshot=guards;
  expect(await readSubscriptionUnitWriteMode(executor,"staging")).toBe("RETIRED");
  expect(reads).toBe(2);
 });
});
