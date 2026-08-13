declare const canonicalIdBrand: unique symbol;

export type CanonicalId<TKind extends string = string> = string & {
  readonly [canonicalIdBrand]: TKind;
};

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isCanonicalId(value: string): value is CanonicalId {
  return UUID_V7_PATTERN.test(value);
}

export function parseCanonicalId<TKind extends string = string>(value: string): CanonicalId<TKind> {
  if (!isCanonicalId(value)) {
    throw new TypeError("Canonical IDs must be lowercase UUIDv7 strings");
  }
  return value as CanonicalId<TKind>;
}

export function createCanonicalId<TKind extends string = string>(now = Date.now()): CanonicalId<TKind> {
  if (!Number.isSafeInteger(now) || now < 0 || now > 0xffffffffffff) {
    throw new RangeError("UUIDv7 timestamp must fit in 48 bits");
  }

  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let timestamp = now;
  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = timestamp % 256;
    timestamp = Math.floor(timestamp / 256);
  }

  bytes[6] = 0x70 | (bytes[6]! & 0x0f);
  bytes[8] = 0x80 | (bytes[8]! & 0x3f);

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return parseCanonicalId<TKind>(
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
  );
}

