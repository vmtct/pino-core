// Node-hosted attempt storage for the protected release operator.
import { createHash, createHmac } from "node:crypto";
import type { PrivateCenterAttemptBucket } from "./greenfield-private-center-attempt-store";

const bucket = "pino-q1-journal-pap1017";
const host = "952c3c8a236f8e4cbcf6ee10b86ad70c.r2.cloudflarestorage.com";
const objectKey = /^pap1017-q1-journal\/v1\/private-center-attempts\/[a-f0-9]{64}$/;
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const hmac = (key: Buffer | string, value: string) => createHmac("sha256", key).update(value).digest();
const maxBytes = 512;

export function createS3PrivateCenterAttemptBucket(
  credentials: { accessKeyId: string; secretAccessKey: string },
  request: typeof fetch = fetch,
): PrivateCenterAttemptBucket {
  const { accessKeyId, secretAccessKey } = credentials;
  if (!/^[a-f0-9]{32}$/.test(accessKeyId) || !/^[a-f0-9]{64}$/.test(secretAccessKey)) {
    throw Error("PRIVATE_CENTER_ATTEMPT_S3_CREDENTIAL_INVALID");
  }
  async function invoke(method: "PUT" | "GET", key: string, body = "") {
    if (!objectKey.test(key)) throw Error("PRIVATE_CENTER_ATTEMPT_S3_KEY_INVALID");
    const path = "/" + bucket + "/" + key;
    const date = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
    const day = date.slice(0, 8);
    const scope = day + "/auto/s3/aws4_request";
    const digest = sha256(body);
    const headers: Record<string, string> = {
      host,
      "x-amz-content-sha256": digest,
      "x-amz-date": date,
    };
    if (method === "PUT") {
      headers["content-type"] = "application/json";
      headers["if-none-match"] = "*";
    } else {
      headers.range = "bytes=0-511";
    }
    const names = Object.keys(headers).sort();
    const signed = names.join(";");
    const canonical = names.map(name => name + ":" + headers[name] + "\n").join("");
    const fingerprint = sha256([method, path, "", canonical, signed, digest].join("\n"));
    const message = ["AWS4-HMAC-SHA256", date, scope, fingerprint].join("\n");
    const signingKey = hmac(hmac(hmac(hmac("AWS4" + secretAccessKey, day), "auto"), "s3"), "aws4_request");
    headers.authorization = "AWS4-HMAC-SHA256 Credential=" + accessKeyId + "/" + scope +
      ", SignedHeaders=" + signed + ", Signature=" + hmac(signingKey, message).toString("hex");
    return request("https://" + host + path, {
      method, headers, ...(method === "PUT" ? { body } : {}), redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  }
  return {
    async put(key, body, options) {
      const size = Buffer.byteLength(body);
      if (!objectKey.test(key) || options.onlyIf.get("If-None-Match") !== "*" || size < 1 || size > maxBytes) {
        throw Error("PRIVATE_CENTER_ATTEMPT_S3_WRITE_INVALID");
      }
      try {
        const reply = await invoke("PUT", key, body);
        await reply.body?.cancel();
        if (reply.status === 412) return null;
        const etag = reply.headers.get("etag");
        if (reply.status === 200 && etag) return { key, etag, size };
      } catch {
        // A response or transport failure after invocation can be ambiguous.
      }
      throw Error("PRIVATE_CENTER_ATTEMPT_S3_WRITE_UNKNOWN");
    },
    async get(key) {
      if (!objectKey.test(key)) throw Error("PRIVATE_CENTER_ATTEMPT_S3_KEY_INVALID");
      try {
        const reply = await invoke("GET", key);
        const reader = reply.body?.getReader();
        try {
          const size = Number(reply.headers.get("content-length"));
          const etag = reply.headers.get("etag");
          if (reader && reply.status === 206 && etag && Number.isInteger(size) && size > 0 && size <= maxBytes &&
              reply.headers.get("content-range") === "bytes 0-" + (size - 1) + "/" + size) {
            const bytes = new Uint8Array(size);
            let offset = 0;
            for (;;) {
              const chunk = await reader.read();
              if (chunk.done) break;
              if (offset + chunk.value.length > size) throw Error("PRIVATE_CENTER_ATTEMPT_S3_READ_SIZE");
              bytes.set(chunk.value, offset);
              offset += chunk.value.length;
            }
            if (offset === size) {
              const body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
              return { key, etag, size, text: () => Promise.resolve(body) };
            }
          }
        } finally {
          await reader?.cancel();
        }
      } catch {
        // Avoid propagating provider payloads beyond this credential boundary.
      }
      throw Error("PRIVATE_CENTER_ATTEMPT_S3_READ_UNVERIFIED");
    },
  };
}