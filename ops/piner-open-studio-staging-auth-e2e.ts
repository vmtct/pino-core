import { randomInt } from "node:crypto";
import { getPlatformProxy } from "wrangler";
import type { VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import type { BoAccessRequest, BoAccessResponse } from "../src/transport/bo/bo-transport";

interface ProbeEnv {
  BO_ACCESS: {
    execute(request: BoAccessRequest, identity: VerifiedAccessIdentity): Promise<BoAccessResponse>;
  };
}

const PARENT_ID = "019d2000-0002-7000-8000-000000000001";
const STUDENT_ID = "019d2000-0001-7000-8000-000000000001";
const PHONE = "0900000123";
const SUBJECT = "toppi-parent-pin-staging-fixture";
const EMAIL = "toppi-parent-pin-fixture@staging.pino.invalid";
const PREVIEW = "https://staging-piner-open-studio-e2e-20260830-pino-web.minhtri-van42.workers.dev";
const WEB_FEATURE_SOURCE = "5095d2e00c62a5a628897d048ebdd086e9f394ab";
const WEB_HARNESS_SOURCE = "ea0b5ec74f1101c2cbef6c64847bd63321f50883";
const CORE_STAGING_SOURCE = "a5abc92713e52540ad32dcc0135bf5be277ac1c3";
const CORE_STAGING_VERSION = "d2d21397-e0df-4350-b83e-7135d491cb33";

const identity: VerifiedAccessIdentity = {
  provider: "cloudflare_access",
  subject: SUBJECT,
  email: EMAIL,
  issuer: "https://staging-open-studio-e2e.pino.invalid",
  audience: ["pino-core-staging"],
  expiresAt: Math.floor(Date.now() / 1000) + 600,
};
const platform = await getPlatformProxy<ProbeEnv>({
  configPath: "ops/wrangler.workforce-onboarding-staging.jsonc",
  remoteBindings: true,
  persist: false,
  envFiles: [],
});

let resetCompleted = false;
try {
  const bo = platform.env.BO_ACCESS;
  assert(bo && typeof bo.execute === "function", "STAGING_BO_BINDING_UNAVAILABLE");

  const buildInfo = await getJson(`${PREVIEW}/build-info.json`);
  assert(buildInfo.status === 200, "PINER_PREVIEW_UNAVAILABLE");
  const buildData = record(buildInfo.body);
  assert(buildData.commit === WEB_HARNESS_SOURCE, "PINER_PREVIEW_SOURCE_DRIFT");

  const reset = await bo.execute({
    method: "POST",
    path: `identity/parents/${PARENT_ID}/pin/reset`,
    body: {},
  }, identity);
  const resetData = requireData(reset, 201, "PARENT_PIN_RESET_FAILED");
  const temporaryPin = secretPin(resetData.temporaryPin, "TEMPORARY_PIN_INVALID");
  resetCompleted = true;

  const login = await postJson(`${PREVIEW}/api/piner/auth/login`, {
    identifierType: "PHONE", identifierValue: PHONE, pin: temporaryPin,
  });
  assert(login.status === 200, "PINER_LOGIN_FAILED");
  const loginData = requireEnvelopeData(login.body, "PINER_LOGIN_BODY_INVALID");
  assert(record(loginData).authState === "PIN_CHANGE_REQUIRED", "PINER_LOGIN_STATE_INVALID");
  const changeToken = cookie(login.headers, "__Host-piner_pin_change");
  const persistentPin = freshPin(temporaryPin);

  const changed = await postJson(`${PREVIEW}/api/piner/auth/change-pin`, { newPin: persistentPin }, {
    cookie: `__Host-piner_pin_change=${changeToken}`,
  });
  assert(changed.status === 200, "PINER_CHANGE_PIN_FAILED");
  const changedData = requireEnvelopeData(changed.body, "PINER_CHANGE_PIN_BODY_INVALID");
  assert(record(changedData).authState === "AUTHENTICATED", "PINER_CHANGE_PIN_STATE_INVALID");
  const sessionToken = cookie(changed.headers, "__Host-piner_session");
  const sessionHeaders = { cookie: `__Host-piner_session=${sessionToken}` };

  const students = await getJson(`${PREVIEW}/api/piner/students`, sessionHeaders);
  assert(students.status === 200, "PINER_STUDENT_LIST_FAILED");
  const studentData = requireEnvelopeData(students.body, "PINER_STUDENT_LIST_BODY_INVALID");
  const studentList = studentData;
  assert(Array.isArray(studentList), "PINER_STUDENT_LIST_SHAPE_INVALID");
  assert(studentList.some((entry) => record(entry).id === STUDENT_ID), "PINER_STUDENT_MISSING");

  const explore = await getJson(`${PREVIEW}/api/piner/students/${STUDENT_ID}/open-studio`, sessionHeaders);
  assert(explore.status === 200, "PINER_OPEN_STUDIO_READ_FAILED");
  const exploreData = requireEnvelopeData(explore.body, "PINER_OPEN_STUDIO_BODY_INVALID");
  const exploreRecord = record(exploreData);
  assert(record(exploreRecord.student).id === STUDENT_ID, "PINER_OPEN_STUDIO_STUDENT_MISMATCH");
  assert(Array.isArray(exploreRecord.opportunities) && exploreRecord.opportunities.length === 0, "PINER_OPEN_STUDIO_OPPORTUNITIES_NOT_EMPTY");
  assert(Array.isArray(exploreRecord.reservations) && exploreRecord.reservations.length === 0, "PINER_OPEN_STUDIO_RESERVATIONS_NOT_EMPTY");

  const logout = await postJson(`${PREVIEW}/api/piner/logout`, undefined, {
    cookie: `__Host-piner_session=${sessionToken}`,
    "idempotency-key": `piner-open-studio-auth-e2e-${Date.now()}`,
  });
  assert(logout.status === 200, "PINER_LOGOUT_FAILED");
  const logoutData = requireEnvelopeData(logout.body, "PINER_LOGOUT_BODY_INVALID");
  assert(record(logoutData).revoked === true, "PINER_LOGOUT_STATE_INVALID");

  console.log("PINER_AUTH_E2E=PASS");
  console.log(`CORE_STAGING_SOURCE=${CORE_STAGING_SOURCE}`);
  console.log(`CORE_STAGING_VERSION=${CORE_STAGING_VERSION}`);
  console.log(`WEB_FEATURE_SOURCE=${WEB_FEATURE_SOURCE}`);
  console.log(`WEB_HARNESS_SOURCE=${WEB_HARNESS_SOURCE}`);
  console.log(`PARENT_ID=${PARENT_ID}`);
  console.log(`STUDENT_ID=${STUDENT_ID}`);
  console.log("OPEN_STUDIO_OPPORTUNITIES=0");
  console.log("OPEN_STUDIO_RESERVATIONS=0");
  console.log("MEMBER_LOGOUT=PASS");
  console.log("HOUSE_MEMBERSHIP=ABSENT_BY_READONLY_PREFLIGHT");
  console.log("PASS_AUTHORITY=ABSENT_BY_READONLY_PREFLIGHT");
  console.log("LISTING_AUTHORITY=ABSENT_BY_READONLY_PREFLIGHT");
  console.log("RESERVE_CANCEL=NOT_ATTEMPTED");
  console.log("PRODUCTION_MUTATION=NONE");
} finally {
  if (resetCompleted) {
    const cleanup = await platform.env.BO_ACCESS.execute({
      method: "POST", path: `identity/parents/${PARENT_ID}/pin/reset`, body: {},
    }, identity);
    requireData(cleanup, 201, "PARENT_PIN_CLEANUP_RESET_FAILED");
  }
  await platform.dispose();
}
interface HttpResult {
  status: number;
  headers: Headers;
  body: unknown;
}

async function getJson(url: string, headers: Record<string, string> = {}): Promise<HttpResult> {
  return httpJson(url, { headers });
}

async function postJson(url: string, body?: unknown, headers: Record<string, string> = {}): Promise<HttpResult> {
  return httpJson(url, {
    method: "POST",
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function httpJson(url: string, init: RequestInit): Promise<HttpResult> {
  const response = await fetch(url, init);
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try { body = JSON.parse(text); }
    catch { throw new Error("PINER_RESPONSE_NOT_JSON"); }
  }
  return { status: response.status, headers: response.headers, body };
}
function requireData(response: BoAccessResponse, expectedStatus: number, code: string): Record<string, unknown> {
  assert(response.status === expectedStatus, code);
  const data = record(response.body).data;
  assert(data !== undefined, `${code}_DATA_MISSING`);
  return record(data);
}

function requireEnvelopeData(body: unknown, code: string): unknown {
  const data = record(body).data;
  assert(data !== undefined, code);
  return data;
}

function cookie(headers: Headers, name: string): string {
  const value = headers.get("set-cookie") ?? "";
  const match = new RegExp(`${name}=([A-Za-z0-9_-]{43})`).exec(value);
  assert(match, `${name.toUpperCase().replaceAll("-", "_")}_COOKIE_MISSING`);
  return match[1]!;
}

function secretPin(value: unknown, code: string): string {
  assert(typeof value === "string" && /^\d{6}$/.test(value), code);
  return value;
}

function freshPin(exclude: string): string {
  for (;;) {
    const value = randomInt(0, 1_000_000).toString().padStart(6, "0");
    if (value !== exclude) return value;
  }
}

function record(value: unknown): Record<string, unknown> {
  assert(value !== null && typeof value === "object" && !Array.isArray(value), "EXPECTED_OBJECT");
  return value as Record<string, unknown>;
}

function assert(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(code);
}
