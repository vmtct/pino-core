// PAP-1539 / PAP-1362 / PLT-BILL-HO.
// Guard contract. This source does not grant a permission or enable PII.
import {describe,expect,it,vi} from "vitest";
import {BillGlobalIdentityGrantReader,BILL_GLOBAL_IDENTITY_PERMISSION}
  from "../src/modules/access-control/application/bill-global-identity-grant";

const userId="019a01a1-1111-7000-8000-111111111111" as never;
const at="2026-11-06T07:00:00.000Z";
describe("PAP-1539 independent GLOBAL Bill identity proof",()=>{
  it("fails closed when no separately authorized GLOBAL identity role exists",async()=>{
    const first=vi.fn().mockResolvedValue(null);
    const bind=vi.fn().mockReturnValue({first});
    const prepare=vi.fn().mockReturnValue({bind});
    const reader=new BillGlobalIdentityGrantReader({prepare} as never);
    expect(await reader.hasIndependentFounderGlobalGrant(userId,at)).toBe(false);
    expect(bind).toHaveBeenCalledWith(userId,at,at,at,at,BILL_GLOBAL_IDENTITY_PERMISSION);
  });
  it("requires both an active Founder role and separate custom permission grant",async()=>{
    const first=vi.fn().mockResolvedValue({authorized:1});
    const bind=vi.fn().mockReturnValue({first});
    const prepare=vi.fn().mockReturnValue({bind});
    const reader=new BillGlobalIdentityGrantReader({prepare} as never);
    expect(await reader.hasIndependentFounderGlobalGrant(userId,at)).toBe(true);
    const sql=prepare.mock.calls[0]?.[0] as string;
    expect(sql).toContain("founder_role.role_key = 'founder'");
    expect(sql).toContain("founder_role.role_type = 'system'");
    expect(sql).toContain("identity_role.role_type = 'custom'");
    expect(sql).toContain("p.permission_key = ?");
    expect(sql).toContain("u.status = 'active'");
    expect(sql.match(/scope_type = 'GLOBAL'/g)).toHaveLength(2);
    expect(sql.match(/effective_until IS NULL/g)).toHaveLength(2);
    expect(sql).not.toContain("listEffectiveGrants");
    expect(sql).not.toContain("INSERT");
    expect(sql).not.toContain("UPDATE");
  });
  it("does not execute DB query for malformed time bounds",async()=>{
    const prepare=vi.fn();
    const reader=new BillGlobalIdentityGrantReader({prepare} as never);
    for(const invalid of ["","2026-11-06","invalid","2026-99-99T00:00:00Z"]){
      expect(await reader.hasIndependentFounderGlobalGrant(userId,invalid)).toBe(false);
    }
    expect(prepare).not.toHaveBeenCalled();
  });
  it("never confuses a row lacking explicit positive proof with permission",async()=>{
    for(const result of [null,{authorized:0},{authorized:2},{authorized:null}]){
      const first=vi.fn().mockResolvedValue(result);
      const reader=new BillGlobalIdentityGrantReader({
        prepare:()=>({bind:()=>({first})}),
      } as never);
      expect(await reader.hasIndependentFounderGlobalGrant(userId,at)).toBe(false);
    }
  });
});
