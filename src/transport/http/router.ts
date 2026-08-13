import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { live, ready } from "./routes/health";

export async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  if (request.method !== "GET") {
    throw new DomainError({
      code: ErrorCode.MethodNotAllowed,
      message: "Method not allowed",
      category: "validation",
      httpStatus: 405,
    });
  }

  if (url.pathname === "/health/live") return live();
  if (url.pathname === "/health/ready") return ready(env.DB);

  throw new DomainError({
    code: ErrorCode.NotFound,
    message: "The requested resource was not found",
    category: "not_found",
    httpStatus: 404,
  });
}

