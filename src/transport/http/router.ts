import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { live, ready } from "./routes/health";
import type { RequestContext } from "../../app/request-context";
import { teamAccess } from "./routes/team-access";
import { teamBoSharedViews } from "./routes/team-bo-shared-views";
import { teamOpenStudioWalkin } from "./routes/team-open-studio-walkin";
import { teamAuth } from "./routes/team-auth";
import { publicOpenStudio } from "./routes/public-open-studio";
import { publicAcquisitionIntents } from "./routes/public-acquisition-intents";
import { parentMemberAuth } from "./routes/parent-member-auth";
import { memberContentReads } from "./routes/member-content-reads";
import { memberOpenStudioCommands } from "./routes/member-open-studio-commands";
import { memberPianoPractice } from "./routes/member-piano-practice";
import { memberProtectedPracticeMedia } from "./routes/member-protected-practice-media";
import { publicWebCms } from "./routes/public-web-cms";

export async function route(request: Request, env: Env, context: RequestContext): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/health/live" && request.method === "GET") return live();
  if (url.pathname === "/health/ready" && request.method === "GET") return ready(env.DB);
  const publicAcquisitionResponse = await publicAcquisitionIntents(request, env, context);
  if (publicAcquisitionResponse) return publicAcquisitionResponse;
  const publicOpenStudioResponse = await publicOpenStudio(request, env, context);
  if (publicOpenStudioResponse) return publicOpenStudioResponse;
  const publicWebCmsResponse = await publicWebCms(request, env, context);
  if (publicWebCmsResponse) return publicWebCmsResponse;
  const teamAuthResponse = await teamAuth(request, env, context);
  if (teamAuthResponse) return teamAuthResponse;
  const parentMemberResponse = await parentMemberAuth(request, env, context);
  if (parentMemberResponse) return parentMemberResponse;
  const memberPracticeResponse = await memberPianoPractice(request, env, context);
  if (memberPracticeResponse) return memberPracticeResponse;
  const memberProtectedMediaResponse = await memberProtectedPracticeMedia(request, env, context);
  if (memberProtectedMediaResponse) return memberProtectedMediaResponse;
  const memberContentResponse = await memberContentReads(request, env, context);
  if (memberContentResponse) return memberContentResponse;
  const memberOpenStudioCommandResponse = await memberOpenStudioCommands(request, env, context);
  if (memberOpenStudioCommandResponse) return memberOpenStudioCommandResponse;
  if (
    url.pathname === "/v1/parent-auth/session"
    || url.pathname.startsWith("/v1/open-studio/")
    || url.pathname === "/v1/bookings"
    || url.pathname.startsWith("/v1/bookings/")
    || url.pathname === "/v1/booking-decisions/evaluate"
  ) learnerDeliveryUnavailable();
  const walkinResponse = await teamOpenStudioWalkin(request, env, context);
  if (walkinResponse) return walkinResponse;
  const boSharedViewsResponse = await teamBoSharedViews(request, env, context);
  if (boSharedViewsResponse) return boSharedViewsResponse;
  if (url.pathname === "/v1/team/access" || url.pathname.startsWith("/v1/team/access/")) return teamAccess(request, env, context);

  throw new DomainError({
    code: ErrorCode.NotFound,
    message: "The requested resource was not found",
    category: "not_found",
    httpStatus: 404,
  });
}

function learnerDeliveryUnavailable(): never {
  throw new DomainError({
    code: ErrorCode.LearnerDeliveryUnavailable,
    message: "Learner and delivery operations are unavailable during the greenfield rebase",
    category: "infrastructure",
    httpStatus: 503,
  });
}
