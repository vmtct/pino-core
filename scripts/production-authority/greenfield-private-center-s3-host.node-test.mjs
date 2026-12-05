import { strict as assert } from "node:assert";
import { readFile, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { createS3PrivateCenterAttemptBucket } from "../../ops/greenfield-private-center-s3-host.ts";
import { createPrivateCenterAttemptStore } from "../../ops/greenfield-private-center-attempt-store.ts";

const credentials = { accessKeyId: "a".repeat(32), secretAccessKey: "b".repeat(64) };
const key = JSON.stringify(["0".repeat(64), "ab530000-0000-0000-0000-000000000000", "fixture", "PREPARE"]);
const fixture = (lose = false, wrong = false) => {
  let value;
  return async (args, env) => {
    assert.equal(args[7], "pino-q1-journal-pap1017");
    assert.match(args[9], /^pap1017-q1-journal\/v1\/private-center-attempts\/[a-f0-9]{64}$/);
    assert.equal(env.AWS_MAX_ATTEMPTS, "1");
    if (args[5] === "put-object") {
      assert.deepEqual(args.slice(-2), ["--if-none-match", "*"]);
      if (value) throw Object.assign(Error("duplicate"), { stderr: "(PreconditionFailed)" });
      value = await readFile(args[11]);
      if (lose) throw Error("simulated response loss");
      return { stdout: JSON.stringify({ ETag: '"fixture"' }) };
    }
    assert.deepEqual(args.slice(10, 12), ["--range", "bytes=0-511"]);
    await writeFile(args.at(-1), wrong ? Buffer.alloc(value.length, 0) : value);
    return { stdout: JSON.stringify({ ETag: '"fixture"', ContentLength: value.length, ContentRange: "bytes 0-"+(value.length-1)+"/"+value.length }) };
  };
};

test("one write and exact readback, then duplicate denial across attempt store instances", async () => {
  const run = fixture();
  assert.equal(await createPrivateCenterAttemptStore(createS3PrivateCenterAttemptBucket(credentials, run)).claim(key), true);
  assert.equal(await createPrivateCenterAttemptStore(createS3PrivateCenterAttemptBucket(credentials, run)).claim(key), false);
});
test("ambiguous first put stays reserved across a new adapter", async () => {
  const run = fixture(true);
  await assert.rejects(createPrivateCenterAttemptStore(createS3PrivateCenterAttemptBucket(credentials, run)).claim(key), /WRITE_UNKNOWN/);
  assert.equal(await createPrivateCenterAttemptStore(createS3PrivateCenterAttemptBucket(credentials, run)).claim(key), false);
});
test("rejects incorrect readback and invalid destination before writes", async () => {
  const run = fixture(false, true);
  const bucket = createS3PrivateCenterAttemptBucket(credentials, run);
  await assert.rejects(bucket.get("outside"), /KEY_INVALID/);
  await assert.rejects(createPrivateCenterAttemptStore(bucket).claim(key), /READBACK_UNVERIFIED/);
});