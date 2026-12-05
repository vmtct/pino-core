// Node-hosted attempt storage for the protected release operator.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { PrivateCenterAttemptBucket } from "./greenfield-private-center-attempt-store";

const bucket = "pino-q1-journal-pap1017";
const endpoint = "https://952c3c8a236f8e4cbcf6ee10b86ad70c.r2.cloudflarestorage.com";
const objectKey = /^pap1017-q1-journal\/v1\/private-center-attempts\/[a-f0-9]{64}$/;
const execute = promisify(execFile);
type Runner = (args: string[], env: Record<string, string | undefined>) => Promise<{ stdout: string }>;

const runAws: Runner = (args, env) => execute("aws", args, {
  // Core augments ProcessEnv with app settings that the isolated AWS CLI does not need.
  env: env as NodeJS.ProcessEnv, encoding: "utf8", timeout: 15_000, maxBuffer: 16_384, windowsHide: true,
});

export function createS3PrivateCenterAttemptBucket(
  credentials: { accessKeyId: string; secretAccessKey: string },
  run: Runner = runAws,
): PrivateCenterAttemptBucket {
  if (!/^[a-f0-9]{32}$/.test(credentials.accessKeyId) || !/^[a-f0-9]{64}$/.test(credentials.secretAccessKey)) {
    throw Error("PRIVATE_CENTER_ATTEMPT_S3_CREDENTIAL_INVALID");
  }
  const invoke = async (operation: "put-object" | "get-object", key: string, args: string[], folder: string) => {
    const env = {
      PATH: process.env.PATH,
      SYSTEMROOT: process.env.SYSTEMROOT,
      AWS_ACCESS_KEY_ID: credentials.accessKeyId,
      AWS_SECRET_ACCESS_KEY: credentials.secretAccessKey,
      AWS_DEFAULT_REGION: "auto",
      AWS_MAX_ATTEMPTS: "1",
      AWS_EC2_METADATA_DISABLED: "true",
      AWS_CONFIG_FILE: join(folder, "unused-config"),
      AWS_SHARED_CREDENTIALS_FILE: join(folder, "unused-credentials"),
      AWS_PAGER: "",
    };
    const reply = await run(["--endpoint-url", endpoint, "--output", "json", "s3api", operation,
      "--bucket", bucket, "--key", key, ...args], env);
    return JSON.parse(reply.stdout) as { ETag?: string; ContentLength?: number; ContentRange?: string };
  };
  const withObject = async <T>(key: string, action: (folder: string, file: string) => Promise<T>) => {
    if (!objectKey.test(key)) throw Error("PRIVATE_CENTER_ATTEMPT_S3_KEY_INVALID");
    const folder = await mkdtemp(join(tmpdir(), "pino-attempt-"));
    try {
      return await action(folder, join(folder, "object"));
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  };
  return {
    async put(key, body, options) {
      const size = Buffer.byteLength(body);
      if (options.onlyIf.get("If-None-Match") !== "*" || size < 1 || size > 512) {
        throw Error("PRIVATE_CENTER_ATTEMPT_S3_WRITE_INVALID");
      }
      return withObject(key, async (folder, file) => {
        await writeFile(file, body, { flag: "wx", mode: 0o600 });
        try {
          const reply = await invoke("put-object", key, ["--body", file, "--if-none-match", "*"], folder);
          if (!reply.ETag) throw Error("PRIVATE_CENTER_ATTEMPT_S3_WRITE_UNVERIFIED");
          return { key, etag: reply.ETag, size };
        } catch (error) {
          const stderr = (error as { stderr?: unknown })?.stderr;
          if (typeof stderr === "string" && /\(PreconditionFailed\)/.test(stderr)) return null;
          // eslint-disable-next-line preserve-caught-error -- Suppress CLI arguments and stderr crossing the credential boundary.
          throw Error("PRIVATE_CENTER_ATTEMPT_S3_WRITE_UNKNOWN");
        }
      });
    },
    async get(key) {
      return withObject(key, async (folder, file) => {
        try {
          const reply = await invoke("get-object", key, ["--range", "bytes=0-511", file], folder);
          const size = reply.ContentLength;
          if (!reply.ETag || typeof size !== "number" || !Number.isSafeInteger(size) || size < 1 || size > 512 ||
              reply.ContentRange !== "bytes 0-" + (size - 1) + "/" + size) {
            throw Error("PRIVATE_CENTER_ATTEMPT_S3_READ_INVALID");
          }
          const bytes = await readFile(file);
          if (bytes.length !== size) throw Error("PRIVATE_CENTER_ATTEMPT_S3_READ_INVALID");
          return { key, etag: reply.ETag, size, text: () => Promise.resolve(bytes.toString("utf8")) };
        } catch {
          throw Error("PRIVATE_CENTER_ATTEMPT_S3_READ_UNVERIFIED");
        }
      });
    },
  };
}