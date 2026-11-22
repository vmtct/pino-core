import type { CanonicalId } from "../../../../platform/ids/canonical-id";
import type { WishRevealSubjectSnapshot } from "../../domain/wish-reveal";

interface RevealContextRow{
  student_profile_id:string;
  display_name:string;
  character_id:string;
  config_json:string;
}

export class WishRevealContextRepository{
  constructor(private readonly db:D1Database){}

  async loadOpen(input:{
    studentProfileId:CanonicalId<"student_profile">;
    centerId:CanonicalId<"center">;
    visitId:CanonicalId<"student_visit">;
  }):Promise<WishRevealSubjectSnapshot|null>{
    const row=await this.db.prepare(`
      SELECT v.student_profile_id,s.display_name,c.id character_id,c.config_json
      FROM student_visits v
      JOIN student_profile_identity_view s ON s.id=v.student_profile_id AND s.status='ACTIVE'
      JOIN pinoria_characters c ON c.student_profile_id=v.student_profile_id
      WHERE v.id=? AND v.student_profile_id=? AND v.center_id=? AND v.checked_out_at IS NULL
    `).bind(input.visitId,input.studentProfileId,input.centerId).first<RevealContextRow>();
    if(!row)return null;
    return {
      studentProfileId:row.student_profile_id,
      displayName:row.display_name,
      character:{
        id:row.character_id,
        config:parseCharacterConfig(row.config_json),
      },
    };
  }
}

function parseCharacterConfig(value:string):Record<string,string>{
  const parsed=JSON.parse(value) as unknown;
  if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw new Error("PINORIA_CHARACTER_CONFIG_INVALID");
  const output:Record<string,string>={};
  for(const [key,item] of Object.entries(parsed))if(typeof item==="string"&&item.trim())output[key]=item;
  return output;
}
