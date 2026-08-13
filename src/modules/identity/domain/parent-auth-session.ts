import type { CanonicalId } from "../../../platform/ids/canonical-id";

export interface ParentAuthSession {
  id: CanonicalId<"parent_auth_session">;
  parentId: CanonicalId<"parent">;
  expiresAt: string;
  revokedAt: string | null;
}

export async function createSessionToken(): Promise<{ raw: string; hash: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const raw = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  return { raw, hash: await hashSessionToken(raw) };
}

export async function hashSessionToken(raw: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}
