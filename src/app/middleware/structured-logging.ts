import type { RequestContext } from "../request-context";

export function logError(context: RequestContext, error: unknown): void {
  console.error(JSON.stringify({
    level: "error",
    event: "request.failed",
    requestId: context.requestId,
    environment: context.environment,
    errorName: error instanceof Error ? error.name : "UnknownError",
    errorMessage: error instanceof Error ? error.message : "Unknown error",
  }));
}

