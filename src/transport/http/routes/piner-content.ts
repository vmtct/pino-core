import { ContentService } from "../../../modules/content/application/content-service";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { jsonResponse } from "../response";

export async function pinerContent(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET") {
    throw new DomainError({
      code: ErrorCode.MethodNotAllowed,
      message: "Method not allowed",
      category: "method_not_allowed",
      httpStatus: 405,
    });
  }

  const url = new URL(request.url);
  const locale = url.searchParams.get("locale") ?? undefined;
  const bundle = await new ContentService(env.DB).getPublished(locale);
  const headers = new Headers({
    "cache-control": "public, max-age=60, stale-while-revalidate=300",
  });
  if (bundle.release) headers.set("etag", `\"${bundle.release.id}\"`);
  return jsonResponse(bundle, 200, headers);
}
