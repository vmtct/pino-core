import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { PathProgramId, SpecialtyModuleId, SyllabusId } from "./catalog";

export type PianoRepertoireItemId=CanonicalId<"piano_repertoire_item">;
export type PianoProgressionProfileId=CanonicalId<"piano_progression_profile">;
export type PianoProgressionMilestoneId=CanonicalId<"piano_progression_milestone">;
export type PianoRepertoireMilestoneSpecId=CanonicalId<"piano_repertoire_milestone_spec">;
export type SyllabusPracticePageId=CanonicalId<"syllabus_practice_page">;
export type PianoRepertoireClass="KHOI_HANH"|"HANH_TRINH"|"CHUYEN_DE";
export type PianoRepertoireStatus="DRAFT"|"PUBLISHED"|"RETIRED";

export interface PianoProgressionProfile{id:PianoProgressionProfileId;code:"KHOI_HANH_V1"|"HANH_TRINH_V1"|"CHUYEN_DE_V1";repertoireClass:PianoRepertoireClass;displayName:string|null;expectedMilestoneCount:number;status:"ACTIVE"|"RETIRED";version:number;createdAt:string}
export interface PianoProgressionMilestone{id:PianoProgressionMilestoneId;progressionProfileId:PianoProgressionProfileId;milestoneNumber:number;milestoneCode:string|null;displayLabel:string|null;sortOrder:number;createdAt:string}
export interface PianoRepertoireItem{id:PianoRepertoireItemId;pathProgramId:PathProgramId;code:string;title:string;repertoireClass:PianoRepertoireClass;specialtyModuleId:SpecialtyModuleId|null;progressionProfileId:PianoProgressionProfileId;thumbnailMediaAssetId:CanonicalId<"media_asset">|null;coverMediaAssetId:CanonicalId<"media_asset">|null;status:PianoRepertoireStatus;sortOrder:number;version:number;createdAt:string;updatedAt:string}
export interface PianoRepertoireMilestoneSpec{id:PianoRepertoireMilestoneSpecId;pianoRepertoireItemId:PianoRepertoireItemId;progressionMilestoneId:PianoProgressionMilestoneId;specificationText:string;createdAt:string;updatedAt:string;version:number}
export interface SyllabusPracticePage{id:SyllabusPracticePageId;syllabusId:SyllabusId;pageNumber:number;sheetMediaAssetId:CanonicalId<"media_asset">;worksheetMediaAssetId:CanonicalId<"media_asset">|null;rightHandWorksheetMediaAssetId:CanonicalId<"media_asset">|null;layoutProfile:string;sortOrder:number;createdAt:string;updatedAt:string;version:number}
