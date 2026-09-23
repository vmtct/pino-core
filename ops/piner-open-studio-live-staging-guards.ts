import type { BoAccessResponse } from "../src/transport/bo/bo-transport";

export interface ParentPinIssueReceipt {
  temporaryPin: string;
  expiresAt: string;
  credentialVersion: number;
}

export function parseParentPinIssue(response: Pick<BoAccessResponse, "status" | "body">): ParentPinIssueReceipt {
  if (response.status !== 201) throw new Error(`PINER_STAGING_PARENT_PIN_ISSUE_FAILED_${response.status}`);
  const envelope = response.body as { data?: unknown };
  const data = envelope?.data as Record<string, unknown> | undefined;
  const temporaryPin = typeof data?.temporaryPin === "string" ? data.temporaryPin : "";
  const expiresAt = typeof data?.expiresAt === "string" ? data.expiresAt : "";
  const credentialVersion = data?.credentialVersion;
  if (!/^\d{6}$/.test(temporaryPin)) throw new Error("PINER_STAGING_PARENT_PIN_INVALID");
  if (!expiresAt || Number.isNaN(Date.parse(expiresAt))) throw new Error("PINER_STAGING_PARENT_PIN_EXPIRY_INVALID");
  if (!Number.isInteger(credentialVersion) || Number(credentialVersion) < 1) throw new Error("PINER_STAGING_PARENT_PIN_VERSION_INVALID");
  return { temporaryPin, expiresAt, credentialVersion: Number(credentialVersion) };
}
