// PAP-1423 / PAP-1362 / PLT-BILL-HO: integration protection for shared HO route.
// Both independent Core feature branches used to modify the same transport file.
// This regression locks the composed read behavior; it never authorizes PII.
/// <reference types="vite/client" />
import {describe,expect,it} from "vitest";
// The Cloudflare Vitest pool runs inside /bundle without checkout files.
// Vite raw imports embed source at transform time for this structural contract test.
import ho from "../src/transport/ho/billing-transport.ts?raw";
import bo from "../src/transport/bo/billing-transport.ts?raw";
import registry from "../src/modules/access-control/domain/permission-registry.ts?raw";
import access from "../src/modules/access-control/infrastructure/d1/access-repository.ts?raw";

describe("PAP-1423 merged Bills Core read contract",()=>{
 it("HO list and detail preserve financial read, guarded subject names, and verified Center",()=>{
  expect(ho).toContain('await access.authorize(principal,"billing.view",{});');
  expect(ho).toContain("await access.authorizeFounderHo(principal);");
  expect(ho).toContain("new BillGlobalIdentityProjection(env.DB)");
  expect(ho).toContain("new BillCenterProvenanceReader(env.DB)");
  expect(ho).toContain("lookupBatch(items.map(item=>item.bill.id))");
  expect(ho).toContain("originCenter:centers.get(item.bill.id)");
  expect(ho).toContain("new BillCenterProvenanceReader(env.DB).lookup(billId)");
  expect(ho).toContain("billSubjects:names.get(billId),originCenter");
  expect(ho).not.toContain("join(' ')+bill.payerParentUserId");
 });
 it("BO checks financial Center and separate independently verified identity",()=>{
  expect(bo).toContain('await access.authorize(principal,"billing.view",{centerId})');
  expect(bo).toContain("new BillTableIdentityProjection(env.DB)");
  expect(bo).toContain(".enrich(page,principal.userId,centerId,new Date().toISOString())");
 });
 it("Founder broad implicit permission cannot confer explicit GLOBAL Bill subjects",()=>{
  expect(registry).toContain('permission("identity.bill_subject.global_view"');
  expect(registry).toContain("EXPLICIT_ONLY_PERMISSION_KEYS");
  expect(access).toContain("if (EXPLICIT_ONLY_PERMISSION_KEYS.has(definition.key)) continue");
  expect(access).toContain('!EXPLICIT_ONLY_PERMISSION_KEYS.has(definition.key)');
 });
});
