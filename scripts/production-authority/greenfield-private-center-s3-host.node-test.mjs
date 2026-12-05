import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createS3PrivateCenterAttemptBucket } from "../../ops/greenfield-private-center-s3-host.ts";
import { createPrivateCenterAttemptStore } from "../../ops/greenfield-private-center-attempt-store.ts";

const credentials = { accessKeyId: "a".repeat(32), secretAccessKey: "b".repeat(64) };
const key = JSON.stringify(["0".repeat(64), "ab530000-0000-0000-0000-000000000000", "fixture", "PREPARE"]);
const fixture = (lose = false, wrong = false) => {
  let value;
  return async (url, init) => {
    assert.match(url, /^https:\/\/952c3c8a236f8e4cbcf6ee10b86ad70c\.r2\.cloudflarestorage\.com\/pino-q1-journal-pap1017\/pap1017-q1-journal\/v1\/private-center-attempts\/[a-f0-9]{64}$/);
    assert.equal(init.redirect, "error");
    assert.match(init.headers.authorization, /^AWS4-HMAC-SHA256 Credential=.*\/auto\/s3\/aws4_request, SignedHeaders=.*Signature=[a-f0-9]{64}$/);
    if (init.method === "PUT") {
      assert.equal(init.headers["if-none-match"], "*");
      assert.match(init.headers.authorization, /SignedHeaders=content-type;host;if-none-match;/);
      if (value) return new Response(null, { status: 412 });
      value = init.body;
      if (lose) throw Error("simulated response loss");
      return new Response(null, { headers: { ETag: '"fixture"' } });
    }
    assert.equal(init.method, "GET");
    assert.equal(init.headers.range, "bytes=0-511");
    assert.match(init.headers.authorization, /SignedHeaders=host;range;/);
    return new Response(wrong ? "x".repeat(value.length) : value, {
      status: 206,
      headers: { ETag: '"fixture"', "Content-Length": value.length, "Content-Range": "bytes 0-" + (value.length - 1) + "/" + value.length },
    });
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
test("rejects incorrect readback and invalid destination", async () => {
  const bucket = createS3PrivateCenterAttemptBucket(credentials, fixture(false, true));
  await assert.rejects(bucket.get("outside"), /KEY_INVALID/);
  await assert.rejects(createPrivateCenterAttemptStore(bucket).claim(key), /READBACK_UNVERIFIED/);
});