import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { PinoriaSelfId } from "./pinoria-self";

export type PinoriaPresenceActorType = "LEARNER" | "STAFF";
export type PinoriaPresenceSourceType = "STUDENT_VISIT" | "TIMEKEEPING_SESSION";
export type PinoriaPresenceEventType = "ARRIVAL" | "DEPARTURE";

export interface PinoriaPresenceSource {
  actorType: PinoriaPresenceActorType;
  sourceType: PinoriaPresenceSourceType;
  sourceId: CanonicalId;
  openedAt: string;
}

export interface PinoriaPresenceActor {
  pinoriaSelfId: PinoriaSelfId;
  actorType: PinoriaPresenceActorType;
  displayName: string;
  characterId: CanonicalId<"pinoria_character"> | null;
  character: unknown;
  loadout: {
    version: number;
    slots: Record<string, CanonicalId<"pinoria_wearable_variant">>;
  } | null;
  sources: PinoriaPresenceSource[];
}

export interface PinoriaPresenceSnapshot {
  centerId: CanonicalId<"center">;
  cursor: number;
  actors: PinoriaPresenceActor[];
}
