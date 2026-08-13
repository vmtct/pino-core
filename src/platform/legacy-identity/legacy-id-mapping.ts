import type { CanonicalId } from "../ids/canonical-id";

export interface LegacyIdMapping {
  id: CanonicalId<"legacy_id_mapping">;
  sourceSystem: string;
  sourceScope: string;
  legacyId: string;
  entityKind: string;
  canonicalId: CanonicalId;
  createdAt: string;
  createdBy: CanonicalId | null;
  metadata: Readonly<Record<string, unknown>> | null;
}

