import { ZaloOaTokenError } from "./zalo-oa-token-errors";

export interface EncryptedZaloOaToken {
  ciphertext: string;
  iv: string;
}

export class ZaloOaTokenCipher {
  private constructor(private readonly key: CryptoKey) {}

  static async fromBase64UrlKey(encodedKey: string): Promise<ZaloOaTokenCipher> {
    try {
      const raw = decodeBase64Url(encodedKey);
      if (raw.byteLength !== 32) throw new Error("invalid key length");
      const key = await crypto.subtle.importKey("raw", arrayBuffer(raw), { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      return new ZaloOaTokenCipher(key);
    } catch {
      throw new ZaloOaTokenError("ZALO_OA_PRE_DISPATCH_FAILURE");
    }
  }

  async encrypt(plaintext: string, purpose: "access" | "refresh", integrationKey: string): Promise<EncryptedZaloOaToken> {
    if (!validToken(plaintext)) throw new ZaloOaTokenError("ZALO_OA_PRE_DISPATCH_FAILURE");
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: arrayBuffer(iv), additionalData: additionalData(purpose, integrationKey), tagLength: 128 },
        this.key,
        new TextEncoder().encode(plaintext),
      );
      return { ciphertext: encodeBase64Url(new Uint8Array(ciphertext)), iv: encodeBase64Url(iv) };
    } catch {
      throw new ZaloOaTokenError("ZALO_OA_PRE_DISPATCH_FAILURE");
    }
  }

  async decrypt(value: EncryptedZaloOaToken, purpose: "access" | "refresh", integrationKey: string): Promise<string> {
    try {
      const plaintext = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: arrayBuffer(decodeBase64Url(value.iv)), additionalData: additionalData(purpose, integrationKey), tagLength: 128 },
        this.key,
        arrayBuffer(decodeBase64Url(value.ciphertext)),
      );
      const token = new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
      if (!validToken(token)) throw new Error("invalid token shape");
      return token;
    } catch {
      throw new ZaloOaTokenError("ZALO_OA_PRE_DISPATCH_FAILURE");
    }
  }
}

function validToken(value: string): boolean {
  return value.length >= 8 && value.length <= 4096 && value.trim() === value && !Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code <= 31 || code === 127;
  });
}

function additionalData(purpose: string, integrationKey: string): ArrayBuffer {
  return arrayBuffer(new TextEncoder().encode(`pino:zalo-oa:${integrationKey}:${purpose}:v1`));
}

function arrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const result = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(result).set(bytes);
  return result;
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("invalid base64url");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}
