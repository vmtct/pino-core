import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type PracticeResourceId = CanonicalId<"practice_resource">;
export type PracticeResourceVersionId = CanonicalId<"practice_resource_version">;
export type PracticePageId = CanonicalId<"practice_page">;
export type PracticeFamily = "STARTER" | "JOURNEY" | "SPECIALTY";
export type PracticeVersionStatus = "DRAFT" | "PUBLISHED";
export const PIANO_PRACTICE_FORMAT_V1 = "PIANO_SHEET_176X250_8ROW_V1" as const;

export interface PracticePage {
  id: PracticePageId;
  versionId: PracticeResourceVersionId;
  order: number;
  sheetMediaAssetId: CanonicalId<"media_asset">;
  worksheetMediaAssetId: CanonicalId<"media_asset"> | null;
  revision: number;
}

export interface PracticeResourceVersion {
  id: PracticeResourceVersionId;
  resourceId: PracticeResourceId;
  versionNumber: number;
  title: string;
  formatDefinition: typeof PIANO_PRACTICE_FORMAT_V1;
  status: PracticeVersionStatus;
  revision: number;
  publishedAt: string | null;
  pages: PracticePage[];
}

export interface PracticeResource {
  id: PracticeResourceId;
  pathProgramId: CanonicalId<"path_program">;
  pianoRepertoireItemId: CanonicalId<"piano_repertoire_item">;
  family: PracticeFamily;
  title: string;
  currentPublishedVersionId: PracticeResourceVersionId | null;
  revision: number;
}
