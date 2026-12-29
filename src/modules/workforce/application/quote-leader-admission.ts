import type {AccessService} from "../../access-control/application/access-service";
import {ACTIVE_STAFF_IDENTITY_COMMIT_PREDICATE} from "../../access-control/application/active-staff-identity-commit-fence";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {isCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";

/** PAP-2733 / PAP-3153: internal proposal. No transport, permission grant or storage admission. */
export type QuoteDraftAction="list"|"read"|"create"|"recoverCreate"|"update";
export const QUOTE_TOS_DRAFT_PERMISSIONS:Readonly<Record<QuoteDraftAction,string>>=Object.freeze({
 list:"quote.operator.view",read:"quote.operator.view",create:"quote.operator.draft.manage",
 recoverCreate:"quote.operator.draft.manage",update:"quote.operator.draft.manage",
});
type QuoteAccess=Pick<AccessService,"validatePrincipal"|"authorizeSurface"|"authorize">;
type ScopeRow={userId:string;staffMemberId:string;sessionId:string;assignmentId:string;responsibilityId:string;centerId:string;workDate:string};
export type QuoteLeaderScope=Readonly<ScopeRow&{action:QuoteDraftAction}>;
/**
 * The session and responsibility are resolved from Core, never the browser.
 * This predicate is also required inside future quote storage mutations; a read
 * proof alone does not authorize a later insert/update after a shift change.
 */
const ACTIVE_SCOPE_SQL=`SELECT ? AS userId,m.id AS staffMemberId,s.id AS sessionId,
 a.id AS assignmentId,l.id AS responsibilityId,c.id AS centerId,s.work_date AS workDate
 FROM workforce_staff_members m
 JOIN workforce_timekeeping_sessions s ON s.staff_member_id=m.id AND s.status='OPEN'
 JOIN centers c ON c.id=s.center_id AND c.status='active'
 JOIN workforce_shift_assignments a ON a.id=s.assignment_id AND a.status='ACTIVE'
  AND a.staff_member_id=m.id AND a.center_id=s.center_id AND a.work_date=s.work_date
 JOIN workforce_shift_leader_responsibilities l ON l.shift_assignment_id=a.id AND l.status='ACTIVE'
  AND l.center_id=a.center_id AND l.work_date=a.work_date AND l.shift_template_id=a.shift_template_id
 WHERE m.status='active' AND (SELECT COUNT(*) FROM workforce_timekeeping_sessions open_shift WHERE open_shift.staff_member_id=m.id AND open_shift.status='OPEN')=1 AND m.id=? AND c.id=? AND ${ACTIVE_STAFF_IDENTITY_COMMIT_PREDICATE}
 LIMIT 2`;
const activeScopeBindings=(userId:string,staffMemberId:string,centerId:string):string[]=>[userId,staffMemberId,centerId,userId,staffMemberId];
const denied=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Quote operator scope denied",category:"forbidden",httpStatus:403});};
const actionAllowed=(action:string):action is QuoteDraftAction=>Object.hasOwn(QUOTE_TOS_DRAFT_PERMISSIONS,action);
const rowValid=(row:ScopeRow,principal:AccessPrincipal,centerId:string):boolean=>
 row.userId===principal.userId&&row.staffMemberId===principal.staffMemberId&&row.centerId===centerId&&
 [row.userId,row.staffMemberId,row.sessionId,row.assignmentId,row.responsibilityId,row.centerId].every(isCanonicalId)&&
 /^\d{4}-\d{2}-\d{2}$/.test(row.workDate);

/**
 * Candidate SQL predicate for the SAME database statement as a quote draft write.
 * This is only the workforce part of the fence, not a complete authorization:
 * the caller still needs trusted actor, current ACL, recipient and record predicates.
 * Never use a previously checked boolean or expose the predicate to a client.
 */
export function quoteLeaderWriteFence(scope:QuoteLeaderScope):{sql:string;bindings:string[]} {
 if(scope.action!=="create"&&scope.action!=="update")return denied();
 return {
  sql:"(SELECT COUNT(*)=1 AND COALESCE(SUM(CASE WHEN sessionId=? AND assignmentId=? AND responsibilityId=? AND workDate=? THEN 1 ELSE 0 END),0)=1 FROM ("+ACTIVE_SCOPE_SQL+"))",
  bindings:[scope.sessionId,scope.assignmentId,scope.responsibilityId,scope.workDate,...activeScopeBindings(scope.userId,scope.staffMemberId,scope.centerId)],
 };
}

export class QuoteLeaderAdmission {
 constructor(private readonly db:D1Database,private readonly access:QuoteAccess,private readonly clock:()=>Date=()=>new Date()){}
 /** Server-only routing hint. Each draft action still requires authorization and atomic fences. */
 async resolveCenter(principal:AccessPrincipal):Promise<string>{
  if(!principal.staffMemberId||principal.externalProvider==="support")return denied();
  const verified=await this.access.validatePrincipal(principal);
  if(verified.userId!==principal.userId||verified.staffMemberId!==principal.staffMemberId||
    verified.externalSubject!==principal.externalSubject||verified.externalProvider!==principal.externalProvider)return denied();
  const {results}=await this.db.prepare("SELECT center_id AS centerId FROM workforce_timekeeping_sessions WHERE staff_member_id=? AND status='OPEN' LIMIT 2")
   .bind(verified.staffMemberId).all<{centerId:string}>();
  const row=results[0];
  if(results.length!==1||!row||!isCanonicalId(row.centerId))return denied();
  return row.centerId;
 }
 async require(principal:AccessPrincipal,action:string,requestedCenterId:string):Promise<QuoteLeaderScope>{
  // Issuance, revoke, archive and sending stay held until their own admission.
  if(!actionAllowed(action)||!principal.staffMemberId||!isCanonicalId(requestedCenterId))return denied();
  const centerId=requestedCenterId as CanonicalId<"center">;
  const verified=await this.access.validatePrincipal(principal);
  if(verified.userId!==principal.userId||verified.staffMemberId!==principal.staffMemberId)return denied();
  const at=this.clock().toISOString();
  const resource={centerId,targetStaffMemberId:verified.staffMemberId};
  // The access service independently checks action and surface grants. A handoff
  // or generic timekeeping grant must never substitute for the quote permission.
  await this.access.authorize(verified,QUOTE_TOS_DRAFT_PERMISSIONS[action],resource,at);
  const {results}=await this.db.prepare(ACTIVE_SCOPE_SQL).bind(...activeScopeBindings(verified.userId,verified.staffMemberId,centerId)).all<ScopeRow>();
  const row=results[0];
  if(results.length!==1||!row||!rowValid(row,verified,centerId))return denied();
  await this.access.authorizeSurface(verified,"TOS",resource,{staffMemberId:verified.staffMemberId,active:true},at);
  // Re-read after asynchronous authorization; still not a write admission/capability token.
  const reread=await this.db.prepare(ACTIVE_SCOPE_SQL).bind(...activeScopeBindings(verified.userId,verified.staffMemberId,centerId)).all<ScopeRow>();
  if(reread.results.length!==1||!reread.results[0]||!rowValid(reread.results[0],verified,centerId)||
    !Object.entries(row).every(([key,value])=>reread.results[0]![key as keyof ScopeRow]===value))return denied();
  return Object.freeze({...row,action});
 }
}

/** Read-only same-statement duty fence. Does not convert a read into write admission. */
export function quoteLeaderReadFence(scope:QuoteLeaderScope):{sql:string;bindings:string[]} {
 if(scope.action!=="list"&&scope.action!=="read")return denied();
 return {
  sql:"(SELECT COUNT(*)=1 AND COALESCE(SUM(CASE WHEN sessionId=? AND assignmentId=? AND responsibilityId=? AND workDate=? THEN 1 ELSE 0 END),0)=1 FROM ("+ACTIVE_SCOPE_SQL+"))",
  bindings:[scope.sessionId,scope.assignmentId,scope.responsibilityId,scope.workDate,...activeScopeBindings(scope.userId,scope.staffMemberId,scope.centerId)],
 };
}
