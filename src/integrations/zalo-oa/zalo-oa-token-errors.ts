export type ZaloOaTokenErrorCode =
  | "ZALO_OA_NOT_BOOTSTRAPPED"
  | "ZALO_OA_BOOTSTRAP_CONFLICT"
  | "ZALO_OA_REAUTH_REQUIRED"
  | "ZALO_OA_REFRESH_BUSY"
  | "ZALO_OA_PRE_DISPATCH_FAILURE"
  | "ZALO_OA_REFRESH_OUTCOME_UNCERTAIN"
  | "ZALO_OA_PERSISTENCE_UNCERTAIN";

export class ZaloOaTokenError extends Error {
  constructor(readonly code: ZaloOaTokenErrorCode) {
    super(messageFor(code));
    this.name = "ZaloOaTokenError";
  }
}

function messageFor(code: ZaloOaTokenErrorCode): string {
  switch (code) {
    case "ZALO_OA_NOT_BOOTSTRAPPED": return "Zalo OA integration is not bootstrapped";
    case "ZALO_OA_BOOTSTRAP_CONFLICT": return "Zalo OA integration bootstrap conflicts with current state";
    case "ZALO_OA_REAUTH_REQUIRED": return "Zalo OA integration requires governed reauthorization";
    case "ZALO_OA_REFRESH_BUSY": return "Zalo OA integration refresh is already in progress";
    case "ZALO_OA_PRE_DISPATCH_FAILURE": return "Zalo OA refresh failed before provider dispatch";
    case "ZALO_OA_REFRESH_OUTCOME_UNCERTAIN": return "Zalo OA refresh outcome is uncertain";
    case "ZALO_OA_PERSISTENCE_UNCERTAIN": return "Zalo OA credential persistence outcome is uncertain";
  }
}
