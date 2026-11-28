// PAP-2424 / PLT-LEAD. Unmounted synthetic-only website intake composition.
// Trusted server wiring must independently supply admission, rate enforcement and policy.
import { createRequestContext } from "../../app/request-context";
import { AcquisitionLeadService } from "../../modules/acquisition/application/acquisition-lead-service";
import { canonicalizeWebsiteInterest, type WebsiteIntakePolicy } from "../../modules/acquisition/domain/website-interest";
import { DomainError } from "../../platform/errors/domain-error";
import { boundedObjectBody } from "../http/bounded-json-body";

export interface SyntheticWebsiteGrant {
  readonly rateKey: string;
  readonly contacts: ReadonlyMap<string, ReadonlySet<string>>;
}
export interface SyntheticWebsiteAdmission {
  authorize(request: Request): Promise<SyntheticWebsiteGrant | null>;
  consume(rateKey: string): Promise<boolean>;
  policy: WebsiteIntakePolicy;
}
const headers = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
function rejected(status: number): Response {
  return Response.json({ error: { code: "WEBSITE_INTAKE_REJECTED" } }, { status, headers });
}
export async function executeSyntheticWebsiteInterest(
  env: Env, request: Request, admission: SyntheticWebsiteAdmission,
  clock: () => Date = () => new Date(),
): Promise<Response> {
  if (env.APP_ENV !== "staging" && env.APP_ENV !== "development") return rejected(404);
  const url = new URL(request.url);
  if (url.pathname !== "/private/website/registration-interest" || url.search) return rejected(404);
  if (request.method !== "POST") return rejected(405);
  try {
    const grant = await admission.authorize(request);
    if (!grant || typeof grant.rateKey !== "string" || !grant.rateKey || grant.rateKey.length > 160) return rejected(401);
    if (await admission.consume(grant.rateKey) !== true) return rejected(429);
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "")) return rejected(415);
    const key = request.headers.get("idempotency-key");
    if (!key || !key.trim() || key.length > 200) return rejected(400);
    const body = await boundedObjectBody(request, 8192);
    const now = clock();
    const input = canonicalizeWebsiteInterest(body, now);
    if (!grant.contacts.get(input.phone)?.has(input.contactName)) return rejected(403);
    const receipt = await new AcquisitionLeadService(env.DB, () => now).submitWebsiteInterest(
      createRequestContext(env.APP_ENV), body, admission.policy, key,
    );
    return Response.json({ data: { status: receipt.status, nextStep: receipt.nextStep } }, { status: 201, headers });
  } catch (error) {
    return rejected(error instanceof DomainError && [400, 409].includes(error.httpStatus) ? error.httpStatus : 503);
  }
}
