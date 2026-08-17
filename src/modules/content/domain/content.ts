export const PINER_CONTENT_PRODUCT = "piner" as const;
export const PINER_DEFAULT_LOCALE = "vi-VN" as const;

export type ContentValueType = "label" | "text" | "cta" | "rich_text";

export interface PinerContentDefault {
  readonly key: string;
  readonly surface: string;
  readonly section: string;
  readonly type: ContentValueType;
  readonly value: string;
}

export interface ContentRelease {
  id: string;
  product: string;
  locale: string;
  releaseNumber: number;
  releaseKey: string;
  publishedAt: string;
  publishedBy: string;
}

export interface FounderContentEntry {
  id: string;
  key: string;
  surface: string;
  section: string;
  type: ContentValueType;
  fallbackValue: string;
  publishedValue: string;
  draftValue: string | null;
  effectiveValue: string;
  hasDraft: boolean;
}

export interface PublishedContentBundle {
  product: typeof PINER_CONTENT_PRODUCT;
  locale: string;
  release: ContentRelease | null;
  copy: Record<string, string>;
}

const KEY_PATTERN = /^piner\.[a-z0-9_.-]+$/;
const LOCALE_PATTERN = /^[a-z]{2}(?:-[A-Z]{2})?$/;
const MAX_COPY_LENGTH = 8_000;

export function assertPinerContentKey(value: unknown): string {
  if (typeof value !== "string" || !KEY_PATTERN.test(value)) {
    throw new TypeError("Piner content key must be a semantic piner.* key");
  }
  return value;
}

export function assertContentLocale(value: unknown): string {
  const locale = value === undefined ? PINER_DEFAULT_LOCALE : value;
  if (typeof locale !== "string" || !LOCALE_PATTERN.test(locale)) {
    throw new TypeError("Content locale must be a valid language or language-region tag");
  }
  return locale;
}

export function assertContentValue(value: unknown): string {
  if (typeof value !== "string") throw new TypeError("Content value must be a string");
  const normalized = value.replace(/\r\n/g, "\n").trim();
  if (!normalized) throw new TypeError("Content value cannot be empty");
  if (normalized.length > MAX_COPY_LENGTH) throw new TypeError(`Content value cannot exceed ${MAX_COPY_LENGTH} characters`);
  return normalized;
}
