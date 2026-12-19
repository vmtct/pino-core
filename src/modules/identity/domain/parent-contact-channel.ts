import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { normalizeParentContact, type ParentContactIdentifierType } from "./parent-user";

export type ParentContactChannelType = "FACEBOOK" | "ZALO";
export type IntakeParentContactType = ParentContactIdentifierType | ParentContactChannelType;
/** Non-auth channels are never used for identity resolution or credentials. */
export function normalizeIntakeParentContact(type: IntakeParentContactType, raw: string): { kind: "IDENTIFIER"; type: ParentContactIdentifierType; value: string } | { kind: "CHANNEL"; type: ParentContactChannelType; value: string } {
  if (type === "FACEBOOK") {
    const value = raw.trim();
    if (value.length < 1 || value.length > 320) throw new DomainError({ code: ErrorCode.InvalidInput, message: "Facebook contact must contain 1–320 characters", category: "validation", httpStatus: 400 });
    return { kind: "CHANNEL", type, value };
  }
  if (type === "ZALO") return { kind: "CHANNEL", type, value: normalizeParentContact("PHONE", raw) };
  return { kind: "IDENTIFIER", type, value: normalizeParentContact(type, raw) };
}
