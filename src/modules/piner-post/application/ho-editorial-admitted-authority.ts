/** PAP-2404 — isolated composition; no permission materialization or route admission. */
import type {AccessService} from "../../access-control/application/access-service";
import type {AccessPrincipal} from "../../access-control/domain/types";
import type {RequestContext} from "../../../app/request-context";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {HoEditorialAuthority,HO_EDITORIAL_PERMISSION} from "./ho-editorial-authority";

const sql=`SELECT COUNT(*) admitted FROM access_permissions p
 WHERE p.permission_key IN (?,?)
 AND EXISTS (
 SELECT 1 FROM access_bootstrap_state b JOIN access_roles r ON r.id=b.founder_role_id
 JOIN access_role_assignments a ON a.role_id=r.id
 WHERE b.bootstrap_key='founder-v1' AND r.role_key='founder' AND r.role_type='system' AND r.status='active'
 AND a.user_id=b.founder_user_id AND a.user_id=? AND a.scope_type='GLOBAL' AND a.scope_id IS NULL AND a.status='active'
 AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?)
 AND NOT EXISTS(SELECT 1 FROM access_role_permissions rp WHERE rp.permission_id=p.id AND rp.role_id<>r.id)
 )`;
export class HoEditorialAdmittedAuthority {
 private readonly authority:HoEditorialAuthority;
 constructor(private readonly db:D1Database,access:Pick<AccessService,"authorizeFounderHo"|"authorize">){
  this.authority=new HoEditorialAuthority(access);
 }
 async require(ctx:RequestContext,principal:AccessPrincipal,surface:string,action:"read"|"manage"):Promise<void>{
  await this.authority.require(ctx,principal,surface,action);
  const at=new Date().toISOString(),view=HO_EDITORIAL_PERMISSION.view;
  const second=action==="manage"?HO_EDITORIAL_PERMISSION.manage:view;
  const proof=await this.db.prepare(sql).bind(view,second,principal.userId,at,at).first<{admitted:number}>();
  if(proof?.admitted!==(action==="manage"?2:1)){
   throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"HO Editorial Staging admission is not materialized exclusively for Founder",category:"forbidden",httpStatus:403});
  }
 }
}
