import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { CompanionV2Care } from "../../modules/pinoria/application/companion-v2-care";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import type { TosLearningRequest } from "./tos-transport";

const PREFIX = "pinoria/companions/v2/";
const WRITES = new Set(["feed", "bond", "evolve", "display", "nickname", "assign", "release"]);

export async function dispatchTosCompanionV2Care(
  db: D1Database,
  context: RequestContext,
  access: AccessService,
  principal: AccessPrincipal,
  request: TosLearningRequest,
  support: boolean,
) {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  if (!path.startsWith(PREFIX)) return null;
  const op = path.slice(PREFIX.length);
  const method = request.method.toUpperCase();
  const body = (request.body && typeof request.body === "object" && !Array.isArray(request.body) ? request.body : {}) as Record<string, unknown>;

  if (op === "state" && method === "GET") {
    const centerId = parseCanonicalId<"center">(typeof body.centerId === "string" ? body.centerId : "");
    const studentProfileId = parseCanonicalId<"student_profile">(typeof body.studentProfileId === "string" ? body.studentProfileId : "");
    await access.authorize(principal, "pinoria.activity.view", { centerId });
    const data = await new CompanionV2Care(db, context).state(studentProfileId, centerId);
    return { status: 200, body: { data }, requestId: context.requestId };
  }

  if (method !== "POST" || !WRITES.has(op)) return null;
  if (support) {
    throw new DomainError({
      code: ErrorCode.AccessSupportSessionActionNotAllowed,
      category: "forbidden",
      httpStatus: 403,
      message: "Support sessions cannot modify companions",
    });
  }
  const centerId = parseCanonicalId<"center">(typeof body.centerId === "string" ? body.centerId : "");
  await access.authorize(principal, "pinoria.companion.feed", { centerId });
  const key = request.idempotencyKey ?? "";
  const service = new CompanionV2Care(db, context);
  let data: Record<string, unknown>;
  switch (op) {
    case "feed": data = await service.feed(body, key); break;
    case "bond": data = await service.bond(body, key); break;
    case "evolve": data = await service.evolve(body, key); break;
    case "display": data = await service.display(body, key); break;
    case "nickname": data = await service.nickname(body, key); break;
    case "assign": data = await service.assign(body, key); break;
    case "release": data = await service.release(body, key); break;
    default: return null;
  }
  return { status: 200, body: { data }, requestId: context.requestId };
}
