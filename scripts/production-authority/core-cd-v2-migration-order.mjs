// Existing applied Core history contains one duplicate numeric prefix.
// Pinned Git blob SHA-256 at d19408beaf13deaa66b873160b38f27dbabd7eb2.
// This is source identity, not a proof of historical live SQL bytes.
import {check,same,unique} from './core-cd-v2-canonical.mjs';
export const HISTORICAL_0095=Object.freeze([
 Object.freeze({name:'0095_access_staff_password_change_required.sql',sha256:'7189c6804fe42d7b40dba3f4c275d02c629ad4927eadd6ce37084e3ded262fb8'}),
 Object.freeze({name:'0095_workforce_shift_role_assignment.sql',sha256:'9d7889897cd682e33578a60218e88b18eaa29f80b9ad6f7f2730d2502a5c0f74'})
]);
export function assertMigrationOrder(rows,{historical=false}={}){
 const names=rows.map(x=>x.name);
 check(unique(names)&&same(names,[...names].sort()),'MIGRATION_NAME_ORDER_OR_DUPLICATE');
 const groups=new Map();
 for(const row of rows){const p=row.name.slice(0,4);groups.set(p,[...(groups.get(p)??[]),row]);}
 for(const [p,group] of groups)if(group.length>1)
  check(historical&&p==='0095'&&same(group,HISTORICAL_0095),'MIGRATION_PREFIX_DUPLICATE_UNQUALIFIED');
}
