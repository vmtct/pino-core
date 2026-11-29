import type {RequestContext} from '../../../app/request-context';
import {parseCanonicalId} from '../../../platform/ids/canonical-id';
import {DomainError} from '../../../platform/errors/domain-error';
import {ErrorCode} from '../../../platform/errors/error-codes';
import {AccessService} from './access-service';
import {getPermissionDefinition} from '../domain/permission-registry';
import type {AccessPrincipal} from '../domain/types';

export type StaffMissionOperation='VIEW_SELF'|'REGISTER_SELF'|'CANCEL_SELF'|'VIEW_BO'|'COMPLETE'|'REOPEN';
const keys={
 VIEW_SELF:'staff.mission_assignment.view_self',REGISTER_SELF:'staff.mission_assignment.register_self',
 CANCEL_SELF:'staff.mission_assignment.cancel_self',VIEW_BO:'staff.mission_assignment.view',
 COMPLETE:'staff.mission_assignment.complete',REOPEN:'staff.mission_assignment.reopen',
} as const;
const deny=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'Staff Mission operation is not permitted',category:'forbidden',httpStatus:403});};
const grantSql=`SELECT 1 FROM access_role_assignments a
 JOIN access_roles r ON r.id=a.role_id AND r.status='active'
 JOIN access_role_permissions rp ON rp.role_id=r.id
 JOIN access_permissions p ON p.id=rp.permission_id
 WHERE a.user_id=u.id AND a.status='active'
 AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
 AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
 AND p.permission_key=? AND p.access_kind=? AND p.surface_applicability=? AND p.contextual_policy IS ?
 AND json(p.allowed_scopes_json)=json(?)
 AND ((a.scope_type='CENTER' AND a.scope_id=c.id) OR (?=1 AND a.scope_type='GLOBAL' AND a.scope_id IS NULL))`;
/** Authorization only: authenticated server principal, not a caller-supplied user/subject.
 * Staff affiliation/Person identity and target assignment proofs remain mandatory in
 * the same command; replay also requires fresh authorization. No grants are written. */
export async function prepareStaffMissionOperationProof(db:D1Database,ctx:RequestContext,principal:AccessPrincipal,input:{
 operation:StaffMissionOperation;centerId:string;targetStaffMemberId?:string;
}){
 if(principal.externalProvider==='support'||ctx.actor?.actorType!=='user'||ctx.actor.support||
 ctx.actor.actorId!==principal.userId||ctx.actor.subject!==principal.externalSubject)return deny();
 const key=keys[input.operation];if(!key)return deny();
 const definition=getPermissionDefinition(key);if(!definition)return deny();
 const centerId=parseCanonicalId<'center'>(input.centerId);
 const targetStaffMemberId=input.targetStaffMemberId===undefined?undefined:parseCanonicalId<'staff_member'>(input.targetStaffMemberId);
 if(targetStaffMemberId===undefined&&input.operation!=='VIEW_BO')return deny();
 const self=definition.contextualPolicy==='SELF_STAFF_ONLY';
 if(self&&principal.staffMemberId!==targetStaffMemberId)return deny();
 const access=new AccessService(db);
 await access.validatePrincipal(principal);
 await access.authorize(principal,key,{centerId,...(targetStaffMemberId===undefined?{}:{targetStaffMemberId})});
 if(!self)await access.authorize(principal,'team.bo.access',{centerId});
 const args=[principal.userId,principal.staffMemberId,centerId,key,definition.accessKind,definition.surfaceApplicability,
 definition.contextualPolicy,JSON.stringify(definition.allowedScopes),self?1:0];
 const base=`SELECT 1 FROM access_users u JOIN centers c ON c.id=? AND c.status='active'
 WHERE u.id=? AND u.staff_member_id IS ? AND u.status='active' AND EXISTS(${grantSql})`;
 // BO access is a distinct permission; its canonical scope is GLOBAL or selected CENTER.
 const bo=` AND EXISTS(SELECT 1 FROM access_role_assignments a
 JOIN access_roles r ON r.id=a.role_id AND r.status='active'
 JOIN access_role_permissions rp ON rp.role_id=r.id JOIN access_permissions p ON p.id=rp.permission_id
 WHERE a.user_id=u.id AND a.status='active' AND p.permission_key='team.bo.access'
 AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
 AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
 AND ((a.scope_type='CENTER' AND a.scope_id=c.id) OR (a.scope_type='GLOBAL' AND a.scope_id IS NULL)))`;
 const sql=base+(self?'':bo);
 const bindings=[args[2],args[0],args[1],...args.slice(3)];
 const check=await db.prepare(sql).bind(...bindings).first();
 if(!check)return deny();
 return {permissionKey:key,centerId,targetStaffMemberId,assertion:db.prepare(
 `SELECT CASE WHEN EXISTS(${sql}) THEN 1 ELSE json_extract('!','$') END AS guard_ok`).bind(...bindings)};
}
