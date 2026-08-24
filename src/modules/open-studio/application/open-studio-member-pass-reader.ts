import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";

interface Row{id:string;pass_class:"MONTHLY_PATH"|"BRING_A_FRIEND";path_program_id:string|null;valid_from:string;valid_until_exclusive:string;revoked_at:string|null}
export type MemberPassStatus="NOT_YET_EFFECTIVE"|"EFFECTIVE"|"EXPIRED"|"REVOKED";
export interface MemberIssuedPass{id:CanonicalId<"open_studio_pass">;passClass:Row["pass_class"];pathProgramId:CanonicalId<"path_program">|null;validFrom:string;validUntilExclusive:string;status:MemberPassStatus}

export class OpenStudioMemberPassReader{
  constructor(private readonly db:D1Database){}
  async forHouseMembership(houseMembershipId:CanonicalId<"house_membership">,effectiveAt:string):Promise<MemberIssuedPass[]>{canonicalInstant(effectiveAt);const rows=await this.db.prepare(`SELECT id,pass_class,path_program_id,valid_from,valid_until_exclusive,revoked_at FROM open_studio_passes WHERE house_membership_id=? ORDER BY valid_from,id`).bind(houseMembershipId).all<Row>();return rows.results.map(row=>({id:parseCanonicalId<"open_studio_pass">(row.id),passClass:row.pass_class,pathProgramId:row.path_program_id?parseCanonicalId<"path_program">(row.path_program_id):null,validFrom:row.valid_from,validUntilExclusive:row.valid_until_exclusive,status:status(row,effectiveAt)}));}
}
function status(row:Row,effectiveAt:string):MemberPassStatus{if(row.revoked_at&&row.revoked_at<=effectiveAt)return"REVOKED";if(effectiveAt<row.valid_from)return"NOT_YET_EFFECTIVE";if(effectiveAt>=row.valid_until_exclusive)return"EXPIRED";return"EFFECTIVE";}
function canonicalInstant(value:string){const parsed=Date.parse(value);if(!Number.isFinite(parsed)||new Date(parsed).toISOString()!==value)throw new TypeError("effectiveAt must be a canonical UTC instant");}
