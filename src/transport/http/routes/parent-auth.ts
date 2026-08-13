import type { RequestContext } from "../../../app/request-context";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { ParentAuthService } from "../../../modules/identity/application/parent-auth-service";

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization");
  return value?.startsWith("Bearer ") ? value.slice(7) : null;
}

export async function parentAuth(request: Request, env: Env, context: RequestContext): Promise<Response> {
  const service = new ParentAuthService(env.DB);
  if (request.method === "POST") {
    const body = await request.json().catch(() => null) as { phone?: unknown; childDateOfBirth?: unknown } | null;
    if (typeof body?.phone !== "string" || typeof body.childDateOfBirth !== "string") throw invalid();
    const result = await service.create(context, { phone: body.phone, childDateOfBirth: body.childDateOfBirth });
    return json({ sessionToken: result.token, session: { id: result.session.id, parentId: result.session.parentId, expiresAt: result.session.expiresAt } }, 201);
  }
  const session = await service.authenticate(bearer(request));
  if (request.method === "GET") return json({ session: { id: session.id, parentId: session.parentId, expiresAt: session.expiresAt } });
  if (request.method === "DELETE") { await service.revoke(context, session); return new Response(null, { status: 204, headers: { "cache-control": "no-store" } }); }
  throw new DomainError({ code: ErrorCode.MethodNotAllowed, message: "Method not allowed", category: "validation", httpStatus: 405 });
}

function json(value: unknown, status = 200): Response { return Response.json(value, { status, headers: { "cache-control": "no-store" } }); }
function invalid(): DomainError { return new DomainError({ code: ErrorCode.InvalidInput, message: "The request contains invalid data", category: "validation", httpStatus: 400 }); }
