// PAP-1539 / PAP-1362 / PLT-BILL-HO.
// Keep explicitly granted HO GLOBAL Bill identity outside Founder auto-expansion.
import {describe,expect,it,vi} from "vitest";
import {
 PERMISSION_REGISTRY,EXPLICIT_ONLY_PERMISSION_KEYS,getPermissionDefinition,
} from "../src/modules/access-control/domain/permission-registry";
import {AccessRepository} from "../src/modules/access-control/infrastructure/d1/access-repository";

const roleId="019a01a1-1111-7000-8000-111111111111";
const userId="019a01a1-1111-7000-8000-222222222222" as never;
const at="2026-11-06T07:00:00.000Z";
const sensitive="identity.bill_subject.global_view";
const founder={
 role_id:roleId,role_key:"founder",role_type:"system" as const,
 scope_type:"GLOBAL" as const,scope_id:null,permission_key:null,
};
const distinct={
 role_id:"019a01a1-1111-7000-8000-333333333333",
 role_key:"bill-identity-global",role_type:"custom" as const,
 scope_type:"GLOBAL" as const,scope_id:null,permission_key:sensitive,
};
function repoFor(rows:unknown[]){
 const all=vi.fn().mockResolvedValue({results:rows});
 const bind=vi.fn().mockReturnValue({all});
 const prepare=vi.fn().mockReturnValue({bind});
 return {repository:new AccessRepository({prepare} as never),prepare,bind};
}

describe("PAP-1539 explicit-only HO Bill subject access",()=>{
 it("registers the separately scoped privilege, without merging financial authority",()=>{
  const d=getPermissionDefinition(sensitive);
  expect(d).not.toBeNull();
  expect(d?.allowedScopes).toEqual(["GLOBAL"]);
  expect(d?.surfaceApplicability).toBe("BO"); // Core HO Founder RPC shares BO ACL registry transport.
  expect(d?.accessKind).toBe("read");
  expect(EXPLICIT_ONLY_PERMISSION_KEYS.has(sensitive)).toBe(true);
  expect(EXPLICIT_ONLY_PERMISSION_KEYS.has("billing.view")).toBe(false);
  expect(PERMISSION_REGISTRY.filter(r=>r.key===sensitive)).toHaveLength(1);
 });
 it("does not synthesize sensitive identity permission from Founder GLOBAL",async()=>{
  const {repository,bind}=repoFor([founder]);
  const grants=await repository.listEffectiveGrants(userId,at);
  expect(grants.some(g=>g.permissionKey==="billing.view")).toBe(true);
  expect(grants.some(g=>g.permissionKey===sensitive)).toBe(false);
  expect(bind).toHaveBeenCalledWith(userId,at,at);
 });
 it("allows an explicit GLOBAL custom grant only as a separate grant source",async()=>{
  const {repository}=repoFor([founder,distinct]);
  const grants=await repository.listEffectiveGrants(userId,at);
  const identity=grants.filter(g=>g.permissionKey===sensitive);
  expect(identity).toHaveLength(1);
  expect(identity[0]?.roleType).toBe("custom");
  expect(identity[0]?.scopeType).toBe("GLOBAL");
  expect(identity[0]?.roleKey).toBe("bill-identity-global");
 });
 it("does not claim sensitive permission in synthetic Founder role details",async()=>{
  const first=vi.fn().mockResolvedValue({
   id:roleId,roleKey:"founder",displayName:"Founder",roleType:"system",
   status:"active",description:null,createdAt:at,updatedAt:at,
  });
  const bind=vi.fn().mockReturnValue({first});
  const prepare=vi.fn().mockReturnValue({bind});
  const repository=new AccessRepository({prepare} as never);
  const detail=await repository.getRoleDetail(roleId as never);
  expect(detail?.permissionKeys).toContain("billing.view");
  expect(detail?.permissionKeys).not.toContain(sensitive);
 });
});
