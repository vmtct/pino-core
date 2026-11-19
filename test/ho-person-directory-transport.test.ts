import {env} from "cloudflare:test";
import {describe,it,expect,vi} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {dispatchHoPersonTransport,HO_PERSON_VIEW} from "../src/transport/ho/person-directory-transport";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
const id=createCanonicalId<"access_user">();
const principal:AccessPrincipal={userId:id,staffMemberId:null,email:"qa@pino.invalid",externalProvider:"local_password",externalSubject:"local-password:"+id};
const rejected=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403});
describe("PAP-2175 unmounted HO transport contract",()=>{
 it("authorizes dedicated global read before/after query, rejects malformed and writes",async()=>{
 const access={authorizeFounderHo:vi.fn(async()=>{}),authorize:vi.fn(async()=>{})};
 const req=(path:string,method="GET")=>dispatchHoPersonTransport(env,access,principal,{path,method});
 const result=await req("identity/persons?limit=1&q=absent");
 expect(result).toMatchObject({status:200,body:{data:{items:[]}}});
 expect(access.authorizeFounderHo).toHaveBeenCalledTimes(2);
 expect(access.authorize).toHaveBeenCalledWith(principal,HO_PERSON_VIEW,{});
 for(const path of ["identity/persons?limit=0","identity/persons?limit=1&limit=2","identity/persons?centerId=anything","identity/persons/not-a-uuid"])await expect(req(path)).rejects.toMatchObject({httpStatus:400});
 await expect(req("identity/persons","POST")).rejects.toMatchObject({httpStatus:405});
 expect(await req("identity/mytime-guests")).toBeNull();
 });
 it("denies wrong session, missing Founder or missing capability before projection and late revocation",async()=>{
 const founder=vi.fn(async()=>{}),cap=vi.fn(async()=>{});
 const access={authorizeFounderHo:founder,authorize:cap};
 const request={path:"identity/persons",method:"GET"};
 await expect(dispatchHoPersonTransport(env,access,{...principal,externalProvider:"support"},request)).rejects.toMatchObject({httpStatus:403});
 expect(founder).not.toHaveBeenCalled();
 founder.mockRejectedValueOnce(rejected());await expect(dispatchHoPersonTransport(env,access,principal,request)).rejects.toMatchObject({httpStatus:403});
 expect(cap).not.toHaveBeenCalled();
 cap.mockRejectedValueOnce(rejected());await expect(dispatchHoPersonTransport(env,access,principal,request)).rejects.toMatchObject({httpStatus:403});
 founder.mockResolvedValueOnce(undefined).mockRejectedValueOnce(rejected());
 await expect(dispatchHoPersonTransport(env,access,principal,request)).rejects.toMatchObject({httpStatus:403});
 });
});
