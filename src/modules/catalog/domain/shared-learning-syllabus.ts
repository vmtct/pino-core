import type { ToppiProgramId } from "../../toppi/domain/toppi-enrollment";
import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type LearningSyllabusId = CanonicalId<"learning_syllabus">;
export type LearningSyllabusVersionId = CanonicalId<"learning_syllabus_version">;
export type LearningCurriculumOwnerId = CanonicalId<"learning_curriculum_owner">;
export type LearningSyllabusOwner =
  | { type: "HOUSE_PATH"; id: CanonicalId<"path_program"> }
  | { type: "TOPPI_PROGRAM"; id: ToppiProgramId }
  | { type: "HOUSE_CURRICULUM"; id: LearningCurriculumOwnerId };
export type LearningSyllabusProfileKind = "ARTCHITECT" | "PIANOHOUSE" | "LITTLE_PINER";
export type LearningSyllabusProfileState = "DRAFT" | "FROZEN";
export type LearningSyllabusLifecycle = "ACTIVE" | "ARCHIVED";
export type LearningSyllabusVersionState = "DRAFT" | "PUBLISHED";

export interface LearningSyllabus {
  id: LearningSyllabusId;
  owner: LearningSyllabusOwner;
  code: string;
  lifecycle: LearningSyllabusLifecycle;
  revision: number;
  createdByUserId: CanonicalId<"access_user">;
  createdAt: string;
  archivedByUserId: CanonicalId<"access_user"> | null;
  archivedAt: string | null;
  archiveReason: string | null;
}
export interface LearningSyllabusVersion {
  id: LearningSyllabusVersionId;
  syllabusId: LearningSyllabusId;
  versionNumber: number;
  state: LearningSyllabusVersionState;
  title: string;
  shortDescription: string | null;
  publicDescription: string | null;
  tags: string[];
  thumbnailMediaId: CanonicalId<"media_asset"> | null;
  coverMediaId: CanonicalId<"media_asset"> | null;
  sourceType: string | null;
  sourceRef: string | null;
  provenance: Record<string, unknown> | null;
  revision: number;
  createdByUserId: CanonicalId<"access_user">;
  createdAt: string;
  updatedAt: string;
  publishedByUserId: CanonicalId<"access_user"> | null;
  publishedAt: string | null;
}

export interface LearningSyllabusProfileAttachment {
  syllabusVersionId: LearningSyllabusVersionId;
  profileKind: LearningSyllabusProfileKind;
  state: LearningSyllabusProfileState;
  revision: number;
  createdByUserId: CanonicalId<"access_user">;
  createdAt: string;
  frozenByUserId: CanonicalId<"access_user"> | null;
  frozenAt: string | null;
}

export interface LearningSyllabusDraftInput {
  title: string;
  shortDescription?: string | null;
  publicDescription?: string | null;
  tags?: readonly string[];
  thumbnailMediaId?: CanonicalId<"media_asset"> | null;
  coverMediaId?: CanonicalId<"media_asset"> | null;
  sourceType?: string | null;
  sourceRef?: string | null;
  provenance?: Readonly<Record<string, unknown>> | null;
}
