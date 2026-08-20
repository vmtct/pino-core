import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { verifyCloudflareAccessJwt } from "../src/modules/access-control/infrastructure/cloudflare/access-jwt-verifier";

const issuer = "https://pino-test.cloudflareaccess.com";
const config = { teamDomain: issuer, tosAudience: "tos-aud", boAudience: "bo-aud" };
const nowMs = Date.UTC(2026, 7, 20, 8, 0, 0);
const nowSeconds = Math.floor(nowMs / 1000);
let privateKey: CryptoKey;
let publicJwk: JsonWebKey & { kid: string };

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  privateKey = pair.privateKey;
  const exported = await crypto.subtle.exportKey("jwk", pair.publicKey);
  publicJwk = { ...exported, kid: "access-test-key" };
  vi.stubGlobal("fetch", (_input: RequestInfo | URL) => Promise.resolve(Response.json({ keys: [publicJwk] })));
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("Cloudflare Access JWT verification", () => {
  it("accepts a correctly signed BO assertion and normalizes identity", async () => {
    const token = await signToken({
      iss: issuer,
      sub: "cf-subject-1",
      email: "Founder@PINO.Invalid",
      aud: ["bo-aud"],
      exp: nowSeconds + 3600,
      nbf: nowSeconds - 60,
    });

    await expect(verifyCloudflareAccessJwt(token, "BO", config, nowMs)).resolves.toEqual({
      provider: "cloudflare_access",
      subject: "cf-subject-1",
      email: "founder@pino.invalid",
      issuer,
      audience: ["bo-aud"],
      expiresAt: nowSeconds + 3600,
    });
  });

  it("uses a distinct audience for TOS and BO", async () => {
    const token = await signToken(basePayload({ aud: "bo-aud" }));
    await expect(verifyCloudflareAccessJwt(token, "TOS", config, nowMs)).rejects.toMatchObject({
      code: "IDENTITY_AUTHENTICATION_FAILED",
      httpStatus: 401,
    });
  });

  it("denies wrong issuer, expired, and not-yet-valid assertions", async () => {
    const wrongIssuer = await signToken(basePayload({ iss: "https://other.cloudflareaccess.com" }));
    const expired = await signToken(basePayload({ exp: nowSeconds }));
    const notYetValid = await signToken(basePayload({ nbf: nowSeconds + 1 }));

    for (const token of [wrongIssuer, expired, notYetValid]) {
      await expect(verifyCloudflareAccessJwt(token, "BO", config, nowMs)).rejects.toMatchObject({
        code: "IDENTITY_AUTHENTICATION_FAILED",
        httpStatus: 401,
      });
    }
  });

  it("denies malformed claim types instead of leaking a runtime type error", async () => {
    const token = await signToken(basePayload({ email: 42 }));
    await expect(verifyCloudflareAccessJwt(token, "BO", config, nowMs)).rejects.toMatchObject({
      code: "IDENTITY_AUTHENTICATION_FAILED",
      httpStatus: 401,
    });
  });

  it("denies an invalid signature", async () => {
    const valid = await signToken(basePayload());
    const [header, payload] = valid.split(".");
    const forged = `${header}.${payload}.${base64Url(new Uint8Array([1, 2, 3, 4]).buffer)}`;
    await expect(verifyCloudflareAccessJwt(forged, "BO", config, nowMs)).rejects.toMatchObject({
      code: "IDENTITY_AUTHENTICATION_FAILED",
      httpStatus: 401,
    });
  });

  it("denies missing and malformed assertions before identity resolution", async () => {
    await expect(verifyCloudflareAccessJwt(null, "BO", config, nowMs)).rejects.toMatchObject({ code: "IDENTITY_AUTHENTICATION_FAILED" });
    await expect(verifyCloudflareAccessJwt("not-a-jwt", "BO", config, nowMs)).rejects.toMatchObject({ code: "IDENTITY_AUTHENTICATION_FAILED" });
  });
});

function basePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: issuer,
    sub: "cf-subject-default",
    email: "staff@pino.invalid",
    aud: "bo-aud",
    exp: nowSeconds + 3600,
    nbf: nowSeconds - 60,
    ...overrides,
  };
}

async function signToken(payload: Record<string, unknown>): Promise<string> {
  const header = encodeJson({ alg: "RS256", kid: publicJwk.kid, typ: "JWT" });
  const encodedPayload = encodeJson(payload);
  const signingInput = `${header}.${encodedPayload}`;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(signingInput).buffer,
  );
  return `${signingInput}.${base64Url(signature)}`;
}

function encodeJson(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)).buffer);
}

function base64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
