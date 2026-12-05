// Synthetic protected smoke for the exact Node S3 adapter. No Core or Workflow mutation.
import { createHash } from "node:crypto";
import { createPrivateCenterAttemptStore } from "../../ops/greenfield-private-center-attempt-store.ts";
import { createS3PrivateCenterAttemptBucket } from "../../ops/greenfield-private-center-s3-host.ts";

const env = process.env;
const phase = process.argv[2];
const repo = "vmtct/pino-core";
const workflow = repo + "/.github/workflows/core-greenfield-attempt-journal-native-smoke.yml@refs/heads/main";
const digest = value => createHash("sha256").update(value).digest("hex");

async function main() {
  if (process.argv.length !== 3 || !["write-loss", "restart-readback"].includes(phase) ||
      env.GITHUB_ACTIONS !== "true" || env.GITHUB_REPOSITORY !== repo || env.GITHUB_REPOSITORY_ID !== "1332939115" ||
      env.GITHUB_ACTOR_ID !== "56582243" || env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
      env.GITHUB_REF !== "refs/heads/main" || env.GITHUB_WORKFLOW_REF !== workflow || env.GITHUB_RUN_ATTEMPT !== "1" ||
      !/^[1-9][0-9]{0,15}$/.test(env.GITHUB_RUN_ID ?? "") || !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? "") ||
      env.EXPECTED_SHA !== env.GITHUB_SHA || env.GITHUB_WORKFLOW_SHA !== env.GITHUB_SHA) {
    throw Error("ATTEMPT_NATIVE_SMOKE_CONTEXT_INVALID");
  }
  const key = JSON.stringify([digest("PAP1017_NATIVE_ATTEMPT_SMOKE_V1:" + env.GITHUB_RUN_ID),
    "00000000-0000-4000-a000-000000000000", "synthetic-native-smoke-" + env.GITHUB_RUN_ID, "PREPARE"]);
  const object = "pap1017-q1-journal/v1/private-center-attempts/" + digest(key);
  const credentials = { accessKeyId: env.R2_JOURNAL_ACCESS_KEY_ID, secretAccessKey: env.R2_JOURNAL_SECRET_ACCESS_KEY };
  if (phase === "write-loss") {
    let confirmed = false;
    const loseResponse = async (url, init) => {
      if (init.method !== "PUT") throw Error("ATTEMPT_NATIVE_SMOKE_UNEXPECTED_READ");
      const reply = await fetch(url, init);
      confirmed = reply.status === 200 && !!reply.headers.get("etag");
      await reply.body?.cancel();
      throw Error("ATTEMPT_NATIVE_SMOKE_SYNTHETIC_RESPONSE_LOSS");
    };
    const store = createPrivateCenterAttemptStore(createS3PrivateCenterAttemptBucket(credentials, loseResponse));
    try {
      await store.claim(key);
      throw Error("ATTEMPT_NATIVE_SMOKE_UNEXPECTED_CLAIM");
    } catch (error) {
      if (!confirmed || error.message !== "PRIVATE_CENTER_ATTEMPT_S3_WRITE_UNKNOWN") throw error;
    }
    console.log("S3_NATIVE_ATTEMPT_AMBIGUOUS_HOLD authority=none");
    return;
  }
  const bucket = createS3PrivateCenterAttemptBucket(credentials);
  const before = await bucket.get(object);
  if (!before || await before.text() !== key) throw Error("ATTEMPT_NATIVE_SMOKE_INITIAL_READBACK_DRIFT");
  let claimed;
  try {
    claimed = await createPrivateCenterAttemptStore(bucket).claim(key);
  } catch (error) {
    if (error.message !== "PRIVATE_CENTER_ATTEMPT_S3_WRITE_UNKNOWN") throw error;
  }
  if (claimed === true) throw Error("ATTEMPT_NATIVE_SMOKE_DUPLICATE_WRITE");
  const after = await bucket.get(object);
  if (!after || after.etag !== before.etag || await after.text() !== key) {
    throw Error("ATTEMPT_NATIVE_SMOKE_FINAL_READBACK_DRIFT");
  }
  console.log("S3_NATIVE_ATTEMPT_RESTART_PASS run=" + env.GITHUB_RUN_ID + " authority=none");
}

main().catch(error => {
  const reason = error instanceof Error && /^(ATTEMPT_NATIVE_SMOKE_|PRIVATE_CENTER_ATTEMPT_)[A-Z_]+$/.test(error.message)
    ? error.message : "ATTEMPT_NATIVE_SMOKE_FAILED";
  console.error(reason);
  process.exitCode = 1;
});