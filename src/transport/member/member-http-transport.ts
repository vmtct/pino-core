import { createRequestContext } from "../../app/request-context";
import { logError } from "../../app/middleware/structured-logging";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { toErrorResponse } from "../../platform/errors/error-response";
import { parentMemberAuth } from "../http/routes/parent-member-auth";
import { memberHome } from "../http/routes/member-home";
import { memberJourney } from "../http/routes/member-journey";
import { memberContentReads } from "../http/routes/member-content-reads";
import { memberPianoPractice } from "../http/routes/member-piano-practice";
import { memberOpenStudio } from "../http/routes/member-open-studio";
import { memberOpenStudioCommands } from "../http/routes/member-open-studio-commands";

/**
 * Narrow private HTTP boundary for the member-facing application.
 *
 * This intentionally dispatches only explicitly governed Parent/member routes. It
 * must not delegate to the default Core HTTP router, otherwise a pino-web
 * service binding would implicitly gain access to unrelated Core surfaces.
 */
export async function executeParentMemberHttpRequest(env: Env, request: Request): Promise<Response> {
  const context = createRequestContext(env.APP_ENV);

  try {
    const response = await parentMemberAuth(request, env, context)
      ?? await memberJourney(request, env, context)
      ?? await memberHome(request, env, context)
      ?? await memberPianoPractice(request, env, context)
      ?? await memberContentReads(request, env, context)
      ?? await memberOpenStudio(request, env, context)
      ?? await memberOpenStudioCommands(request, env, context);
    if (!response) {
      throw new DomainError({
        code: ErrorCode.NotFound,
        message: "Member operation not found",
        category: "not_found",
        httpStatus: 404,
      });
    }

    response.headers.set("x-request-id", context.requestId);
    return response;
  } catch (error) {
    logError(context, error);
    return toErrorResponse(error, context.requestId);
  }
}
