const BO_HOST = "bo.pinohouse.art";
const LOGIN_PATH = "/api/staff-auth/login";
const CONTEXT_PATH = "/api/bo/context";

export default {
  async fetch(request, env) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/smoke") {
      return Response.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    try {
      const input = await request.json();
      const result = await verifyFounderBoContext(env, input);
      return Response.json({ data: result }, { status: 200, headers: { "cache-control": "no-store" } });
    } catch (cause) {
      console.error("CORE_PRODUCTION_RELEASE_SMOKE_FAIL", cause instanceof Error ? cause.message : "unknown");
      return Response.json({ error: "CORE_PRODUCTION_RELEASE_SMOKE_FAIL" }, { status: 500, headers: { "cache-control": "no-store" } });
    }
  },
};

export async function verifyFounderBoContext(env, input) {
  if (!env?.TEAM || typeof env.TEAM.fetch !== "function") throw new Error("TEAM_SERVICE_BINDING_REQUIRED");
  const founderEmail = required(input?.founderEmail, "founderEmail", 320);
  const founderPassword = required(input?.founderPassword, "founderPassword", 128, false);
  const login = await env.TEAM.fetch(new Request(`https://${BO_HOST}${LOGIN_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: founderEmail, password: founderPassword }),
  }));
  if (login.status !== 200) throw new Error(`FOUNDER_LOGIN_HTTP:${login.status}`);
  const loginBody = await login.json().catch(() => null);
  const founderUserId = loginBody?.data?.userId;
  if (typeof founderUserId !== "string" || founderUserId.length < 1) throw new Error("FOUNDER_LOGIN_IDENTITY_MISSING");
  const setCookie = login.headers.get("set-cookie") ?? "";
  const session = setCookie.split(";")[0]?.trim();
  if (!session?.startsWith("pino_staff_password_session=")) throw new Error("FOUNDER_SESSION_COOKIE_MISSING");

  const context = await env.TEAM.fetch(new Request(`https://${BO_HOST}${CONTEXT_PATH}`, {
    headers: { cookie: session },
  }));
  if (context.status !== 200) throw new Error(`BO_CONTEXT_HTTP:${context.status}`);
  const contextBody = await context.json().catch(() => null);
  if (!(contextBody && typeof contextBody === "object" && contextBody.data && typeof contextBody.data === "object")) {
    throw new Error("BO_CONTEXT_DATA_MISSING");
  }
  return { founderUserId, contextOk: true };
}

function required(value, label, max, trim = true) {
  if (typeof value !== "string") throw new Error(`${label.toUpperCase()}_REQUIRED`);
  const normalized = trim ? value.trim() : value;
  if (!normalized || normalized.length > max) throw new Error(`${label.toUpperCase()}_INVALID`);
  return normalized;
}
