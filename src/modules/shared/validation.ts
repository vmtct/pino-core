import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";

export function requireText(value: string, field: string, max = 200): string {
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > max) invalid(field);
  return normalized;
}

export function requireDate(value: string, field: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid(field);
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) invalid(field);
  return value;
}

export function invalid(field: string): never {
  throw new DomainError({
    code: ErrorCode.InvalidInput,
    message: "The request contains invalid data",
    category: "validation",
    httpStatus: 400,
    details: { field },
  });
}

