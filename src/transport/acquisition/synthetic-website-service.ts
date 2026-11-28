// PAP-2424 / PLT-LEAD. Private service composition only, not a mounted entrypoint.
import { executeSyntheticWebsiteInterest, type SyntheticWebsiteGrant } from "./synthetic-website-interest";
import type { WebsiteIntakePolicy } from "../../modules/acquisition/domain/website-interest";

interface WebsiteRateBinding { limit(input: { key: string }): Promise<{ success: boolean }> }
export interface SyntheticWebsiteServiceConfig {
  enabled: boolean;
  serviceCapability: string | undefined;
  grant: SyntheticWebsiteGrant | undefined;
  policy: WebsiteIntakePolicy | undefined;
  limiter: WebsiteRateBinding | undefined;
}
const noStore = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
function unavailable(): Response {
  return Response.json({ error: { code: "WEBSITE_INTAKE_REJECTED" } }, { status: 503, headers: noStore });
}
async function matchesCapability(expected: string, supplied: unknown): Promise<boolean> {
  if (expected.length < 32 || expected.length > 256 || typeof supplied !== "string" || supplied.length !== expected.length) return false;
  const enc = new TextEncoder();
  const [a,b] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(expected)),crypto.subtle.digest("SHA-256", enc.encode(supplied))]);
  const left = new Uint8Array(a), right = new Uint8Array(b);
  let diff = 0;
  for (let i=0;i<left.length;i++) diff |= left[i]! ^ right[i]!;
  return diff === 0;
}
/** Only a trusted private RPC may provide the separate capability and server configuration. */
export async function executeSyntheticWebsiteService(
  env: Env, request: Request, capability: unknown, config: SyntheticWebsiteServiceConfig,
): Promise<Response> {
  const { enabled, serviceCapability, grant, policy, limiter } = config;
  if ((env.APP_ENV !== "staging" && env.APP_ENV !== "development") || enabled !== true ||
      !serviceCapability || serviceCapability.length < 32 || serviceCapability.length > 256 ||
      !grant || !policy || !limiter || grant.contacts.size === 0 ||
      !/^[a-z0-9-]{1,80}$/.test(grant.rateKey)) return unavailable();
  return executeSyntheticWebsiteInterest(env, request, {
    authorize: async () => await matchesCapability(serviceCapability, capability) ? grant : null,
    consume: async key => (await limiter.limit({ key: "website-synthetic:" + key })).success === true,
    policy,
  });
}
