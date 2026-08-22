import type { PermissionDefinition } from "../domain/types";
import { PERMISSION_REGISTRY } from "../domain/permission-registry";

export function serializePermissionRegistry(
  definitions: readonly PermissionDefinition[] = PERMISSION_REGISTRY,
): string {
  return JSON.stringify([...definitions]
    .map((definition) => ({
      key: definition.key,
      domain: definition.domain,
      displayLabel: definition.displayLabel,
      description: definition.description,
      accessKind: definition.accessKind,
      surfaceApplicability: definition.surfaceApplicability,
      allowedScopes: [...definition.allowedScopes],
      contextualPolicy: definition.contextualPolicy,
    }))
    .sort((left, right) => left.key.localeCompare(right.key)));
}

export async function permissionRegistryRevision(
  definitions: readonly PermissionDefinition[] = PERMISSION_REGISTRY,
): Promise<string> {
  const bytes = new TextEncoder().encode(serializePermissionRegistry(definitions));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}
