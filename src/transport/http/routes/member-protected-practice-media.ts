import type { RequestContext } from "../../../app/request-context";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

export interface MemberProtectedPracticeMediaDependencies {
  resolver: { resolve: (...args: [Request, RequestContext, string]) => Promise<unknown> };
  media: { get: (input: unknown) => Promise<unknown> };
  clock: () => Date;
}

export function memberProtectedPracticeMedia(
  request: Request,
  env: Env,
  context: RequestContext,
  dependencies?: MemberProtectedPracticeMediaDependencies,
): Promise<Response | null> {
  void env;
  void context;
  void dependencies;
  const match = /^\/v1\/member\/students\/([0-9a-f-]{36})\/piano\/repertoire\/([0-9a-f-]{36})\/practice-pages\/([0-9a-f-]{36})\/media\/(SHEET|WORKSHEET|RIGHT_HAND_WORKSHEET)$/.exec(new URL(request.url).pathname);
  if (!match) return Promise.resolve(null);
  return Promise.reject(new DomainError({
    code: ErrorCode.NotFound,
    message: "Legacy Piano Practice media route is retired",
    category: "not_found",
    httpStatus: 404,
  }));
}
