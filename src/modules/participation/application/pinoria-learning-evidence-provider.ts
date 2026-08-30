import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";

interface EvidenceRow{
  diary_id:string;student_profile_id:string;session_id:string;center_id:string;path_program_id:string;
  running_class_id:string|null;learning_owner_staff_id:string;record_state:string;
}
export interface PinoriaLearningEvidenceFact{
  diaryId:CanonicalId<"classroom_diary">;studentProfileId:CanonicalId<"student_profile">;sessionId:CanonicalId<"session">;
  centerId:CanonicalId<"center">;pathProgramId:CanonicalId<"path_program">;runningClassId:CanonicalId<"running_class">|null;
  learningOwnerStaffId:CanonicalId<"staff_member">;
}

export class PinoriaLearningEvidenceProvider{
  constructor(private readonly db:D1Database){}
  async activeDiary(diaryId:CanonicalId<"classroom_diary">):Promise<PinoriaLearningEvidenceFact|null>{
    const row=await this.db.prepare(`SELECT d.id diary_id,p.student_profile_id,p.session_id,s.center_id,s.path_program_id,s.running_class_id,d.learning_owner_staff_id,d.record_state
      FROM classroom_diaries d JOIN session_participations p ON p.id=d.session_participation_id
      JOIN attendance_records a ON a.session_participation_id=p.id
      JOIN sessions s ON s.id=p.session_id WHERE d.id=? AND d.record_state='ACTIVE' AND a.status='PRESENT'`)
      .bind(diaryId).first<EvidenceRow>();
    if(!row)return null;
    return{diaryId:parseCanonicalId<"classroom_diary">(row.diary_id),studentProfileId:parseCanonicalId<"student_profile">(row.student_profile_id),sessionId:parseCanonicalId<"session">(row.session_id),centerId:parseCanonicalId<"center">(row.center_id),pathProgramId:parseCanonicalId<"path_program">(row.path_program_id),runningClassId:row.running_class_id?parseCanonicalId<"running_class">(row.running_class_id):null,learningOwnerStaffId:parseCanonicalId<"staff_member">(row.learning_owner_staff_id)};
  }
}
