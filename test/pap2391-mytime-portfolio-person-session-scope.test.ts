import {describe,it,expect,vi} from "vitest";
import {createMyTimePortfolioPersonScopeLoader} from "../src/modules/identity/application/mytime-portfolio-person-session-scope";
import type {ParentAuthService} from "../src/modules/identity/application/parent-auth-service";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
const id=(n:number)=>"018f0000-0000-7000-8000-"+String(n).padStart(12,"0");
const principal={principalType:"PARENT_USER" as const,parentUserId:parseCanonicalId<"parent_user">(id(1)),sessionId:parseCanonicalId<"parent_auth_session">(id(2))};
const summary={parentUserId:principal.parentUserId,sessionId:principal.sessionId,issuedAt:"2026-11-26T11:59:00.000Z",expiresAt:"2026-11-26T12:01:00.000Z"};
const row:{parentUserId:string;personId:string|null;parentStatus:string}={parentUserId:id(1),personId:id(3),parentStatus:"ACTIVE"};
const at="2026-11-26T12:00:00.000Z";
function harness(before=[row],after=before,bearer="a".repeat(43)){
 const validateParentSession=vi.fn().mockResolvedValue(principal),getParentSessionSummary=vi.fn().mockResolvedValue(summary);
 const all=vi.fn().mockResolvedValueOnce({results:before}).mockResolvedValueOnce({results:after});
 const bind=vi.fn(()=>({all})),prepare=vi.fn(()=>({bind}));
 const auth={validateParentSession,getParentSessionSummary} as unknown as Pick<ParentAuthService,"validateParentSession"|"getParentSessionSummary">;
 const load=createMyTimePortfolioPersonScopeLoader({prepare} as unknown as D1Database,auth,bearer,()=>new Date(at));
 return {load,prepare,bind,validateParentSession,getParentSessionSummary};
}
describe("PAP-2391 existing session own Person portfolio scope",()=>{
 it("resolves own unique active Person without Center or Guest entitlement",async()=>{
  const h=harness();
  expect(await h.load()).toEqual({programKey:"MYTIME",personId:id(3)});
  expect(h.validateParentSession).toHaveBeenCalledTimes(2);
  expect(h.bind).toHaveBeenNthCalledWith(1,id(1));expect(h.bind).toHaveBeenNthCalledWith(2,id(1));
  expect(h.prepare).toHaveBeenCalledTimes(2);
 });
 it("denies absent, ambiguous, inactive, mismatched and malformed identity",async()=>{
  for(const rows of [[],[row,row],[{...row,parentStatus:"INACTIVE"}],[{...row,parentUserId:id(8)}],[{...row,personId:"bad"}],[{...row,personId:null}]])
   expect(await harness(rows).load()).toBeNull();
 });
 it("denies a changed Person mapping on fresh query",async()=>{
  expect(await harness([row],[{...row,personId:id(8)}]).load()).toBeNull();
  expect(await harness([row],[]).load()).toBeNull();
 });
 it("denies mismatched or expired session summary",async()=>{
  for(const bad of [{...summary,sessionId:id(9)},{...summary,issuedAt:"2026-11-26T12:00:30.000Z"},{...summary,expiresAt:at}]){
   const h=harness();h.getParentSessionSummary.mockResolvedValue(bad);
   expect(await h.load()).toBeNull();expect(h.prepare).not.toHaveBeenCalled();
  }
 });
 it("denies malformed bearer and propagates actual revocation",async()=>{
  const bad=harness([row],[row],"bad");expect(await bad.load()).toBeNull();expect(bad.validateParentSession).not.toHaveBeenCalled();
  const h=harness();h.validateParentSession.mockResolvedValueOnce(principal).mockRejectedValueOnce(new Error("revoked"));
  await expect(h.load()).rejects.toThrow("revoked");
 });
 it("denies changed principal or session",async()=>{
  const h=harness();h.validateParentSession.mockResolvedValueOnce(principal).mockResolvedValueOnce({...principal,sessionId:id(8)});
  expect(await h.load()).toBeNull();
 });
});
