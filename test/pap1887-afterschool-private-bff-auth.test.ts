// PAP-1887 — Afterschool Secure PIN Session (Epic PAP-1832 PNR-IDENTITY).
// Workerd/D1 local QA fixtures only; Core HTTP route must stay unavailable.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ParentPinService } from "../src/modules/identity/application/parent-pin-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { route } from "../src/transport/http/router";
import { executeAfterschoolPrivateAuthRequest } from "../src/transport/member/afterschool-private-auth-transport";

const PEPPER = "pap1887-s2-test-only-pin-pepper-material-32bytes";
const KEY = "pap1887-s2-local-only-private-service-binding-secret";
const AT = "2026-08-25T00:00:00.000Z";
const db = env.DB;
let nextPhone = 60000000;

function authorizedEnv() {
  return {
    ...env, APP_ENV: "development" as const, PARENT_PIN_PEPPER: PEPPER,
    AFTERSCHOOL_PIN_BFF_ENABLED: "true" as const,
    AFTERSCHOOL_PIN_BFF_SERVICE_KEY: KEY,
  };
}
function request(path: string, method: string, body?: unknown, bearer?: string) {
  return new Request("https://core.test" + path, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(bearer ? { authorization: "Bearer " + bearer } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
function staffContext() {
  return {
    ...createRequestContext("development"),
    actor: {
      actorType: "user" as const,
      actorId: createCanonicalId<"access_user">(),
      subject: "pap1887-private-qa",
      email: "pap1887-private-qa@pino.invalid",
    },
  };
}
async function fixture() {
  let now = AT;
  const clock = () => new Date(now);
  const phone = "+849" + String(nextPhone++).padStart(8, "0");
  const record = await new ParentUserService(db, clock).create(createRequestContext("development"), {
    displayName: "PAP1887 S2 QA", contacts: [{ identifierType: "PHONE", value: phone, isPrimary: true }],
  });
  const legacy = new ParentPinService(db, PEPPER, clock);
  const issued = await legacy.issueInitialParentPin(staffContext(), record.id, AT);
  return { phone, record, issued, legacy, clock, setNow(value: string) { now = value; } };
}
async function call(
  f: { clock: () => Date },
  r: Request,
  key = KEY,
  envOverride = authorizedEnv(),
) {
  return executeAfterschoolPrivateAuthRequest(envOverride, r, key, f.clock);
}
async function data<T>(response: Response): Promise<T> {
  expect(response.status).toBe(200);
  return (await response.json<{ data: T }>()).data;
}

describe("PAP-1887 S2 private Worker BFF PIN ingress", () => {
  it("fails closed when feature disabled, absent capability, wrong capability or production", async () => {
    const f = { clock: () => new Date(AT) };
    const r = () => request("/private/afterschool/pin/login", "POST", {
      identifierType: "PHONE", identifierValue: "+84912345678", pin: "123456",
    });
    expect((await executeAfterschoolPrivateAuthRequest({ ...env, APP_ENV: "staging" }, r(), KEY, f.clock)).status).toBe(503);
    expect((await call(f, r(), "incorrect-key-of-same-length-00000000000000")).status).toBe(401);
    expect((await call(f, r(), "")).status).toBe(401);
    expect((await executeAfterschoolPrivateAuthRequest({
      ...authorizedEnv(), APP_ENV: "production",
    }, r(), KEY, f.clock)).status).toBe(503);
  });

  it("rejects all child reads, private path variations, wrong methods and query strings", async () => {
    const f = { clock: () => new Date(AT) };
    for (const [path, method] of [
      ["/private/afterschool/students", "GET"],
      ["/private/afterschool/pin/login", "GET"],
      ["/private/afterschool/session?includeStudents=true", "GET"],
      ["/private/afterschool/session/logout", "GET"],
      ["/v1/member/students", "GET"],
    ] as const) expect((await call(f, request(path, method))).status).toBe(404);
  });

  it("first PIN login requires change, then persists 30d and expires bearer exactly on deadline", async () => {
    const f = await fixture();
    const temporary = await data<{ authState: string; token: string; expiresAt: string }>(
      await call(f, request("/private/afterschool/pin/login", "POST", {
        identifierType: "PHONE", identifierValue: f.phone, pin: f.issued.temporaryPin,
      })),
    );
    expect(temporary).toMatchObject({ authState: "PIN_CHANGE_REQUIRED", expiresAt: "2026-08-25T00:15:00.000Z" });
    expect((await call(f, request("/private/afterschool/session", "GET", undefined, temporary.token))).status).toBe(401);
    const changed = await data<{ authState: string; token: string; expiresAt: string }>(
      await call(f, request("/private/afterschool/pin/change", "POST", { newPin: "486293" }, temporary.token)),
    );
    expect(changed).toMatchObject({ authState: "AUTHENTICATED", expiresAt: "2026-09-24T00:00:00.000Z" });
    const persisted = await db.prepare("SELECT expires_at FROM parent_auth_sessions WHERE parent_user_id=? ORDER BY issued_at DESC LIMIT 1")
      .bind(f.record.id).first<{ expires_at: string }>();
    expect(persisted?.expires_at).toBe(changed.expiresAt);
    const session = await data<{ parent: { id: string }; session: { expiresAt: string } }>(
      await call(f, request("/private/afterschool/session", "GET", undefined, changed.token)),
    );
    expect(session.parent.id).toBe(f.record.id);
    expect(session.session.expiresAt).toBe(changed.expiresAt);
    f.setNow("2026-09-23T23:59:59.999Z");
    expect((await call(f, request("/private/afterschool/session", "GET", undefined, changed.token))).status).toBe(200);
    f.setNow("2026-09-24T00:00:00.000Z");
    expect((await call(f, request("/private/afterschool/session", "GET", undefined, changed.token))).status).toBe(401);
  });

  it("rejects legacy 90d bearer from the private session boundary", async () => {
    const f = await fixture();
    const temp = await f.legacy.login(staffContext(), {
      identifierType: "PHONE", identifierValue: f.phone, pin: f.issued.temporaryPin, effectiveAt: AT,
    });
    expect(temp.authState).toBe("PIN_CHANGE_REQUIRED");
    if (temp.authState !== "PIN_CHANGE_REQUIRED") throw new Error("Required restricted PIN");
    const legacy = await f.legacy.changePin(staffContext(), temp.token, "957318", AT);
    expect(legacy.expiresAt).toBe("2026-11-23T00:00:00.000Z");
    expect((await call(f, request("/private/afterschool/session", "GET", undefined, legacy.token))).status).toBe(401);
  });

  it("default Core public fetch never routes to this private BFF entrypoint", async () => {
    await expect(route(
      request("/private/afterschool/pin/login", "POST", {
        identifierType: "PHONE", identifierValue: "+84912345678", pin: "123456",
      }), authorizedEnv(), createRequestContext("development"),
    )).rejects.toMatchObject({ httpStatus: 404 });
  });
});
