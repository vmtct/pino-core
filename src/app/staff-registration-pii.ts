const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface StaffRegistrationSensitiveProfile {
  dateOfBirth: string;
  currentAddress: string;
  governmentIdNumber: string;
  bankName: string;
  bankAccountNumber: string;
  bankAccountHolder: string;
  bankBranch: string | null;
}

export async function encryptStaffRegistrationPii(value: StaffRegistrationSensitiveProfile, secret: string): Promise<string> {
  const key = await importKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = encoder.encode(JSON.stringify(value));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
  return `v1.${base64Url(iv)}.${base64Url(new Uint8Array(ciphertext))}`;
}

export async function decryptStaffRegistrationPii(value: string, secret: string): Promise<StaffRegistrationSensitiveProfile> {
  const [version, ivValue, cipherValue] = value.split(".");
  if (version !== "v1" || !ivValue || !cipherValue) throw new TypeError("Invalid staff registration PII envelope");
  const key = await importKey(secret);
  const iv = fromBase64Url(ivValue);
  const cipher = fromBase64Url(cipherValue);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv.buffer as ArrayBuffer }, key, cipher.buffer as ArrayBuffer);
  return JSON.parse(decoder.decode(plaintext)) as StaffRegistrationSensitiveProfile;
}
async function importKey(secret: string): Promise<CryptoKey> {
  if (secret.trim().length < 32) throw new TypeError("STAFF_REGISTRATION_PII_KEY must be at least 32 characters");
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
