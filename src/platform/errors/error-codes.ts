export const ErrorCode = {
  NotFound: "PLATFORM_NOT_FOUND",
  MethodNotAllowed: "PLATFORM_METHOD_NOT_ALLOWED",
  InvalidInput: "PLATFORM_INVALID_INPUT",
  Conflict: "PLATFORM_CONFLICT",
  DatabaseUnavailable: "PLATFORM_DATABASE_UNAVAILABLE",
  Internal: "PLATFORM_INTERNAL_ERROR",
  AuthenticationFailed: "IDENTITY_AUTHENTICATION_FAILED",
  Unauthorized: "IDENTITY_UNAUTHORIZED",
  AttendanceNotEligible: "IDENTITY_ATTENDANCE_NOT_ELIGIBLE",
  RegistrationNotPromotable: "IDENTITY_REGISTRATION_NOT_PROMOTABLE",
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];
