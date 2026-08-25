import type { ParentAuthSessionIssuance } from "./parent-auth";

export const PARENT_PIN_DIGITS = 6;
export const PARENT_PIN_PBKDF2_ITERATIONS = 100_000;
export const PARENT_PIN_PEPPER_VERSION = 1;
export const PARENT_PIN_TEMPORARY_LIFETIME_MS = 72 * 60 * 60 * 1000;
export const PARENT_PIN_CHANGE_SESSION_LIFETIME_MS = 15 * 60 * 1000;
export const PARENT_PIN_MAX_FAILURES = 5;
export const PARENT_PIN_LOCKOUT_MS = 15 * 60 * 1000;

export type ParentPinLoginResult =
  | { authState: "PIN_CHANGE_REQUIRED"; token: string; tokenType: "Bearer"; expiresAt: string }
  | ({ authState: "AUTHENTICATED" } & ParentAuthSessionIssuance);

export function isParentPin(value: string): boolean {
  return /^\d{6}$/.test(value);
}
