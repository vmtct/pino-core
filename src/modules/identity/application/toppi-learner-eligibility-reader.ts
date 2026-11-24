import { canonicalEffectiveInstant } from "./identity-support";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

export interface ToppiLearnerEligibility {
  student: {
    id: CanonicalId<"student_profile">;
    displayName: string;
    birthYear: number|null;
    birthMonth: number|null;
    birthPrecision: string;
    status: "ACTIVE"|"INACTIVE"|"ARCHIVED";
  };
  activeGuardianCount: number;
  primaryGuardianDisplayName: string|null;
  eligible: boolean;
}

export interface ToppiLearnerEligibilityReader {
  getEligibility(studentProfileId: CanonicalId<"student_profile">, effectiveAt: string): Promise<ToppiLearnerEligibility|null>;
  search(query: string, effectiveAt: string, limit?: number): Promise<ToppiLearnerEligibility[]>;
}

interface EligibilityRow {
  id:string;
  display_name:string;
  birth_year:number|null;
  birth_month:number|null;
  birth_precision:string;
  status:"ACTIVE"|"INACTIVE"|"ARCHIVED";
  active_guardian_count:number;
  primary_guardian_display_name:string|null;
}

export class IdentityToppiLearnerEligibilityReader implements ToppiLearnerEligibilityReader {
  constructor(private readonly db: D1Database) {}

  async getEligibility(studentProfileId: CanonicalId<"student_profile">, effectiveAtValue: string): Promise<ToppiLearnerEligibility|null> {
    const effectiveAt=canonicalEffectiveInstant(effectiveAtValue,"effectiveAt");
    const row=await this.db.prepare(`${selectEligibility()} WHERE s.id=?`).bind(effectiveAt,effectiveAt,effectiveAt,effectiveAt,studentProfileId).first<EligibilityRow>();
    return row ? map(row) : null;
  }

  async search(queryValue: string, effectiveAtValue: string, limitValue=25): Promise<ToppiLearnerEligibility[]> {
    const effectiveAt=canonicalEffectiveInstant(effectiveAtValue,"effectiveAt"),query=queryValue.trim().slice(0,160),limit=Math.max(1,Math.min(50,Math.trunc(limitValue)));
    const rows=await this.db.prepare(`${selectEligibility()} WHERE s.status='ACTIVE' AND lower(s.display_name) LIKE ? ESCAPE '\\' ORDER BY s.display_name,s.id LIMIT ?`)
      .bind(effectiveAt,effectiveAt,effectiveAt,effectiveAt,`%${escapeLike(query.toLowerCase())}%`,limit).all<EligibilityRow>();
    return rows.results.map(map);
  }
}

function selectEligibility():string{return `
  SELECT s.id,s.display_name,s.birth_year,s.birth_month,s.birth_precision,s.status,
    (SELECT count(*) FROM guardian_relationships g WHERE g.student_id=s.id AND g.status='ACTIVE'
      AND g.effective_from<=? AND (g.effective_until_exclusive IS NULL OR ?<g.effective_until_exclusive)) active_guardian_count,
    (SELECT p.display_name FROM guardian_relationships g JOIN parent_user_identity_view p ON p.id=g.parent_user_id
      WHERE g.student_id=s.id AND g.status='ACTIVE' AND p.status='ACTIVE'
        AND g.effective_from<=? AND (g.effective_until_exclusive IS NULL OR ?<g.effective_until_exclusive)
      ORDER BY g.is_primary_guardian DESC,g.effective_from,g.id LIMIT 1) primary_guardian_display_name
  FROM student_profile_identity_view s`;}
function escapeLike(value:string):string{return value.replace(/[\\%_]/g,match=>`\\${match}`);}
function map(row:EligibilityRow):ToppiLearnerEligibility{return{student:{id:parseCanonicalId<"student_profile">(row.id),displayName:row.display_name,birthYear:row.birth_year,birthMonth:row.birth_month,birthPrecision:row.birth_precision,status:row.status},activeGuardianCount:Number(row.active_guardian_count),primaryGuardianDisplayName:row.primary_guardian_display_name,eligible:row.status==="ACTIVE"&&Number(row.active_guardian_count)>0};}
