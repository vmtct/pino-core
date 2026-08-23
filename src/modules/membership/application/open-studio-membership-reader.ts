import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
interface Row{id:string;student_id:string}
export class OpenStudioMembershipReader{constructor(private readonly db:D1Database){}async get(id:CanonicalId<"house_membership">){const row=await this.db.prepare(`SELECT id,student_id FROM house_memberships WHERE id=?`).bind(id).first<Row>();return row?{id:parseCanonicalId<"house_membership">(row.id),studentProfileId:parseCanonicalId<"student_profile">(row.student_id)}:null;}}
