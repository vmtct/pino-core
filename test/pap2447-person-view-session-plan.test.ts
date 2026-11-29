import { describe, expect, it } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { parsePersonViewSelection, type PersonViewEligibleContext } from "../src/modules/access-control/application/person-view-eligibility";
import { planPersonViewIssue, planPersonViewActivation, planPersonViewRevocation, hasCurrentPersonViewReadPlan } from "../src/modules/access-control/domain/person-view-session-plan";

const now="2026-11-29T03:00:00.000Z",start="2026-11-29T03:00:01.000Z",end="2026-11-29T03:15:00.000Z";
const actorUserId=createCanonicalId<"access_user">(),personId=createCanonicalId<"person">(),studentId=createCanonicalId<"student_profile">();
const target:PersonViewEligibleContext={selection:parsePersonViewSelection({personId,actorId:studentId,actorKind:"STUDENT",surface:"PINER",program:"AFTERSCHOOL",studentId}),readScope:{kind:"PINER_PRIVATE_PORTFOLIO",program:"AFTERSCHOOL",subjectPersonId:personId,studentId},subjectAccessUserId:null};
const authority={actorUserId,target};
const proof={userId:actorUserId,verifiedAt:now,proofRef:"staff-password-verification:"+createCanonicalId<"staff_password_verification">()};
const input={sessionId:createCanonicalId<"person_view_session">(),authority,proof,reason:"Synthetic support",now};

describe("PAP-2447 isolated session lifecycle plans",()=>{
  it("requires fresh same-actor step-up; binds exact context and absolute TTL",()=>{
    const s=planPersonViewIssue(input)!;
    expect(s).toMatchObject({state:"PENDING_LAUNCH",version:1,expiresAt:end,actorUserId,target});
    expect(Object.isFrozen(s.target.selection)).toBe(true);
    expect(planPersonViewIssue({...input,proof:{...proof,userId:createCanonicalId<"access_user">()}})).toBeNull();
    expect(planPersonViewIssue({...input,proof:{...proof,verifiedAt:"2026-11-29T02:58:59.000Z"}})).toBeNull();
    expect(planPersonViewIssue({...input,proof:{...proof,verifiedAt:start}})).toBeNull();
    expect(planPersonViewIssue({...input,proof:{...proof,proofRef:"not-a-proof"}})).toBeNull();
    expect(planPersonViewIssue({...input,reason:" " })).toBeNull();
  });
  it("allows one activation plan and binds CAS to original version; no expiry extension",()=>{
    const s=planPersonViewIssue(input)!;
    expect(hasCurrentPersonViewReadPlan(s,authority,now)).toBe(false);
    const a=planPersonViewActivation(s,authority,start)!;
    expect(a.expected).toEqual({sessionId:s.sessionId,version:1,state:"PENDING_LAUNCH"});
    expect(a.next).toMatchObject({state:"ACTIVE",version:2,expiresAt:end,activatedAt:start});
    expect(a.audit).toBe("PERSON_VIEW_ACTIVATED");
    expect(planPersonViewActivation(a.next,authority,start)).toBeNull();
    expect(planPersonViewActivation(s,authority,end)).toBeNull();
    expect(hasCurrentPersonViewReadPlan(a.next,authority,"2026-11-29T03:14:59.999Z")).toBe(true);
    expect(hasCurrentPersonViewReadPlan(a.next,authority,end)).toBe(false);
  });
  it("fails closed on current authority loss, actor or scope change, and durable revoke plan",()=>{
    const s=planPersonViewIssue(input)!;
    const a=planPersonViewActivation(s,authority,start)!.next;
    const other={...authority,actorUserId:createCanonicalId<"access_user">()};
    const changed:CurrentPersonViewAuthorityForTest={...authority,target:{...target,readScope:{kind:"PINER_PRIVATE_PORTFOLIO",program:"AFTERSCHOOL",subjectPersonId:createCanonicalId<"person">(),studentId}}};
    for(const current of [null,other,changed]){
      expect(planPersonViewActivation(s,current,start)).toBeNull();
      expect(hasCurrentPersonViewReadPlan(a,current,start)).toBe(false);
    }
    expect(planPersonViewRevocation(a,other.actorUserId,start)).toBeNull();
    const r=planPersonViewRevocation(a,actorUserId,end)!;
    expect(r.expected).toMatchObject({state:"ACTIVE",version:2});
    expect(r.next).toMatchObject({state:"REVOKED",version:3,revokedAt:end});
    expect(hasCurrentPersonViewReadPlan(r.next,authority,end)).toBe(false);
    expect(planPersonViewRevocation(r.next,actorUserId,end)).toBeNull();
    expect(planPersonViewActivation(planPersonViewRevocation(s,actorUserId,start)!.next,authority,start)).toBeNull();
  });
});
type CurrentPersonViewAuthorityForTest=Parameters<typeof planPersonViewActivation>[1] & object;
