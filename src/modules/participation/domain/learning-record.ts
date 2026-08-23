import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { StudentProfileId } from "../../identity/domain/student-profile";
import type { SessionParticipationId } from "./settlement";

export type StudentVisitId=CanonicalId<"student_visit">;
export type ClassroomDiaryId=CanonicalId<"classroom_diary">;
export interface StudentVisit{id:StudentVisitId;studentProfileId:StudentProfileId;centerId:CanonicalId<"center">;checkedInAt:string;checkedOutAt:string|null;sourceRegistrationId:CanonicalId<"registration">|null;recordedByUserId:CanonicalId<"access_user">|null;checkInReason:string|null;checkedOutByUserId:CanonicalId<"access_user">|null;checkoutReason:string|null;correctedAt:string|null;correctedByUserId:CanonicalId<"access_user">|null;correctionReason:string|null;createdAt:string;updatedAt:string;version:number}
export type ClassroomDiaryRecordState="ACTIVE"|"VOIDED";
export interface ClassroomDiary{id:ClassroomDiaryId;sessionParticipationId:SessionParticipationId;syllabusId:CanonicalId<"syllabus">;learningOwnerStaffId:CanonicalId<"staff_member">;learningNote:string|null;observation:string|null;recordState:ClassroomDiaryRecordState;stateChangedAt:string|null;stateChangedByUserId:CanonicalId<"access_user">|null;stateChangeReason:string|null;correctedAt:string|null;correctedByUserId:CanonicalId<"access_user">|null;correctionReason:string|null;createdAt:string;updatedAt:string;version:number}
export interface DiaryInput{syllabusId:CanonicalId<"syllabus">;learningOwnerStaffId:CanonicalId<"staff_member">;learningNote?:string|null;observation?:string|null}
