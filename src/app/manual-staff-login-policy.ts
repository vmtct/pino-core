// PAP-2358 · WFM-STAFF. Read-only consumer of the independently provisioned Staff foundation.
import {matchesStaffFoundationRole,STAFF_FOUNDATION_ROLE} from "../modules/access-control/domain/staff-foundation-role";
import {isCanonicalId,parseCanonicalId} from "../platform/ids/canonical-id";
import type {ManualStaffLoginPolicy} from "./manual-staff-account";
export async function readManualStaffLoginPolicy(db:D1Database,admitted:boolean,pepper:string|undefined):Promise<ManualStaffLoginPolicy|undefined>{
 if(!admitted||typeof pepper!=="string"||pepper.length<32)return undefined;
 const roles=(await db.prepare("SELECT id,role_key,role_type,display_name,status,archived_at FROM access_roles WHERE lower(trim(role_key))='staff' LIMIT 2").all<{id:string;role_key:string;role_type:string;display_name:string;status:string;archived_at:string|null}>()).results;
 if(roles.length!==1)return undefined;
 const role=roles[0]!;
 if(!isCanonicalId(role.id)||role.display_name!==STAFF_FOUNDATION_ROLE.displayName||role.archived_at!==null)return undefined;
 const keys=(await db.prepare("SELECT p.id,p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=? ORDER BY p.permission_key").bind(role.id).all<{id:string;permission_key:string}>()).results;
 if(keys.some(p=>!isCanonicalId(p.id))||!matchesStaffFoundationRole({roleKey:role.role_key,roleType:role.role_type,status:role.status,permissionKeys:keys.map(p=>p.permission_key)}))return undefined;
 return {roleId:parseCanonicalId<"access_role">(role.id),pepper};
}
