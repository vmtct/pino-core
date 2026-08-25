import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { getPlatformProxy } from "wrangler";

export const OPERATOR_BINDING = "ZALO_OA_OPERATIONS";
export const STAGING_SERVICE = "pino-core-staging";
export const STAGING_ENTRYPOINT = "ZaloOaOperationsControlPlane";
export const OPERATOR_CONFIG_PATH = fileURLToPath(new URL("./wrangler.zalo-oa-staging.jsonc", import.meta.url));

const ALLOWED_OPERATIONS = new Set(["INITIAL_BOOTSTRAP", "REAUTHORIZE"]);
const INPUT_KEYS = ["accessExpiresAt", "accessToken", "operation", "refreshToken"];
const RESULT_KEYS = ["accessExpiresAt", "integrationKey", "status", "tokenVersion"];
const MAX_STDIN_BYTES = 64 * 1024;

export class OperatorInputError extends Error {
  constructor() {
    super("OA operator input is invalid");
    this.name = "OperatorInputError";
    this.code = "OA_OPERATOR_INPUT_INVALID";
  }
}

export class OperatorTransportError extends Error {
  constructor(code = "OA_OPERATOR_FAILED") {
    super("OA operator request failed");
    this.name = "OperatorTransportError";
    this.code = code;
  }
}

export function parseOperatorInput(value, now = new Date()) {
  if (!isRecord(value)) invalidInput();
  const keys = Object.keys(value).sort();
  if (keys.length !== INPUT_KEYS.length || keys.some((key, index) => key !== INPUT_KEYS[index])) invalidInput();
  if (!ALLOWED_OPERATIONS.has(value.operation)) invalidInput();
  if (!nonEmpty(value.accessToken) || !nonEmpty(value.refreshToken) || !canonicalFutureInstant(value.accessExpiresAt, now)) invalidInput();
  return {
    operation: value.operation,
    accessToken: value.accessToken,
    refreshToken: value.refreshToken,
    accessExpiresAt: value.accessExpiresAt,
  };
}

export async function readOperatorInput(stream, maxBytes = MAX_STDIN_BYTES) {
  let body = "";
  let bytes = 0;
  for await (const chunk of stream) {
    const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
    bytes += Buffer.byteLength(text);
    if (bytes > maxBytes) invalidInput();
    body += text;
  }
  if (body.trim().length === 0) invalidInput();
  try {
    return parseOperatorInput(JSON.parse(body));
  } catch (error) {
    if (error instanceof OperatorInputError) throw error;
    invalidInput();
  }
}

export async function executeOperatorRequest(request, dependencies = {}) {
  const input = parseOperatorInput(request, dependencies.now?.() ?? new Date());
  return withRemoteService(async (service) => sanitizeResult(await service.execute(input)), dependencies);
}

export async function probeOperatorReachability(dependencies = {}) {
  return withRemoteService(async (service) => {
    try {
      await service.execute({});
    } catch (error) {
      if (!isRemoteValidationError(error)) throw new OperatorTransportError("OA_OPERATOR_PROBE_FAILED");
      return { status: "REACHABLE", service: STAGING_SERVICE, entrypoint: STAGING_ENTRYPOINT };
    }
    throw new OperatorTransportError("OA_OPERATOR_PROBE_UNEXPECTED_SUCCESS");
  }, dependencies);
}

export async function runCli({ args, stdin, stdout, stderr }, dependencies = {}) {
  try {
    const result = args.length === 1 && args[0] === "--probe"
      ? await probeOperatorReachability(dependencies)
      : args.length === 0
        ? await executeOperatorRequest(await readOperatorInput(stdin), dependencies)
        : invalidInput();
    stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  } catch (error) {
    const code = error instanceof OperatorInputError || error instanceof OperatorTransportError
      ? error.code
      : "OA_OPERATOR_FAILED";
    stderr.write(`${JSON.stringify({ status: "ERROR", code })}\n`);
    return 1;
  }
}

async function withRemoteService(action, dependencies) {
  const createPlatformProxy = dependencies.getPlatformProxy ?? getPlatformProxy;
  const platform = await createPlatformProxy({
    configPath: OPERATOR_CONFIG_PATH,
    remoteBindings: true,
    persist: false,
    envFiles: [],
  });
  try {
    const service = platform.env?.[OPERATOR_BINDING];
    if (!service || typeof service.execute !== "function") throw new OperatorTransportError("OA_OPERATOR_BINDING_UNAVAILABLE");
    return await action(service);
  } finally {
    await platform.dispose();
  }
}

function sanitizeResult(value) {
  if (!isRecord(value)) throw new OperatorTransportError();
  const keys = Object.keys(value).sort();
  if (keys.length !== RESULT_KEYS.length || keys.some((key, index) => key !== RESULT_KEYS[index])) throw new OperatorTransportError();
  if (!nonEmpty(value.integrationKey) || value.status !== "ACTIVE" || !Number.isInteger(value.tokenVersion) || value.tokenVersion < 1) {
    throw new OperatorTransportError();
  }
  if (typeof value.accessExpiresAt !== "string" || Number.isNaN(Date.parse(value.accessExpiresAt))) throw new OperatorTransportError();
  return {
    integrationKey: value.integrationKey,
    status: value.status,
    tokenVersion: value.tokenVersion,
    accessExpiresAt: value.accessExpiresAt,
  };
}

function isRemoteValidationError(error) {
  if (!isRecord(error)) return false;
  if (error.code === "PLATFORM_INVALID_INPUT") return true;
  return typeof error.message === "string" && [
    "Zalo OA operator request is invalid",
    "DomainError: Zalo OA operator request is invalid",
  ].includes(error.message);
}

function canonicalFutureInstant(value, now) {
  if (typeof value !== "string") return false;
  const milliseconds = Date.parse(value);
  return !Number.isNaN(milliseconds) && new Date(milliseconds).toISOString() === value && milliseconds > now.getTime();
}

function nonEmpty(value) {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidInput() {
  throw new OperatorInputError();
}

function isDirectExecution() {
  const script = process.argv[1];
  return typeof script === "string" && pathToFileURL(resolve(script)).href === import.meta.url;
}

if (isDirectExecution()) {
  process.exitCode = await runCli({
    args: process.argv.slice(2),
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
  });
}
