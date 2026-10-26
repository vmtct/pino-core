import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type V5TrainingModuleId = CanonicalId<"workforce_training_module">;

export interface TrainingCatalogV5Input {
  code: string;
  title: string;
  summary?: string;
  description?: string;
  path: string;
  track: string;
  popular?: boolean;
  popularityRank?: number;
  minHours?: number;
  guideUrl?: string | null;
  active?: boolean;
  prerequisiteModuleIds?: V5TrainingModuleId[];
}

export interface TrainingCatalogV5Item {
  moduleId: V5TrainingModuleId;
  code: string;
  title: string;
  summary: string;
  description: string;
  path: string;
  track: string;
  popular: boolean;
  popularityRank: number;
  minHours: number;
  guideUrl: string | null;
  active: boolean;
  revision: number;
  prerequisiteModuleIds: V5TrainingModuleId[];
  createdAt: string;
  updatedAt: string;
}

export interface TrainingCatalogV5Query {
  query?: string | null;
  path?: string | null;
  popularOnly?: boolean;
  activeOnly?: boolean;
  limit?: number;
  offset?: number;
}

export interface TrainingCatalogV5Page {
  items: TrainingCatalogV5Item[];
  total: number;
  limit: number;
  offset: number;
}

export interface TrainingCatalogV5Replay {
  idempotencyKeyHash: string;
  requestFingerprint: string;
}
