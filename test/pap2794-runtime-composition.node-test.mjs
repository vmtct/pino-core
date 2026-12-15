import {readFileSync} from "node:fs";
import {describe,it} from "node:test";
import assert from "node:assert/strict";

describe("PAP-2794 runtime writer composition",()=>{
 it("mounts only the existing authenticated Sale and Membership commands through durable schema mode",()=>{
  const billing=readFileSync("src/transport/bo/billing-transport.ts","utf8"),learner=readFileSync("src/transport/bo/learner-lifecycle-transport.ts","utf8"),specialty=readFileSync("src/transport/bo/specialty-foundation-transport.ts","utf8");
  assert.ok(billing.includes('await access.authorize(principal,"billing.manage",{centerId,pathId:pathProgramId})'));
  assert.ok(billing.includes('const createSale=mode==="RETIRED"?service.createContractualSale.bind(service):service.createSale.bind(service)'));
  for(const writer of ["createAndActivate","createRenewal","supersede","grantServiceUnits"])assert.ok(learner.includes("new SubscriptionService(db,undefined,await readSubscriptionUnitWriteMode(db,context.environment))."+writer+"("));
  assert.ok(specialty.includes("new SpecialtyFoundationService(env.DB,undefined,await readSubscriptionUnitWriteMode(env.DB,context.environment))"));
 });
 it("uses the same mode for PRESENT and ABSENT, while preserving independent Open Studio and registration flows",()=>{
  const day=readFileSync("src/transport/tos/day-of-learning-transport.ts","utf8");
  assert.ok(day.includes("new ParticipationSettlementService(db,undefined,await readSubscriptionUnitWriteMode(db,context.environment))"));
  assert.ok(day.includes('contractualSettlements.settleWithDiary(context,{...settlement,attendanceStatus:"PRESENT",diary})'));
  assert.ok(day.includes('contractualSettlements.settle(context,{...settlement,attendanceStatus:"ABSENT"})'));
  assert.ok(day.includes("new OpenStudioClaimSettlementService(db)"));
  assert.ok(day.includes("new FirstAttendancePromotionService(db)"));
  assert.ok(day.indexOf('await permit(access,principal,surface,"session.participation.manage",resource)')<day.indexOf("const contractualSettlements="));
 });
});
