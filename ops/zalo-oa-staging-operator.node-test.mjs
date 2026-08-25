import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import {
  OPERATOR_BINDING,
  OPERATOR_CONFIG_PATH,
  STAGING_ENTRYPOINT,
  STAGING_SERVICE,
  executeOperatorRequest,
  parseOperatorInput,
  probeOperatorReachability,
  readOperatorInput,
  runCli,
} from "./zalo-oa-staging-operator.mjs";

const NOW = new Date("2026-08-24T09:00:00.000Z");
const ACCESS = "focused-dummy-access-token";
const REFRESH = "focused-dummy-refresh-token";
const INPUT = {
  operation: "INITIAL_BOOTSTRAP",
  accessToken: ACCESS,
  refreshToken: REFRESH,
  accessExpiresAt: "2026-08-24T10:00:00.000Z",
};
const RESULT = {
  integrationKey: "PINO_PARENT_OTP",
  status: "ACTIVE",
  tokenVersion: 1,
  accessExpiresAt: INPUT.accessExpiresAt,
};

describe("local-only staging OA operator harness", () => {
  it("pins the one remote binding to the staging named entrypoint with no deployable caller", () => {
    const config = JSON.parse(readFileSync(OPERATOR_CONFIG_PATH, "utf8"));
    assert.deepEqual(config.services, [{
      binding: OPERATOR_BINDING,
      service: STAGING_SERVICE,
      entrypoint: STAGING_ENTRYPOINT,
      remote: true,
    }]);
    assert.equal(Object.hasOwn(config, "main"), false);
    assert.equal(JSON.stringify(config).includes("pino-core-prod"), false);
    assert.equal(JSON.stringify(config).includes("production"), false);
  });

  it("delegates exact canonical input and always disposes the non-persistent proxy", async () => {
    const execute = mock.fn(async () => RESULT);
    const dispose = mock.fn(async () => undefined);
    const getPlatformProxy = mock.fn(async () => ({ env: { [OPERATOR_BINDING]: { execute } }, dispose }));
    assert.deepEqual(await executeOperatorRequest(INPUT, { getPlatformProxy, now: () => NOW }), RESULT);
    assert.equal(execute.mock.callCount(), 1);
    assert.deepEqual(execute.mock.calls[0].arguments, [INPUT]);
    assert.deepEqual(getPlatformProxy.mock.calls[0].arguments, [{
      configPath: OPERATOR_CONFIG_PATH,
      remoteBindings: true,
      persist: false,
      envFiles: [],
    }]);
    assert.equal(dispose.mock.callCount(), 1);
  });

  it("accepts only canonical operations and rejects malformed stdin", async () => {
    assert.deepEqual(parseOperatorInput(INPUT, NOW), INPUT);
    assert.equal(parseOperatorInput({ ...INPUT, operation: "REAUTHORIZE" }, NOW).operation, "REAUTHORIZE");
    assert.throws(() => parseOperatorInput({ ...INPUT, operation: "STATUS" }, NOW), /input is invalid/);
    assert.throws(() => parseOperatorInput({ ...INPUT, target: "pino-core-prod" }, NOW), /input is invalid/);
    await assert.rejects(readOperatorInput(chunks("{not-json")), /input is invalid/);
    await assert.rejects(readOperatorInput(chunks("")), /input is invalid/);
  });

  it("emits only canonical metadata and redacts secret-bearing failures", async () => {
    const original = { log: console.log, warn: console.warn, error: console.error };
    let consoleCalls = 0;
    console.log = () => { consoleCalls += 1; };
    console.warn = () => { consoleCalls += 1; };
    console.error = () => { consoleCalls += 1; };
    try {
      const successOutput = sink();
      const successError = sink();
      const successDispose = mock.fn(async () => undefined);
      assert.equal(await runCli(
        { args: [], stdin: chunks(JSON.stringify(INPUT)), stdout: successOutput, stderr: successError },
        {
          now: () => NOW,
          getPlatformProxy: async () => ({
            env: { [OPERATOR_BINDING]: { execute: async () => RESULT } },
            dispose: successDispose,
          }),
        },
      ), 0);
      assert.equal(successOutput.value, `${JSON.stringify(RESULT)}\n`);
      assert.equal(successOutput.value.includes(ACCESS), false);
      assert.equal(successOutput.value.includes(REFRESH), false);
      assert.equal(successError.value, "");
      assert.equal(successDispose.mock.callCount(), 1);

      const failureOutput = sink();
      const failureError = sink();
      const failureDispose = mock.fn(async () => undefined);
      assert.equal(await runCli(
        { args: [], stdin: chunks(JSON.stringify(INPUT)), stdout: failureOutput, stderr: failureError },
        {
          now: () => NOW,
          getPlatformProxy: async () => ({
            env: { [OPERATOR_BINDING]: { execute: async () => { throw new Error(`${ACCESS}:${REFRESH}`); } } },
            dispose: failureDispose,
          }),
        },
      ), 1);
      assert.equal(failureOutput.value, "");
      assert.equal(failureError.value, '{"status":"ERROR","code":"OA_OPERATOR_FAILED"}\n');
      assert.equal(failureError.value.includes(ACCESS), false);
      assert.equal(failureError.value.includes(REFRESH), false);
      assert.equal(failureDispose.mock.callCount(), 1);
      assert.equal(consoleCalls, 0);
    } finally {
      console.log = original.log;
      console.warn = original.warn;
      console.error = original.error;
    }
  });

  it("proves reachability with pre-validation failure and disposes", async () => {
    const execute = mock.fn(async () => { throw Object.assign(new Error("Zalo OA operator request is invalid"), { code: "PLATFORM_INVALID_INPUT" }); });
    const dispose = mock.fn(async () => undefined);
    const result = await probeOperatorReachability({
      getPlatformProxy: async () => ({ env: { [OPERATOR_BINDING]: { execute } }, dispose }),
    });
    assert.deepEqual(result, { status: "REACHABLE", service: STAGING_SERVICE, entrypoint: STAGING_ENTRYPOINT });
    assert.deepEqual(execute.mock.calls[0].arguments, [{}]);
    assert.equal(dispose.mock.callCount(), 1);
  });

  it("accepts Cloudflare's exact wrapped validation error as reachability proof", async () => {
    const execute = mock.fn(async () => { throw new Error("DomainError: Zalo OA operator request is invalid"); });
    const dispose = mock.fn(async () => undefined);
    const result = await probeOperatorReachability({
      getPlatformProxy: async () => ({ env: { [OPERATOR_BINDING]: { execute } }, dispose }),
    });
    assert.deepEqual(result, { status: "REACHABLE", service: STAGING_SERVICE, entrypoint: STAGING_ENTRYPOINT });
    assert.deepEqual(execute.mock.calls[0].arguments, [{}]);
    assert.equal(dispose.mock.callCount(), 1);
  });

  it("keeps credentials in hidden prompts and process stdin without disk serialization", () => {
    const operatorSource = readFileSync(new URL("./zalo-oa-staging-operator.mjs", import.meta.url), "utf8");
    const wrapperSource = readFileSync(new URL("./invoke-zalo-oa-staging.ps1", import.meta.url), "utf8");
    assert.match(operatorSource, /persist: false/);
    assert.match(operatorSource, /envFiles: \[\]/);
    assert.doesNotMatch(operatorSource, /writeFile|appendFile|createWriteStream/);
    assert.match(wrapperSource, /Read-Host 'Enter OA access token' -AsSecureString/);
    assert.match(wrapperSource, /Read-Host 'Enter OA refresh token' -AsSecureString/);
    assert.match(wrapperSource, /\$process\.StandardInput\.Write\(\$requestJson\)/);
    assert.match(wrapperSource, /\$process\.StandardInput\.Close\(\)/);
    assert.match(wrapperSource, /ZeroFreeBSTR/);
    assert.doesNotMatch(wrapperSource, /Set-Content|Out-File|WriteAllText/);
  });
});

async function* chunks(value) {
  if (value.length > 0) yield value;
}

function sink() {
  return {
    value: "",
    write(value) { this.value += value; },
  };
}
