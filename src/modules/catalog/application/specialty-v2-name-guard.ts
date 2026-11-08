/** PAP-1493 / PAP-1491 S5: normalized Specialty names unique within a Path.
 * No legacy row remediation or migration. The count + version aggregate is
 * rechecked inside each serial D1 atomic write to invalidate a stale read when
 * a concurrent V2 create/rename changes the candidate set.
 */
import {DomainError} from '../../../platform/errors/domain-error';
import {ErrorCode} from '../../../platform/errors/error-codes';
export function normalizedSpecialtyV2Name(value:string):string{
 return value.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/g,'d')
  .toLocaleLowerCase('vi').trim().replace(/\s+/g,' ');
}
export interface SpecialtyNameSnapshot{rowCount:number;totalVersion:number}
export async function requireAvailableSpecialtyV2Name(
 db:D1Database,pathProgramId:string,selfId:string|null,newName:string,
):Promise<SpecialtyNameSnapshot>{
 const result=await db.prepare(
  'SELECT id,name,version FROM learning_specialties_v2 WHERE path_program_id=?',
 ).bind(pathProgramId).all<{id:string;name:string;version:number}>();
 const rows=result.results;
 const folded=normalizedSpecialtyV2Name(newName);
 if(rows.some(row=>row.id!==selfId&&normalizedSpecialtyV2Name(row.name)===folded))
  throw new DomainError({code:ErrorCode.Conflict,message:'SPECIALTY_V2_NAME_DUPLICATE',
   category:'conflict',httpStatus:409});
 return {rowCount:rows.length,totalVersion:rows.reduce((sum,row)=>sum+row.version,0)};
}
export const specialtyV2SnapshotGuard=()=>{
 return " AND (SELECT COUNT(*) FROM learning_specialties_v2 WHERE path_program_id=?)=?" +
  " AND (SELECT COALESCE(SUM(version),0) FROM learning_specialties_v2 WHERE path_program_id=?)=?";
};
