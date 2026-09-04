import { asPublicAnonymousRequestContext, type RequestContext } from "../../../app/request-context";
import { AcquisitionLeadService } from "../../../modules/acquisition/application/acquisition-lead-service";
import { childAge, intentKind, provenance, publicSourcePair, sourceBrand, sourceSurface } from "../../../modules/acquisition/domain/acquisition";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { commandReplayEvidence } from "../../command-replay-evidence";
import { boundedObjectBody, exactKeys } from "../bounded-json-body";

const PATH = "/v1/acquisition/intents";
const MAX_REQUEST_BYTES = 8_192;

export async function publicAcquisitionIntents(request: Request, env: Env, context: RequestContext): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== PATH) return null;
  if (request.method !== "POST") methodNotAllowed();
  const body = await boundedObjectBody(request, MAX_REQUEST_BYTES);
  exactKeys(body, ["phone", "sourceBrand", "sourceSurface", "intentKind", "childAge", "campaignCode", "activityRef", "sessionRef", "landingVariant"], "Public acquisition intent contains unsupported fields");
  const brand = sourceBrand(body.sourceBrand);
  const surface = sourceSurface(body.sourceSurface);
  publicSourcePair(brand, surface);
  const replay = await commandReplayEvidence({ method: request.method, path: url.pathname, idempotencyKey: request.headers.get("Idempotency-Key"), body });
  const result = await new AcquisitionLeadService(env.DB).submit(asPublicAnonymousRequestContext(context), {
    ...replay,
    phone: requiredString(body.phone),
    sourceBrand: brand,
    sourceSurface: surface,
    intentKind: intentKind(body.intentKind),
    childAge: childAge(body.childAge),
    provenance: provenance({
      ...(body.campaignCode === undefined ? {} : { campaignCode: requiredString(body.campaignCode) }),
      ...(body.activityRef === undefined ? {} : { activityRef: requiredString(body.activityRef) }),
      ...(body.sessionRef === undefined ? {} : { sessionRef: requiredString(body.sessionRef) }),
      ...(body.landingVariant === undefined ? {} : { landingVariant: requiredString(body.landingVariant) }),
    }),
  });
  return Response.json({ data: result }, { status: 201, headers: { "cache-control": "no-store" } });
}

function requiredString(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) invalid("Required acquisition field is missing");
  return value.trim();
}

function methodNotAllowed(): never {
  throw new DomainError({ code: ErrorCode.MethodNotAllowed, message: "Method is not allowed for public acquisition intents", category: "validation", httpStatus: 405 });
}

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.AcquisitionInvalidInput, message, category: "validation", httpStatus: 400 });
}