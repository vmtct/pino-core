import { DomainError } from "./domain-error";
import { ErrorCode } from "./error-codes";

interface PublicError {
  error: {
    code: string;
    message: string;
    requestId: string;
  };
}

export function toErrorResponse(error: unknown, requestId: string): Response {
  const domainError = error instanceof DomainError
    ? error
    : new DomainError({
        code: ErrorCode.Internal,
        message: "An unexpected error occurred",
        category: "internal",
        httpStatus: 500,
        retryable: false,
        cause: error,
      });

  const body: PublicError = {
    error: {
      code: domainError.code,
      message: domainError.message,
      requestId,
    },
  };

  return Response.json(body, {
    status: domainError.httpStatus,
    headers: { "x-request-id": requestId },
  });
}

