import { isCanonicalId } from "../platform/ids/canonical-id";

/** PAP-2537: current Staff bank profile, independent of original registration evidence.
 * This contract is intentionally not mounted until persistence, authority and delivery are ready. */
export const STAFF_BANK_FIELDS = ["bankName", "bankAccountNumber", "bankAccountHolder", "bankBranch"] as const;
export type StaffBankField = typeof STAFF_BANK_FIELDS[number];
export type StaffBankProfile = Record<StaffBankField, string | null>;
export type StaffBankBinding = {
  staffMemberId: string; sourceRegistrationId: string; sourceCenterId: string;
  sourceRegistrationVersion: number; version: number;
};
const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8", { fatal: true });
const limits: Record<StaffBankField, number> = {
  bankName: 120, bankAccountNumber: 34, bankAccountHolder: 160, bankBranch: 160,
};
const invalid = (): never => { throw new TypeError("Invalid current Staff bank profile"); };
const positive = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
export function normalizeStaffBankValue(field: StaffBankField, value: unknown): string | null {
  if (!STAFF_BANK_FIELDS.includes(field)) invalid();
  if (value === null) return null;
  if (typeof value !== "string" || value.length > 500 ||
      Array.from(value).some(ch => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) return invalid();
  let normalized = value.trim();
  if (!normalized) return null;
  if (field === "bankAccountNumber") {
    normalized = normalized.replace(/ /g, "");
    if (!/^[A-Za-z0-9.-]{4,34}$/.test(normalized)) return invalid();
  }
  if (normalized.length > limits[field]) return invalid();
  return normalized;
}
export function normalizeStaffBankProfile(value: unknown): StaffBankProfile {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== STAFF_BANK_FIELDS.length || STAFF_BANK_FIELDS.some(field => !Object.hasOwn(row, field))) return invalid();
  return {
    bankName: normalizeStaffBankValue("bankName", row.bankName),
    bankAccountNumber: normalizeStaffBankValue("bankAccountNumber", row.bankAccountNumber),
    bankAccountHolder: normalizeStaffBankValue("bankAccountHolder", row.bankAccountHolder),
    bankBranch: normalizeStaffBankValue("bankBranch", row.bankBranch),
  };
}
export function patchStaffBankProfile(current: StaffBankProfile, field: StaffBankField, raw: unknown): { profile: StaffBankProfile; changed: boolean } {
  const previous = normalizeStaffBankProfile(current), value = normalizeStaffBankValue(field, raw);
  return { profile: { ...previous, [field]: value }, changed: previous[field] !== value };
}
function bindingBytes(binding: StaffBankBinding): Uint8Array {
  if (!binding || ![binding.staffMemberId, binding.sourceRegistrationId, binding.sourceCenterId].every(x => typeof x === "string" && isCanonicalId(x)) ||
      !positive(binding.sourceRegistrationVersion) || !positive(binding.version)) return invalid();
  return encoder.encode(JSON.stringify(["WFM-STAFF|current-bank-profile|v1", binding.staffMemberId,
    binding.sourceRegistrationId, binding.sourceCenterId, binding.sourceRegistrationVersion, binding.version]));
}
function asBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length); copy.set(bytes); return copy.buffer;
}
function encode64(bytes: Uint8Array): string {
  let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
function decode64(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) return invalid();
  let binary: string;
  try { binary = atob(value.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(value.length / 4) * 4, "=")); }
  catch { return invalid(); }
  const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
  if (encode64(bytes) !== value) return invalid();
  return bytes;
}
async function importKey(secret: string): Promise<CryptoKey> {
  if (typeof secret !== "string" || encoder.encode(secret).length < 32) return invalid();
  // Separate key derivation domain: this is not a Staff registration PII envelope.
  const digest = await crypto.subtle.digest("SHA-256", asBuffer(encoder.encode("WFM-STAFF|current-bank-key|v1\0" + secret)));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export async function encryptStaffBankProfile(profile: StaffBankProfile, secret: string, binding: StaffBankBinding): Promise<string> {
  const value = normalizeStaffBankProfile(profile), aad = bindingBytes(binding);
  const key = await importKey(secret), iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv: asBuffer(iv), additionalData: asBuffer(aad), tagLength: 128 },
    key, asBuffer(encoder.encode(JSON.stringify(value))));
  return "v1." + encode64(iv) + "." + encode64(new Uint8Array(cipher));
}
export async function decryptStaffBankProfile(envelope: string, secret: string, binding: StaffBankBinding): Promise<StaffBankProfile> {
  if (typeof envelope !== "string" || envelope.length > 8192) return invalid();
  const [version, nonce, cipher, ...rest] = envelope.split(".");
  if (version !== "v1" || !nonce || !cipher || rest.length) return invalid();
  const iv = decode64(nonce), ciphertext = decode64(cipher), aad = bindingBytes(binding);
  if (iv.length !== 12 || ciphertext.length < 17) return invalid();
  try {
    const key = await importKey(secret);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: asBuffer(iv), additionalData: asBuffer(aad), tagLength: 128 },
      key, asBuffer(ciphertext));
    const raw: unknown = JSON.parse(decoder.decode(plain));
    const normalized = normalizeStaffBankProfile(raw);
    if (JSON.stringify(normalized) !== JSON.stringify(raw)) return invalid();
    return normalized;
  } catch { return invalid(); }
}
