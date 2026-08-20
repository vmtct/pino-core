import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { live, ready } from "./routes/health";
import type { RequestContext } from "../../app/request-context";
import { parentAuth } from "./routes/parent-auth";
import { openStudio } from "./routes/open-studio";
import { bookings } from "./routes/bookings";
import { teamAccess } from "./routes/team-access";

export async function route(request: Request, env: Env, context: RequestContext): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/health/live" && request.method === "GET") return live();
  if (url.pathname === "/health/ready" && request.method === "GET") return ready(env.DB);
  if (url.pathname === "/v1/parent-auth/session") return parentAuth(request, env, context);
  if (url.pathname.startsWith("/v1/open-studio/")) return openStudio(request, env, context);
  if (url.pathname === "/v1/bookings" || url.pathname.startsWith("/v1/bookings/") || url.pathname === "/v1/booking-decisions/evaluate") return bookings(request, env, context);
  if (url.pathname === "/v1/team/access" || url.pathname.startsWith("/v1/team/access/")) return teamAccess(request, env, context);

  throw new DomainError({
    code: ErrorCode.NotFound,
    message: "The requested resource was not found",
    category: "not_found",
    httpStatus: 404,
  });
}
