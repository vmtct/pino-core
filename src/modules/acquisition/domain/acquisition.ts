import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

export const SOURCE_BRANDS = ["PINO_HOUSE", "TOPPI"] as const;
export const SOURCE_SURFACES = ["PINO_HOUSE_WEB", "TOPPI_WEB", "STAFF"] as const;
export const INTENT_KINDS = ["OPEN_STUDIO", "PROGRAM_INTEREST", "GENERAL_INQUIRY"] as const;
export const INTENT_STATUSES = ["SUBMITTED", "CONTACTED", "CONTACT_VERIFIED", "CLOSED"] as const;

export type AcquisitionSourceBrand = typeof SOURCE_BRANDS[number];
export type AcquisitionSourceSurface = typeof SOURCE_SURFACES[number];
export type AcquisitionIntentKind = typeof INTENT_KINDS[number];
export type AcquisitionIntentStatus = typeof INTENT_STATUSES[number];
export type AcquisitionVerificationMethod = "ZALO_MANUAL";

export interface AcquisitionProvenance {
  /** Reserved Core-owned Center affinity for STAFF-created Intents. Public transport never accepts this key. */
  centerId?: string;
  campaignCode?: string;
  activityRef?: string;
  sessionRef?: string;
  landingVariant?: string;
}

export function normalizeAcquisitionPhone(value: string): string {
  let digits = value.replace(/\D/g, "");
  if (/^84\d{9}$/.test(digits)) digits = `0${digits.slice(2)}`;
  if (!/^0\d{9}$/.test(digits)) invalid("Acquisition mobile is invalid");
  return digits;
}

export function sourceBrand(value: unknown): AcquisitionSourceBrand {
  if (!SOURCE_BRANDS.includes(value as AcquisitionSourceBrand)) invalid("Acquisition source brand is invalid");
  return value as AcquisitionSourceBrand;
}

export function sourceSurface(value: unknown): AcquisitionSourceSurface {
  if (!SOURCE_SURFACES.includes(value as AcquisitionSourceSurface)) invalid("Acquisition source surface is invalid");
  return value as AcquisitionSourceSurface;
}

export function intentKind(value: unknown): AcquisitionIntentKind {
  if (!INTENT_KINDS.includes(value as AcquisitionIntentKind)) invalid("Acquisition intent kind is invalid");
  return value as AcquisitionIntentKind;
}

export function childAge(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (!Number.isSafeInteger(value) || Number(value) < 2 || Number(value) > 17) invalid("Child age is invalid");
  return Number(value);
}

export function publicSourcePair(brand: AcquisitionSourceBrand, surface: AcquisitionSourceSurface): void {
  if (surface === "STAFF") invalid("Public acquisition cannot use STAFF source");
  if (brand === "PINO_HOUSE" && surface !== "PINO_HOUSE_WEB") invalid("Acquisition source pair is invalid");
  if (brand === "TOPPI" && surface !== "TOPPI_WEB") invalid("Acquisition source pair is invalid");
}

export function provenance(input: AcquisitionProvenance): AcquisitionProvenance {
  const out: AcquisitionProvenance = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (typeof value !== "string" || !value.trim() || value.trim().length > 160) invalid(`Acquisition ${key} is invalid`);
    (out as Record<string, string>)[key] = value.trim();
  }
  return out;
}

function invalid(message: string): never {
  throw new DomainError({
    code: ErrorCode.AcquisitionInvalidInput,
    message,
    category: "validation",
    httpStatus: 400,
  });
}