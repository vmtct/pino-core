import { parsePhoneNumberFromString } from "libphonenumber-js";
import { invalid } from "./validation";

export function normalizeVietnamesePhone(value: string): string {
  const parsed = parsePhoneNumberFromString(value.trim(), "VN");
  if (!parsed?.isValid()) invalid("phone");
  return parsed.number;
}

export function normalizeEmail(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 320) invalid("email");
  return normalized;
}

