import type { PersonGender } from "../modules/identity/domain/person";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface StaffRegistrationSensitiveProfile {
  /** PAP-2522: explicit original affirmative consent; absent in legacy envelopes. */
  consentAccepted?: true;
  /** PAP-2488: absent in legacy envelopes; never infer a value. */
  gender?: PersonGender | null;
  dateOfBirth: string | null;
  currentAddress: string | null;
  governmentIdNumber: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankAccountHolder: string | null;
  bankBranch: string | null;
}

export async function encryptStaffRegistrationPii(value: StaffRegistrationSensitiveProfile, secret: string, registrationRequestId: string): Promise<string> {
  const key = await importKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = encoder.encode(JSON.stringify(value));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv: asArrayBuffer(iv), additionalData: asArrayBuffer(aad(registrationRequestId)), tagLength: 128 }, key, asArrayBuffer(plaintext));
  return `v1.${base64Url(iv)}.${base64Url(new Uint8Array(ciphertext))}`;
}

export async function decryptStaffRegistrationPii(value: string, secret: string, registrationRequestId: string): Promise<StaffRegistrationSensitiveProfile> {
  const parts = value.split(".");
  if (parts.length !== 3) throw new TypeError("Invalid staff registration PII envelope");
  const [version, ivValue, cipherValue] = parts;
  if (version !== "v1" || !ivValue || !cipherValue) throw new TypeError("Invalid staff registration PII envelope");
  const key = await importKey(secret);
  const iv = fromBase64Url(ivValue);
  const cipher = fromBase64Url(cipherValue);
  if (iv.byteLength !== 12) throw new TypeError("Invalid staff registration PII nonce");
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: asArrayBuffer(iv), additionalData: asArrayBuffer(aad(registrationRequestId)), tagLength: 128 }, key, asArrayBuffer(cipher));
  const decoded: unknown = JSON.parse(decoder.decode(plaintext));
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) throw new TypeError("Invalid staff registration PII profile");
  const profile = decoded as StaffRegistrationSensitiveProfile;
  if (Object.hasOwn(profile, "gender") && profile.gender !== null && profile.gender !== "MALE" && profile.gender !== "FEMALE") throw new TypeError("Invalid staff registration gender");
  return profile;
}
async function importKey(secret: string): Promise<CryptoKey> {
  const secretBytes = encoder.encode(secret);
  if (secretBytes.byteLength < 32) throw new TypeError("STAFF_REGISTRATION_PII_KEY must be at least 32 bytes");
  const digest = await crypto.subtle.digest("SHA-256", secretBytes);
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function aad(registrationRequestId: string): Uint8Array {
  return encoder.encode(`WFM-ONB|staff-registration-pii|v1|${registrationRequestId}`);
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) throw new TypeError("Invalid staff registration PII base64url");
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  let binary: string;
  try { binary = atob(padded); } catch { throw new TypeError("Invalid staff registration PII base64url"); }
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  if (base64Url(bytes) !== value) throw new TypeError("Invalid staff registration PII base64url");
  return bytes;
}
