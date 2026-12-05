// The protected host must attest this dedicated binding and its retention
// within assertWindow before the controller can reserve an attempt.
import type { PrivateCenterAttemptStore } from "./greenfield-private-center-control";

export interface PrivateCenterAttemptBucket {
  put(key: string, body: string, options: { onlyIf: Headers }): Promise<Pick<R2Object, "key" | "etag" | "size"> | null>;
  get(key: string): Promise<Pick<R2ObjectBody, "key" | "etag" | "size" | "text"> | null>;
}

export function createPrivateCenterAttemptStore(bucket: PrivateCenterAttemptBucket): PrivateCenterAttemptStore {
  if (typeof bucket?.put !== "function" || typeof bucket.get !== "function") {
    throw Error("PRIVATE_CENTER_ATTEMPT_BINDING_REQUIRED");
  }
  return {
    async claim(key) {
      if (!/^\["[a-f0-9]{64}","[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}","[A-Za-z0-9_-]{1,100}","(?:CREATE|PREPARE|COMMIT|READBACK)"\]$/.test(key)) {
        throw Error("PRIVATE_CENTER_ATTEMPT_KEY_INVALID");
      }
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
      // Use the existing locked namespace, outside UUID-keyed Q1 journal chains.
      const name = "pap1017-q1-journal/v1/private-center-attempts/" +
        Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
      const written = await bucket.put(name, key, { onlyIf: new Headers({ "If-None-Match": "*" }) });
      if (written === null) return false;
      if (written?.key !== name || !written.etag || written.size !== key.length) {
        throw Error("PRIVATE_CENTER_ATTEMPT_WRITE_UNVERIFIED");
      }
      const stored = await bucket.get(name);
      if (stored?.key !== name || stored.etag !== written.etag || stored.size !== key.length ||
          await stored.text() !== key) {
        throw Error("PRIVATE_CENTER_ATTEMPT_READBACK_UNVERIFIED");
      }
      return true;
    },
  };
}