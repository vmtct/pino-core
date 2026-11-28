import {expect,it,vi} from "vitest";
import {readReceptionWishCount,shiftMinute} from "../src/transport/tos/reception-wish-count";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import type {RequestContext} from "../src/app/request-context";
import type {AccessPrincipal,StaffMemberAccessProof} from "../src/modules/access-control/domain/types";
const id=(n:number)=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
const principal:AccessPrincipal={userId:parseCanonicalId<"access_user">(id(1)),staffMemberId:parseCanonicalId<"staff_member">(id(2)),externalProvider:"staff_pin",externalSubject:"qa",email:"qa@example.invalid"};
const proof:StaffMemberAccessProof={staffMemberId:principal.staffMemberId!,active:true};
const context={environment:"staging",actor:{actorType:"user",actorId:principal.userId}} as RequestContext;
const scope={centerId:id(3),workDate:"2026-11-27"},request={path:"pinoria/pls-wish/reception-count",method:"GET",body:scope};
function fixture(){
 const access={authorizeSurface:vi.fn(()=>Promise.resolve(undefined)),authorize:vi.fn(()=>Promise.resolve(undefined))};
 const windows=vi.fn<()=>Promise<{startsAt:string;endsAt:string}[]|null>>(()=>Promise.resolve([{startsAt:"2026-11-27T11:00:00.000Z",endsAt:"2026-11-27T14:00:00.000Z"}]));
 const count={countReceptionSupported:vi.fn(()=>Promise.resolve(2))};
 return {access,windows,count};
}
it("PAP-2431 count is aggregate-only and resolves server windows after exact Center authorization",async()=>{
 const d=fixture();
 expect(await readReceptionWishCount(d,context,principal,proof,request)).toEqual({status:200,body:{data:{...scope,supportedCount:2}}});
 expect(d.access.authorize).toHaveBeenCalledWith(principal,"pinoria.wish.view",{centerId:scope.centerId});
 expect(d.windows).toHaveBeenCalledWith(principal,scope);
 expect(d.count.countReceptionSupported).toHaveBeenCalledWith(scope.centerId,await d.windows());
 d.windows.mockResolvedValueOnce(null);d.count.countReceptionSupported.mockClear();
 expect(await readReceptionWishCount(d,context,principal,proof,request)).toMatchObject({body:{data:{supportedCount:null}}});
 expect(d.count.countReceptionSupported).not.toHaveBeenCalled();
});
it("PAP-2431 rejects untrusted date/time, actor, environment, method and Center denial before ledger",async()=>{
 const d=fixture();
 for(const b of [{...scope,startsAt:"2026-11-27T11:00:00.000Z"},{...scope,workDate:"2026-02-30"},{...scope,centerId:"not-id"}])await expect(readReceptionWishCount(d,context,principal,proof,{...request,body:b})).rejects.toMatchObject({httpStatus:400});
 await expect(readReceptionWishCount(d,{...context,environment:"production"},principal,proof,request)).rejects.toMatchObject({httpStatus:403});
 await expect(readReceptionWishCount(d,context,principal,null,request)).rejects.toMatchObject({httpStatus:403});
 await expect(readReceptionWishCount(d,context,{...principal,externalProvider:"support"},proof,request)).rejects.toMatchObject({httpStatus:403});
 await expect(readReceptionWishCount(d,context,principal,proof,{...request,method:"POST"})).rejects.toMatchObject({httpStatus:405});
 d.access.authorize.mockRejectedValueOnce(Error("denied"));
 await expect(readReceptionWishCount(d,context,principal,proof,request)).rejects.toThrow("denied");
 expect(d.windows).not.toHaveBeenCalled();expect(d.count.countReceptionSupported).not.toHaveBeenCalled();
});
it("PAP-2431 accepts only exact-date minute windows, never truncates seconds or crosses dates",()=>{
 expect(shiftMinute(scope.workDate,"2026-11-27T18:00:00")).toBe("18:00");
 expect(shiftMinute(scope.workDate,"2026-11-27T18:00")).toBe("18:00");
 for(const value of ["2026-11-28T00:00","18:00","2026-11-27T18:00:01","2026-11-27T18:00Z"])expect(shiftMinute(scope.workDate,value)).toBeNull();
});
