import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { PianoRepertoireItemId } from "./piano-catalog";

export type CatalogStatus = "ACTIVE" | "INACTIVE" | "ARCHIVED";
export type PublicationStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";
export type PathProgramId = CanonicalId<"path_program">;
export type SpecialtyFamilyId = CanonicalId<"specialty_family">;
export type SpecialtyModuleId = CanonicalId<"specialty_module">;
export type SyllabusId = CanonicalId<"syllabus">;

export interface PathProgram { id: PathProgramId; code: string; displayName: string; status: CatalogStatus; version: number; createdAt: string; updatedAt: string }
export interface SpecialtyFamily { id: SpecialtyFamilyId; pathProgramId: PathProgramId; code: string; displayName: string; sortOrder: number; status: CatalogStatus; version: number }
export interface SpecialtyModule { id: SpecialtyModuleId; familyId: SpecialtyFamilyId; pathProgramId: PathProgramId; code: string; displayName: string; level: number; sortOrder: number; status: CatalogStatus; version: number }
export type SpecialtyPrerequisite =
  | { kind: "MODULE"; requiredSpecialtyModuleId: SpecialtyModuleId }
  | { kind: "FAMILY_LEVEL"; requiredFamilyId: SpecialtyFamilyId; minimumLevel: number };
export interface Syllabus {
  id: SyllabusId; pathProgramId: PathProgramId; title: string; shortDescription: string | null;
  publicDescription: string | null; skillSummary: string | null; keywords: string | null;
  ageMinMonths: number | null; ageMaxMonths: number | null;
  thumbnailMediaAssetId: CanonicalId<"media_asset"> | null; coverMediaAssetId: CanonicalId<"media_asset"> | null;
  specialtyModuleId: SpecialtyModuleId | null; pianoRepertoireItemId:PianoRepertoireItemId|null; publicationStatus: PublicationStatus; sortOrder: number; version: number;
}

export function normalizedCode(value: string): string {
  const code = value.trim().toLowerCase();
  if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(code) || code.length > 64) invalid("code");
  return code;
}
export function requiredText(value: string, field: string, max = 200): string { const text=value.trim(); if(text.length===0||text.length>max)invalid(field); return text; }
export function nonNegativeInteger(value: number, field: string): number { if(!Number.isInteger(value)||value<0)invalid(field); return value; }
export function positiveInteger(value: number, field: string): number { if(!Number.isInteger(value)||value<=0)invalid(field); return value; }
export function invalid(field: string): never { throw new DomainError({ code:ErrorCode.InvalidInput,message:"The catalog request contains invalid data",category:"validation",httpStatus:400,details:{field} }); }
