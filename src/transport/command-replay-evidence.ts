import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";

export interface CommandReplayEvidence {
  idempotencyKeyHash: string;
  requestFingerprint: string;
}

export async function commandReplayEvidence(input: {
  method: string;
  path: string;
  idempotencyKey: string | null | undefined;
  body: Readonly<Record<string, unknown>>;
}): Promise<CommandReplayEvidence> {
  const key = input.idempotencyKey?.trim();
  if (!key) invalid("Idempotency-Key is required");
  const command = {
    method: input.method.toUpperCase(),
    path: input.path.replace(/^\/+|\/+$/g, ""),
    body: input.body,
  };
  return {
    idempotencyKeyHash: await sha256(key),
    requestFingerprint: await sha256(JSON.stringify(command)),
  };
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 });
}
