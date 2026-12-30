import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";
import {
  addBriefingResponse,
  BoNewsError,
  getBriefing,
  listBriefings,
  upsertBriefing,
  type NewsBlock,
  type NewsCategory,
  type NewsDecision,
  type NewsPriority,
} from "../../domains/bo-news/service";

const VALID_PRIORITIES = new Set<string>(["P0", "P1", "P2", "P3"]);
const BRIEFING_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isValidBriefingId = (value: string): boolean => isCanonicalId(value) || BRIEFING_UUID_RE.test(value);

function mapNewsError(err: unknown): never {
  if (err instanceof BoNewsError) {
    const code =
      err.status === 403
        ? ErrorCode.AccessPermissionDenied
        : err.status === 404
        ? ErrorCode.NotFound
        : ErrorCode.InvalidInput;
    const category =
      err.status === 403 ? "forbidden" : err.status === 404 ? "not_found" : "validation";
    throw new DomainError({ code, message: err.message, category, httpStatus: err.status });
  }
  throw err;
}

function bad(message = "Invalid BO news request"): never {
  throw new DomainError({
    code: ErrorCode.InvalidInput,
    message,
    category: "validation",
    httpStatus: 400,
  });
}

function deny(message = "BO news access denied"): never {
  throw new DomainError({
    code: ErrorCode.AccessPermissionDenied,
    message,
    category: "forbidden",
    httpStatus: 403,
  });
}

function ok(data: unknown, status = 200) {
  return { status, body: { data } };
}

/**
 * PAP-3165: Lean BO 'Bản tin' (News) <-> Pi3 POM transport.
 * Routes:
 *   GET  /news                                     (BO / Pi3 POM read)
 *   GET  /news/:id                                 (BO / Pi3 POM detail)
 *   POST /news/:id/blocks/:blockId/responses       (Manager / Founder append-only response)
 *   PUT  /news                                     (Founder-only idempotent upsert from Gemini .md)
 */
export async function dispatchBoNews(
  env: Env,
  access: AccessService,
  principal: AccessPrincipal,
  req: BoAccessRequest
): Promise<{ status: number; body: unknown } | null> {
  const url = new URL(req.path.replace(/^\/+/, ""), "https://internal.invalid/");
  const parts = url.pathname.replace(/^\/+|\/+$/g, "").split("/");
  if (parts[0] !== "news") return null;

  const method = req.method.toUpperCase();
  const current = await access.validatePrincipal(principal);

  const listActiveCenters = async (): Promise<string[]> => {
    const res = await env.DB.prepare("SELECT id FROM centers WHERE status = 'active'")
      .all<{ id: string }>();
    const allowed: string[] = [];
    for (const row of res.results ?? []) {
      const centerId = parseCanonicalId<"center">(row.id);
      try {
        await access.authorizeSurface(current, "BO", { centerId });
        allowed.push(centerId);
      } catch (e) {
        if (!(e instanceof DomainError && e.httpStatus === 403)) throw e;
      }
    }
    return allowed;
  };

  try {
    // PUT /news — Founder-only idempotent upsert from Gemini .md / Pi3
    if (parts.length === 1 && method === "PUT") {
      if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) bad();
      const body = req.body as Record<string, unknown>;
      if (typeof body.centerId !== "string" || !isCanonicalId(body.centerId)) bad("centerId invalid");
      const centerId = parseCanonicalId<"center">(body.centerId);
      await access.authorizeSurface(current, "BO", { centerId });
      if (!(await access.hasFounderCenterAuthority(current, centerId))) {
        deny("Chỉ Founder mới được đẩy/cập nhật Bản tin gốc");
      }
      if (typeof body.reportDate !== "string" || typeof body.code !== "string" || !Array.isArray(body.blocks)) {
        bad("Thiếu reportDate, code hoặc blocks");
      }
      const saved = await upsertBriefing(env.DB, {
        id: createCanonicalId(),
        centerId,
        reportDate: body.reportDate,
        code: body.code,
        sourceRef: typeof body.sourceRef === "string" ? body.sourceRef : "",
        status: body.status === "CLOSED" ? "CLOSED" : "OPEN",
        templateVersion: typeof body.templateVersion === "string" ? body.templateVersion : "news-md-v1",
        blocks: body.blocks as NewsBlock[],
        actorUserId: current.userId,
        nowIso: new Date().toISOString(),
      });
      return ok(saved, saved.created ? 201 : 200);
    }

    // GET /news — list scoped by authorized BO Centers
    if (parts.length === 1 && method === "GET") {
      const requestedCenter = req.resource?.centerId ?? url.searchParams.get("centerId") ?? undefined;
      if (requestedCenter && !isCanonicalId(requestedCenter)) bad("centerId invalid");
      const allowedCenterIds = requestedCenter
        ? (() => {
            return [parseCanonicalId<"center">(requestedCenter)];
          })()
        : await listActiveCenters();
      if (requestedCenter) {
        await access.authorizeSurface(current, "BO", { centerId: allowedCenterIds[0] as never });
      }
      const priorityRaw = url.searchParams.get("priority") ?? undefined;
      if (priorityRaw && !VALID_PRIORITIES.has(priorityRaw)) bad("priority invalid");
      const limitRaw = url.searchParams.get("limit");
      const limit = limitRaw ? Number(limitRaw) : undefined;
      if (limitRaw && (!Number.isInteger(limit) || (limit as number) < 1)) bad("limit invalid");
      const items = await listBriefings(env.DB, {
        allowedCenterIds,
        centerId: requestedCenter,
        from: url.searchParams.get("from") ?? undefined,
        to: url.searchParams.get("to") ?? undefined,
        priority: priorityRaw as NewsPriority | undefined,
        limit,
      });
      return ok(items);
    }

    // GET /news/:id — full detail + responses grouped by block_id
    if (parts.length === 2 && method === "GET") {
      const briefingId = parts[1];
      if (!briefingId || !isValidBriefingId(briefingId)) bad("briefing id invalid");
      const allowedCenterIds = await listActiveCenters();
      const detail = await getBriefing(env.DB, { id: briefingId, allowedCenterIds });
      return ok(detail);
    }

    // POST /news/:id/blocks/:blockId/responses — append-only response (immediate POM visibility)
    if (parts.length === 5 && parts[2] === "blocks" && parts[4] === "responses" && method === "POST") {
      const briefingId = parts[1];
      const rawBlockId = parts[3];
      if (!briefingId || !isValidBriefingId(briefingId) || !rawBlockId) bad("briefing id invalid");
      if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) bad();
      const body = req.body as Record<string, unknown>;
      if (typeof body.body !== "string") bad("Thiếu nội dung giải trình");
      const allowedCenterIds = await listActiveCenters();
      const detail = await getBriefing(env.DB, { id: briefingId, allowedCenterIds });
      const isFounder = await access.hasFounderCenterAuthority(
        current,
        parseCanonicalId<"center">(detail.centerId)
      );
      const saved = await addBriefingResponse(env.DB, {
        responseId: createCanonicalId(),
        briefingId,
        blockId: decodeURIComponent(rawBlockId),
        allowedCenterIds,
        authorUserId: current.userId,
        authorRole: isFounder ? "FOUNDER" : "MANAGER",
        category: typeof body.category === "string" ? (body.category as NewsCategory) : null,
        decision: typeof body.decision === "string" ? (body.decision as NewsDecision) : null,
        body: body.body,
        evidenceUrl: typeof body.evidenceUrl === "string" ? body.evidenceUrl : null,
        nowIso: new Date().toISOString(),
      });
      return ok(saved, 201);
    }

    throw new DomainError({
      code: ErrorCode.NotFound,
      message: "BO news route not found",
      category: "not_found",
      httpStatus: 404,
    });
  } catch (err) {
    mapNewsError(err);
  }
}
