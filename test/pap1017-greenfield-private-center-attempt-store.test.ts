import { expect, it } from "vitest";
import { createPrivateCenterAttemptStore, type PrivateCenterAttemptBucket } from "../ops/greenfield-private-center-attempt-store";

const key = JSON.stringify(["a".repeat(64), "12345678-1234-1234-1234-123456789012", "instance-a", "PREPARE"]);

function fixture({ lose = false, corrupt = false } = {}) {
  const objects = new Map<string, string>();
  const bucket: PrivateCenterAttemptBucket = {
    async put(name, body, options) {
      await Promise.resolve();
      expect(options.onlyIf.get("If-None-Match")).toBe("*");
      if (objects.has(name)) return null;
      objects.set(name, body);
      if (lose) throw Error("lost put acknowledgement");
      return { key: name, size: body.length, etag: "etag" };
    },
    get(name) {
      const body = objects.get(name);
      return Promise.resolve(body === undefined ? null : {
        key: name, size: body.length, etag: "etag", text: () => Promise.resolve(corrupt ? "" : body),
      });
    },
  };
  return { bucket, objects };
}

it("allows one reservation across concurrent hosts and refuses it after restart", async () => {
  const { bucket, objects } = fixture();
  const result = await Promise.all([
    createPrivateCenterAttemptStore(bucket).claim(key),
    createPrivateCenterAttemptStore(bucket).claim(key),
  ]);
  expect(result.sort()).toEqual([false, true]);
  expect(await createPrivateCenterAttemptStore(bucket).claim(key)).toBe(false);
  expect(await createPrivateCenterAttemptStore(bucket).claim(key.replace("PREPARE", "COMMIT"))).toBe(true);
  expect(objects.size).toBe(2);
  for (const name of objects.keys()) {
    expect(name).toMatch(/^pap1017-q1-journal\/v1\/private-center-attempts\/[a-f0-9]{64}$/);
  }
});

it("holds across host restart after a lost storage acknowledgement", async () => {
  const { bucket } = fixture({ lose: true });
  await expect(createPrivateCenterAttemptStore(bucket).claim(key)).rejects.toThrow("lost put acknowledgement");
  expect(await createPrivateCenterAttemptStore(bucket).claim(key)).toBe(false);
});

it("refuses mismatched readback and invalid input without allowing replay", async () => {
  const { bucket, objects } = fixture({ corrupt: true });
  await expect(createPrivateCenterAttemptStore(bucket).claim("../wrong")).rejects.toThrow("PRIVATE_CENTER_ATTEMPT_KEY_INVALID");
  expect(objects.size).toBe(0);
  await expect(createPrivateCenterAttemptStore(bucket).claim(key)).rejects.toThrow("PRIVATE_CENTER_ATTEMPT_READBACK_UNVERIFIED");
  expect(await createPrivateCenterAttemptStore(bucket).claim(key)).toBe(false);
});