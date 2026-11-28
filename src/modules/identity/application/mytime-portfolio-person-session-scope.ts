/** PAP-2391 v2.2: unmounted existing member session -> own Person reader scope.
 * Requires actual server auth; no new authentication, entitlement or grant.
 * Each invocation revalidates identity and session; publication remains separate.
 */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import type {ParentAuthService} from "./parent-auth-service";
type Auth=Pick<ParentAuthService,"validateParentSession"|"getParentSessionSummary">;
type IdentityRow={parentUserId:string;personId:string|null;parentStatus:string};
export type MyTimePortfolioPersonScope=Readonly<{programKey:"MYTIME";personId:string}>;
export function createMyTimePortfolioPersonScopeLoader(db:D1Database,auth:Auth,bearer:string,clock:()=>Date=()=>new Date()){
 const loadIdentity=async(parentUserId:string)=>{
  const rows=(await db.prepare("SELECT id parentUserId,person_id personId,status parentStatus FROM parent_user_identity_view WHERE id=? LIMIT 2")
   .bind(parentUserId).all<IdentityRow>()).results;
  const row=rows[0];
  return rows.length===1&&row?.parentUserId===parentUserId&&row.parentStatus==="ACTIVE"&&typeof row.personId==="string"&&isCanonicalId(row.personId)?row.personId:null;
 };
 return async():Promise<MyTimePortfolioPersonScope|null>=>{
  if(!/^[A-Za-z0-9_-]{43}$/.test(bearer))return null;
  const at=clock().toISOString(),now=Date.parse(at);
  const principal=await auth.validateParentSession(bearer,at);
  if(principal.principalType!=="PARENT_USER"||![principal.parentUserId,principal.sessionId].every(isCanonicalId))return null;
  const summary=await auth.getParentSessionSummary(principal);
  const issued=Date.parse(summary.issuedAt),expires=Date.parse(summary.expiresAt);
  if(summary.parentUserId!==principal.parentUserId||summary.sessionId!==principal.sessionId||
    !Number.isFinite(issued)||!Number.isFinite(expires)||issued>now||expires<=now||expires<=issued)return null;
  const personId=await loadIdentity(principal.parentUserId);if(!personId)return null;
  const freshAt=clock().toISOString(),fresh=await auth.validateParentSession(bearer,freshAt);
  if(fresh.principalType!==principal.principalType||fresh.parentUserId!==principal.parentUserId||fresh.sessionId!==principal.sessionId||Date.parse(freshAt)>=expires)return null;
  if(await loadIdentity(fresh.parentUserId)!==personId)return null;
  return Object.freeze({programKey:"MYTIME",personId});
 };
}
