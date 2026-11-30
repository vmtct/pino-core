import {describe,it,expect,vi} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {PersonViewBoundSessionIssuer} from "../src/modules/access-control/application/person-view-bound-session-issuer";
import {parsePersonViewSelection,type PersonViewEligibleContext} from "../src/modules/access-control/application/person-view-eligibility";
import type {StaffPasswordService} from "../src/modules/access-control/application/staff-password-service";
import type {PersonViewSessionRepository} from "../src/modules/access-control/infrastructure/d1/person-view-session-repository";
const now="2026-11-29T08:20:00.000Z";
const actorUserId=createCanonicalId<"access_user">(),personId=createCanonicalId<"person">(),studentId=createCanonicalId<"student_profile">();
const selection=parsePersonViewSelection({personId,actorId:studentId,actorKind:"STUDENT",surface:"PINER",program:"AFTERSCHOOL",studentId});
const target:PersonViewEligibleContext={selection,readScope:{kind:"PINER_PRIVATE_PORTFOLIO",program:"AFTERSCHOOL",subjectPersonId:personId,studentId},subjectAccessUserId:null};
const actor={userId:actorUserId,externalProvider:"local_password"} as Awaited<ReturnType<StaffPasswordService["resolve"]>>;
const binding={originSessionId:createCanonicalId<"staff_session">(),actorUserId,originExpiresAt:"2026-11-29T09:20:00.000Z"};
const ctx=createRequestContext("development"),input={selection,password:"synthetic",reason:"Synthetic support"};
function harness(){
  const capture=vi.fn().mockResolvedValue(binding),isLive=vi.fn().mockResolvedValue(true);
  const resolve=vi.fn<StaffPasswordService["resolve"]>().mockResolvedValue(actor);
  const verifyCurrentPassword=vi.fn<StaffPasswordService["verifyCurrentPassword"]>().mockResolvedValue({userId:actorUserId,verifiedAt:now,proofRef:"staff-password-verification:"+createCanonicalId<"staff_password_verification">()});
  const requireEligible=vi.fn().mockResolvedValue(target);
  const issueBound=vi.fn<PersonViewSessionRepository["issueBound"]>().mockResolvedValue(undefined);
  return {capture,isLive,resolve,verifyCurrentPassword,requireEligible,issueBound,issuer:new PersonViewBoundSessionIssuer({resolve,verifyCurrentPassword},{requireEligible},{capture,isLive},{issueBound},()=>new Date(now))};
}
describe("PAP-2454 isolated bound issuer composition",()=>{
  it("captures exact ordinary origin twice and returns secret only after atomic bound persistence",async()=>{
    const h=harness(),out=await h.issuer.issue(ctx,"synthetic-normal",input);
    expect(h.capture.mock.calls).toEqual([["synthetic-normal"],["synthetic-normal"]]);
    expect(h.issueBound).toHaveBeenCalledTimes(1);
    const args=h.issueBound.mock.calls[0]!;
    expect(args[1].sessionId).toBe(out.sessionId);
    expect(args[2]).toMatch(/^[0-9a-f]{64}$/);
    expect(args[2]).not.toBe(out.launch);
    expect(args[3]).toEqual(binding);
    expect(Object.keys(out).sort()).toEqual(["expiresAt","launch","sessionId","surface"]);
  });
  it("denies origin replacement, expiry, revocation, or persistence failure",async()=>{
    const changed=harness();changed.capture.mockResolvedValueOnce(binding).mockResolvedValueOnce({...binding,originSessionId:createCanonicalId<"staff_session">()});
    await expect(changed.issuer.issue(ctx,"synthetic-normal",input)).rejects.toThrow();expect(changed.issueBound).not.toHaveBeenCalled();
    const short=harness();short.capture.mockResolvedValue({...binding,originExpiresAt:"2026-11-29T08:30:00.000Z"});
    await expect(short.issuer.issue(ctx,"synthetic-normal",input)).rejects.toThrow();expect(short.issueBound).not.toHaveBeenCalled();
    const revoked=harness();revoked.isLive.mockResolvedValue(false);
    await expect(revoked.issuer.issue(ctx,"synthetic-normal",input)).rejects.toThrow();expect(revoked.issueBound).not.toHaveBeenCalled();
    const failed=harness();failed.issueBound.mockRejectedValue(new Error("atomic failure"));
    await expect(failed.issuer.issue(ctx,"synthetic-normal",input)).rejects.toThrow("atomic failure");
  });
});
