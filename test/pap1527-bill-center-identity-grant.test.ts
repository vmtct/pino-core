// PAP-1527 / PLT-BILL-HO — Center/identity permission proof only.
import {describe,expect,it,vi} from "vitest";
import {BillCenterIdentityGrantReader,BILL_CENTER_IDENTITY_PERMISSIONS}
  from "../src/modules/billing/application/bill-center-identity-grant";

const userId="019a01a1-1111-7000-8000-111111111111" as never;
const centerId="019a01a1-1111-7000-8000-222222222222" as never;
const at="2026-11-06T07:00:00.000Z";
describe("PAP-1527 BO assigned-Center Bill identity proof",()=>{
  it("does not infer identity from billing.view or no grant",async()=>{
    const first=vi.fn().mockResolvedValue(null);
    const bind=vi.fn().mockReturnValue({first});
    const prepare=vi.fn().mockReturnValue({bind});
    const reader=new BillCenterIdentityGrantReader({prepare} as never);
    expect(await reader.canDisclose(userId,centerId,"parent",at)).toBe(false);
    expect(bind).toHaveBeenCalledWith(userId,centerId,at,at,centerId,at,at,"identity.parent_directory.view");
  });
  it("checks Manager role, exact Center twice and independently assigned kind permission",async()=>{
    const first=vi.fn().mockResolvedValue({allowed:1});
    const bind=vi.fn().mockReturnValue({first});
    const prepare=vi.fn().mockReturnValue({bind});
    const reader=new BillCenterIdentityGrantReader({prepare} as never);
    expect(await reader.canDisclose(userId,centerId,"student",at)).toBe(true);
    expect(bind).toHaveBeenCalledWith(userId,centerId,at,at,centerId,at,at,BILL_CENTER_IDENTITY_PERMISSIONS.student);
    const sql=prepare.mock.calls[0]?.[0] as string;
    expect(sql).toContain("mr.role_key='manager'");
    expect(sql).toContain("mr.role_type='system'");
    expect(sql.match(/scope_type='CENTER'/g)).toHaveLength(2);
    expect(sql).toContain("p.permission_key=?");
    expect(sql).not.toContain("billing.view");
    expect(sql).not.toContain("INSERT");
    expect(sql).not.toContain("UPDATE");
  });
  it("fails closed for invalid input before reading the DB",async()=>{
    const prepare=vi.fn();
    const reader=new BillCenterIdentityGrantReader({prepare} as never);
    expect(await reader.canDisclose(userId,centerId,"parent","bad")).toBe(false);
    expect(await reader.canDisclose(userId,centerId,"other" as never,at)).toBe(false);
    expect(prepare).not.toHaveBeenCalled();
  });
  it("rejects ambiguous or missing evidence",async()=>{
    for(const record of [null,{allowed:0},{allowed:2},{allowed:null}]){
      const reader=new BillCenterIdentityGrantReader({
        prepare:()=>({bind:()=>({first:()=>Promise.resolve(record)})}),
      } as never);
      expect(await reader.canDisclose(userId,centerId,"parent",at)).toBe(false);
    }
  });
});
