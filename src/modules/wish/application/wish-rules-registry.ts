import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { PINORIA_WISH_RULES_V1 } from "../domain/wish-rules-v1";
import type { WishRules } from "../domain/wish-types";

export function resolveWishRules(version: string): WishRules {
  if (version === PINORIA_WISH_RULES_V1.version) return PINORIA_WISH_RULES_V1;
  throw new DomainError({
    code: ErrorCode.PinoriaWishRulesUnsupported,
    message: "Wish banner rules are not supported by this runtime",
    category: "conflict",
    httpStatus: 409,
  });
}
