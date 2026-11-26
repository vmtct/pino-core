/** PAP-2388: unmounted composition behind the existing private member boundary.
 * The server must supply the actual ParentAuthService and its authenticated bearer.
 * No route, BFF admission, grant or media delivery is established here.
 */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import type {ParentAuthService} from "../../identity/application/parent-auth-service";
import {listAfterschoolMemberStudents} from "../../identity/application/afterschool-member-students";
import {AFTERSCHOOL_PIN_SESSION_LIFETIME_MS} from "../../identity/domain/parent-auth";
import {projectAfterschoolScopeCandidate} from "./member-portfolio-scope-candidate";
type Auth=Pick<ParentAuthService,"validateParentSession"|"getParentSessionSummary">;
type Selection=Readonly<{studentId:string;centerId:string}>;
export function createAfterschoolPortfolioScopeLoader(db:D1Database,auth:Auth,bearer:string,selection:Selection,clock:()=>Date=()=>new Date()){
 const target=Object.freeze({...selection});
 return async()=>{
  if(!isCanonicalId(target.studentId)||!isCanonicalId(target.centerId)||! /^[A-Za-z0-9_-]{43}$/.test(bearer))return null;
  const at=clock().toISOString();
  const principal=await auth.validateParentSession(bearer,at);
  const summary=await auth.getParentSessionSummary(principal);
  const issued=Date.parse(summary.issuedAt),expires=Date.parse(summary.expiresAt),now=Date.parse(at);
  if(principal.principalType!=="PARENT_USER"||summary.sessionId!==principal.sessionId||summary.parentUserId!==principal.parentUserId||
    !Number.isFinite(issued)||!Number.isFinite(expires)||issued>now||expires<=now||expires<=issued||
    expires-issued>AFTERSCHOOL_PIN_SESSION_LIFETIME_MS)return null;
  const students=await listAfterschoolMemberStudents(db,principal.parentUserId,at);
  const rows=(await db.prepare("SELECT id studentId,person_id personId,status FROM student_profile_identity_view WHERE id=? LIMIT 2").bind(target.studentId).all<{studentId:string;personId:string;status:string}>()).results;
  const fresh=await auth.validateParentSession(bearer,clock().toISOString());
  if(fresh.principalType!==principal.principalType||fresh.parentUserId!==principal.parentUserId||fresh.sessionId!==principal.sessionId)return null;
  return projectAfterschoolScopeCandidate({principal,memberStudents:{parentUserId:principal.parentUserId,students},studentPersonRows:rows,selection:target});
 };
}