export const ErrorCode = {
  NotFound: "PLATFORM_NOT_FOUND",
  MethodNotAllowed: "PLATFORM_METHOD_NOT_ALLOWED",
  InvalidInput: "PLATFORM_INVALID_INPUT",
  Conflict: "PLATFORM_CONFLICT",
  DatabaseUnavailable: "PLATFORM_DATABASE_UNAVAILABLE",
  Internal: "PLATFORM_INTERNAL_ERROR",
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

