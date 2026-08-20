import type { Center, CenterId } from "./center";

export interface CenterRepository {
  findById(id: CenterId): Promise<Center | null>;
  findByKey(key: string): Promise<Center | null>;
  listActive(): Promise<Center[]>;
  insertIfMissing(center: Center): Promise<void>;
}
