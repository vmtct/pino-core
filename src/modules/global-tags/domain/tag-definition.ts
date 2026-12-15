/** PAP-2839 — Global Tag Definition, backend-only contract. */
import type { CanonicalId } from "../../../platform/ids/canonical-id";

export const TAG_COLORS = ["neutral", "accent", "info", "success", "warning", "danger"] as const;
export type TagColor = typeof TAG_COLORS[number];
export type TagStatus = "ACTIVE" | "ARCHIVED";
export type TagId = CanonicalId<"global_tag">;
export interface TagDraft {
  readonly key: string;
  readonly label: string;
  readonly description: string | null;
  readonly color: TagColor;
}
export interface TagDefinition extends TagDraft {
  readonly id: TagId;
  readonly status: TagStatus;
  readonly version: number;
  readonly createdAt: string;
  readonly createdByUserId: CanonicalId<"access_user">;
  readonly updatedAt: string;
  readonly updatedByUserId: CanonicalId<"access_user">;
}
export interface TagPatch {
  readonly expectedVersion: number;
  readonly label?: string;
  readonly description?: string | null;
  readonly color?: TagColor;
}
export class TagContractError extends Error {
  readonly code: string;
  readonly status: 400 | 409 | 422;
  constructor(code: string, status: 400 | 409 | 422 = 422) {
    super(code);
    this.name = "TagContractError";
    this.code = code;
    this.status = status;
  }
}
function reject(code: string, status: 400 | 409 | 422 = 422): never {
  throw new TagContractError(code, status);
}
function object(raw: unknown, fields: readonly string[]): Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw) ||
      (Object.getPrototypeOf(raw) !== Object.prototype && Object.getPrototypeOf(raw) !== null)) {
    reject("TAG_BODY_INVALID", 400);
  }
  const input = raw as Record<string, unknown>;
  if (Object.keys(input).some(key => !fields.includes(key))) reject("TAG_FIELD_NOT_ALLOWED", 400);
  return input;
}
function cleanText(raw: unknown, max: number, code: string): string {
  if (typeof raw !== "string") reject(code);
  const value = raw.trim().normalize("NFC");
  if (value.length === 0 || [...value].length > max || [...value].some(character => { const point = character.charCodeAt(0); return point <= 31 || point === 127; })) reject(code);
  return value;
}
export function normalizeTagKey(raw: unknown): string {
  if (typeof raw !== "string") reject("TAG_KEY_INVALID");
  const input = raw.trim();
  if (!/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(input) || input.length > 64) reject("TAG_KEY_INVALID");
  return input.toLowerCase();
}
function label(raw: unknown): string { return cleanText(raw, 80, "TAG_LABEL_INVALID"); }
function description(raw: unknown): string | null {
  return raw === null ? null : cleanText(raw, 500, "TAG_DESCRIPTION_INVALID");
}
function color(raw: unknown): TagColor {
  if (typeof raw !== "string" || !(TAG_COLORS as readonly string[]).includes(raw)) reject("TAG_COLOR_INVALID");
  return raw as TagColor;
}
function version(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 1) reject("TAG_VERSION_INVALID", 400);
  return raw;
}
export function parseTagDraft(raw: unknown): TagDraft {
  const input = object(raw, ["key", "label", "description", "color"]);
  return { key: normalizeTagKey(input.key), label: label(input.label),
    description: input.description === undefined ? null : description(input.description),
    color: color(input.color) };
}
export function parseTagPatch(raw: unknown): TagPatch {
  const input = object(raw, ["expectedVersion", "label", "description", "color"]);
  const keys = ["label", "description", "color"] as const;
  if (!keys.some(key => Object.hasOwn(input, key))) reject("TAG_PATCH_EMPTY", 400);
  return { expectedVersion: version(input.expectedVersion),
    ...(Object.hasOwn(input, "label") ? { label: label(input.label) } : {}),
    ...(Object.hasOwn(input, "description") ? { description: description(input.description) } : {}),
    ...(Object.hasOwn(input, "color") ? { color: color(input.color) } : {}) };
}
export function parseTagArchive(raw: unknown): { expectedVersion: number } {
  const input = object(raw, ["expectedVersion"]);
  return { expectedVersion: version(input.expectedVersion) };
}
/** Domain precondition only. The persistence writer must enforce CAS atomically. */
export function assertActiveTagVersion(current: Pick<TagDefinition, "status" | "version">, expectedVersion: number): void {
  if (current.version !== version(expectedVersion)) reject("TAG_VERSION_CONFLICT", 409);
  if (current.status !== "ACTIVE") reject("TAG_ARCHIVED", 409);
}
/** Advisory identity check; the database unique constraint remains authoritative. */
export function assertTagKeyAvailable(key: string, existingKeys: readonly string[]): void {
  const normalized = normalizeTagKey(key);
  if (existingKeys.some(existing => normalizeTagKey(existing) === normalized)) reject("TAG_KEY_CONFLICT", 409);
}
