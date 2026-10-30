import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CenterId } from "../../center/domain/center";

export type TermId = CanonicalId<"term">;
export type TermWeekId = CanonicalId<"term-week">;
export type RhythmKey = string & { readonly __rhythmKey: unique symbol };

export interface Term {
  id: TermId;
  /** GLOBAL retains centerId only as a legacy storage anchor. */
  scopeType?: "CENTER" | "GLOBAL";
  centerId: CenterId;
  code: string;
  displayName: string;
  startDate: string;
  endDate: string;
  createdAt: string;
  updatedAt: string;
}

export interface TermWeek {
  id: TermWeekId;
  termId: TermId;
  code: string;
  ordinal: number;
  startDate: string;
  endDate: string;
  rhythmKey: RhythmKey;
  createdAt: string;
  updatedAt: string;
}

export interface TermWeekContext {
  id: TermWeekId;
  /** GLOBAL retains centerId only as a legacy storage anchor. */
  scopeType?: "CENTER" | "GLOBAL";
  centerId: CenterId;
  startDate: string;
  endDate: string;
}

const RHYTHM_KEY_PATTERN = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

export function parseRhythmKey(value: string): RhythmKey {
  const candidate = value.trim();
  if (candidate.length > 96 || !RHYTHM_KEY_PATTERN.test(candidate)) {
    invalid("rhythmKey must be an uppercase extensible key such as SHOWCASE_PREP");
  }
  return candidate as RhythmKey;
}

export function validateDateRange(startDate: string, endDate: string): void {
  validateIsoDate(startDate, "startDate");
  validateIsoDate(endDate, "endDate");
  if (endDate < startDate) invalid("endDate must be on or after startDate");
}

export function validateIsoDate(value: string, field = "date"): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid(`${field} must use YYYY-MM-DD`);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) {
    invalid(`${field} must be a real calendar date`);
  }
  return value;
}

export function validateOrdinal(ordinal: number): void {
  if (!Number.isSafeInteger(ordinal) || ordinal <= 0) invalid("ordinal must be a positive integer");
}

export function validateText(value: string, field: string, maxLength: number): string {
  const candidate = value.trim();
  if (!candidate || candidate.length > maxLength) invalid(`${field} must contain 1-${maxLength} characters`);
  return candidate;
}

function invalid(message: string): never {
  throw new DomainError({
    code: ErrorCode.OperatingCycleInvalidInput,
    message,
    category: "validation",
    httpStatus: 400,
  });
}
