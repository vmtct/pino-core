import { toErrorResponse } from "../platform/errors/error-response";
import { createRequestContext } from "./request-context";
import { logError } from "./middleware/structured-logging";
import { route } from "../transport/http/router";

export async function handleRequest(request: Request, env: Env): Promise<Response> {
  const context = createRequestContext(env.APP_ENV);

  try {
    const response = await route(request, env, context);
    response.headers.set("x-request-id", context.requestId);
    return response;
  } catch (error) {
    logError(context, error);
    return toErrorResponse(error, context.requestId);
  }
}
