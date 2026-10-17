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

export interface PinoriaPresenceWardRenderVariant {
  slot: string;
  variantId: CanonicalId<"pinoria_wearable_variant">;
  renderMode: "LAYER" | "STANDALONE" | "WEBM";
  assetKey: string | null;
  posterAssetKey: string | null;
  renderMetadata: unknown;
}

export interface PinoriaPresenceWardRender {
  mode: "LAYERED" | "SET_WEBM";
  webmAssetKey: string | null;
  variants: PinoriaPresenceWardRenderVariant[];
}

export interface PinoriaPresenceExperience {
  schemaVersion: 1;
  studentProfileId: CanonicalId<"student_profile">;
  path: {
    id: CanonicalId<"path_program">;
    code: string;
    displayName: string;
  } | null;
  runningClass: {
    id: CanonicalId<"running_class">;
    operationalName: string;
  } | null;
  learningSpace: {
    id: CanonicalId<"learning_space">;
    code: string;
    displayName: string;
  } | null;
  companion: {
    id: CanonicalId<"pinoria_companion">;
    species: {
      id: CanonicalId<"pinoria_companion_species">;
      key: string;
      displayName: string;
      assetKey: string;
      presentationProfileKey: string;
    };
    materializationLevel: number;
    state: "GROWING" | "READY_FOR_RITUAL";
    stageFeedCount: number;
  } | null;
  resources: {
    plsBalance: number;
    fruitBalance: number;
  };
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
  wardRender: PinoriaPresenceWardRender | null;
  experience: PinoriaPresenceExperience | null;
  sources: PinoriaPresenceSource[];
}

export interface PinoriaPresenceSnapshot {
  centerId: CanonicalId<"center">;
  cursor: number;
  actors: PinoriaPresenceActor[];
}
