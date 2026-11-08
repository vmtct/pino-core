import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { PersonId } from "../../identity/domain/person";

export type PinoriaSelfId = CanonicalId<"pinoria_self">;

export interface PinoriaSelf {
  id: PinoriaSelfId;
  personId: PersonId;
  nickname: string | null;
  status: "ACTIVE" | "ARCHIVED";
  createdAt: string;
  updatedAt: string;
  version: number;
}
