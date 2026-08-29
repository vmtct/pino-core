import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { PianoProgressionMilestone, PianoProgressionMilestoneId, PianoRepertoireItem, PianoRepertoireItemId } from "../../catalog/domain/piano-catalog";
import type { StudentProfileId } from "../../identity/domain/student-profile";

export type StudentRepertoireProgressId=CanonicalId<"student_repertoire_progress">;
export type PianoMilestoneAchievementId=CanonicalId<"piano_milestone_achievement">;
export type StudentRepertoireProgressStatus="ACTIVE"|"COMPLETED"|"STOPPED";
export interface StudentRepertoireProgress{id:StudentRepertoireProgressId;studentProfileId:StudentProfileId;pianoRepertoireItemId:PianoRepertoireItemId;startedAt:string;status:StudentRepertoireProgressStatus;completedAt:string|null;stoppedAt:string|null;stoppedByStaffId:CanonicalId<"staff_member">|null;stopReason:string|null;resumedAt:string|null;resumedByStaffId:CanonicalId<"staff_member">|null;resumeReason:string|null;createdAt:string;updatedAt:string;version:number}
export interface PianoMilestoneAchievement{id:PianoMilestoneAchievementId;studentRepertoireProgressId:StudentRepertoireProgressId;progressionMilestoneId:PianoProgressionMilestoneId;achievedAt:string;assessedByStaffId:CanonicalId<"staff_member">;sourceSessionId:CanonicalId<"session">|null;sourceClassroomDiaryId:CanonicalId<"classroom_diary">|null;assessmentNote:string|null;voidedAt:string|null;voidedByStaffId:CanonicalId<"staff_member">|null;voidReason:string|null;createdAt:string}
export interface StudentPianoLearningHistory{progressId:StudentRepertoireProgressId;repertoireItem:PianoRepertoireItem;progressStatus:StudentRepertoireProgressStatus;startedAt:string;completedAt:string|null;activeAchievements:PianoMilestoneAchievement[];achievedMilestoneCount:number;totalMilestoneCount:number;currentMilestone:PianoProgressionMilestone|null}
