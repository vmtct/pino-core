/** PAP-1493 / Epic PAP-1491 SPEC-UNLOCK — Founder-approved 4 canonical Path keys.
 * IDs are resolved from active Core D1 records, never hardcoded as staging UUIDs.
 */
import {DomainError} from '../../../platform/errors/domain-error';
import {ErrorCode} from '../../../platform/errors/error-codes';
import {isCanonicalId} from '../../../platform/ids/canonical-id';

export const SPECIALTY_V2_CANONICAL_PATH_CODES=[
 'little-piner-art','little-piner-piano','artchitect','pianohouse',
] as const;
export type SpecialtyV2CanonicalPathCode=typeof SPECIALTY_V2_CANONICAL_PATH_CODES[number];
export interface SpecialtyV2PathOption {id:string;code:SpecialtyV2CanonicalPathCode;label:string}
export async function readSpecialtyV2CanonicalPathOptions(db:D1Database):Promise<SpecialtyV2PathOption[]>{
 const codes=SPECIALTY_V2_CANONICAL_PATH_CODES;
 const query='SELECT id,code,display_name label FROM path_programs WHERE status=\'ACTIVE\' AND code IN ('+
  codes.map(()=>'?').join(',')+')';
 const rows=(await db.prepare(query).bind(...codes).all<{id:string;code:string;label:string}>()).results;
 const byCode=new Map(rows.map(row=>[row.code,row]));
 if(rows.length!==codes.length||byCode.size!==codes.length||codes.some(code=>{
  const row=byCode.get(code);
  return !row||!isCanonicalId(row.id)||typeof row.label!=='string'||!row.label.trim();
 }))throw new DomainError({code:ErrorCode.DatabaseUnavailable,
  message:'SPECIALTY_V2_CANONICAL_PATHS_UNAVAILABLE',category:'infrastructure',httpStatus:503});
 return codes.map(code=>{
  const row=byCode.get(code)!;
  return {id:row.id,code,label:row.label};
 });
}
