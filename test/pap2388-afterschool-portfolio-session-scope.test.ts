import {describe,it,expect,vi} from "vitest";
import {createAfterschoolPortfolioScopeLoader} from "../src/modules/piner-post/application/afterschool-portfolio-session-scope";
import type {ParentAuthService} from "../src/modules/identity/application/parent-auth-service";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
const id=(n:number)=>"018f0000-0000-7000-8000-"+String(n).padStart(12,"0");
const at="2026-11-26T12:00:00.000Z",token="a".repeat(43),selection={studentId:id(1),centerId:id(2)};
const principal={principalType:"PARENT_USER" as const,parentUserId:parseCanonicalId<"parent_user">(id(3)),sessionId:parseCanonicalId<"parent_auth_session">(id(4))};
const summary={parentUserId:principal.parentUserId,sessionId:principal.sessionId,issuedAt:"2026-11-26T11:59:00.000Z",expiresAt:"2026-11-26T12:01:00.000Z"};
const student={student_id:id(1),student_name:"Synthetic",center_id:id(2),center_name:"QA"};
const identity={studentId:id(1),personId:id(5),status:"ACTIVE"};
function harness(students=[student],identities=[identity]){
 const validateParentSession=vi.fn().mockResolvedValue(principal);
 const getParentSessionSummary=vi.fn().mockResolvedValue(summary);
 const auth={validateParentSession,getParentSessionSummary} as unknown as Pick<ParentAuthService,"validateParentSession"|"getParentSessionSummary">;
 const prepare=vi.fn((query:string)=>({bind:()=>({all:()=>Promise.resolve({results:query.includes("WITH linked_students")?students:identities})})}));
 const db={prepare} as unknown as D1Database;
 const load=createAfterschoolPortfolioScopeLoader(db,auth,token,selection,()=>new Date(at));
 return {load,validateParentSession,getParentSessionSummary,prepare};
}
describe("PAP-2388 existing session and scope composition",()=>{
 it("uses fresh validated parent session, canonical Student and Center",async()=>{const h=harness();expect(await h.load()).toEqual({programKey:"AFTERSCHOOL",studentId:id(1),personId:id(5),centerId:id(2)});expect(h.validateParentSession).toHaveBeenCalledTimes(2);expect(h.prepare).toHaveBeenCalledTimes(2);});
 it("denies long-lived, future or expired summaries before scope query",async()=>{for(const bad of [{...summary,expiresAt:"2027-01-01T00:00:00.000Z"},{...summary,issuedAt:"2026-11-26T12:00:30.000Z"},{...summary,expiresAt:at}]){const h=harness();h.getParentSessionSummary.mockResolvedValue(bad);expect(await h.load()).toBeNull();expect(h.prepare).not.toHaveBeenCalled();}});
 it("denies mismatched session summary",async()=>{const h=harness();h.getParentSessionSummary.mockResolvedValue({...summary,sessionId:id(99)});expect(await h.load()).toBeNull();expect(h.prepare).not.toHaveBeenCalled();});
 it("denies absent or wrong Center and ambiguous canonical identities",async()=>{for(const h of [harness([]),harness([{...student,center_id:id(9)}]),harness([student],[identity,identity]),harness([student],[{...identity,status:"INACTIVE"}])])expect(await h.load()).toBeNull();});
 it("propagates revoked actual session and rejects changed principal",async()=>{const h=harness();h.validateParentSession.mockResolvedValueOnce(principal).mockRejectedValueOnce(new Error("revoked"));await expect(h.load()).rejects.toThrow("revoked");const changed=harness();changed.validateParentSession.mockResolvedValueOnce(principal).mockResolvedValueOnce({...principal,sessionId:id(99)});expect(await changed.load()).toBeNull();});
});