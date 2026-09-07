export const PINORIA_EFFECT_KEYS = ["RAINBOW", "GIANT", "TINY", "GHOST"] as const;

export type PinoriaEffectKey = (typeof PINORIA_EFFECT_KEYS)[number];
export type PinoriaEffectRarity = "COMMON" | "RARE" | "EPIC" | "LEGENDARY";
export type PinoriaEffectCapability =
  | "FULL_AVATAR"
  | "HOUSE_MINI"
  | "COMPOSITION"
  | "POST_PROCESS"
  | "LOCOMOTION"
  | "HOUSE_PRESENCE";

export interface PinoriaEffectDefinition {
  key: PinoriaEffectKey;
  displayName: string;
  rarity: PinoriaEffectRarity;
  implementationVersion: number;
  description: string;
  capabilities: readonly PinoriaEffectCapability[];
  fullAvatarDescription: string;
  houseMiniDescription: string;
}

export const PINORIA_EFFECT_DEFINITIONS = [
  {
    key: "RAINBOW", displayName: "Rainbow", rarity: "LEGENDARY", implementationVersion: 1,
    description: "Current resolved Pinoria appearance becomes an animated chromatic silhouette.",
    capabilities: ["FULL_AVATAR", "HOUSE_MINI", "COMPOSITION", "POST_PROCESS"],
    fullAvatarDescription: "Exact current character/loadout defines the silhouette; original item appearance is suppressed while animated chroma runs through the mask.",
    houseMiniDescription: "The same current-character silhouette is rendered with a lighter chroma treatment suitable for House Ambient.",
  },
  {
    key: "GIANT", displayName: "Giant", rarity: "RARE", implementationVersion: 1,
    description: "Pinoria becomes an oversized, slower-moving House presence.",
    capabilities: ["FULL_AVATAR", "HOUSE_MINI", "LOCOMOTION", "HOUSE_PRESENCE"],
    fullAvatarDescription: "Framing adapts to communicate oversized presence without cropping the character.",
    houseMiniDescription: "Mini Pinoria is approximately 2x visual size with slower, heavier locomotion inside House safety bounds.",
  },
  {
    key: "TINY", displayName: "Tiny", rarity: "COMMON", implementationVersion: 1,
    description: "Pinoria becomes a much smaller, lighter and faster House presence.",
    capabilities: ["FULL_AVATAR", "HOUSE_MINI", "LOCOMOTION", "HOUSE_PRESENCE"],
    fullAvatarDescription: "Framing keeps the tiny character readable while preserving the small-scale fantasy.",
    houseMiniDescription: "Mini Pinoria is substantially smaller with faster, lighter locomotion inside House safety bounds.",
  },
  {
    key: "GHOST", displayName: "Ghost", rarity: "EPIC", implementationVersion: 1,
    description: "Pinoria becomes spectral and floats while preserving the canonical House actor.",
    capabilities: ["FULL_AVATAR", "HOUSE_MINI", "POST_PROCESS", "LOCOMOTION"],
    fullAvatarDescription: "Current appearance remains recognizable under a spectral translucent treatment.",
    houseMiniDescription: "The existing House actor floats and bobs instead of visually stepping; no second path or presence authority is created.",
  },
] as const satisfies readonly PinoriaEffectDefinition[];

const BY_KEY = new Map<PinoriaEffectKey, PinoriaEffectDefinition>(PINORIA_EFFECT_DEFINITIONS.map((definition) => [definition.key, definition]));

export function getPinoriaEffectDefinition(key: string): PinoriaEffectDefinition | null {
  return BY_KEY.get(key as PinoriaEffectKey) ?? null;
}

export function listPinoriaEffectDefinitions(): PinoriaEffectDefinition[] {
  return PINORIA_EFFECT_DEFINITIONS.map((definition) => ({ ...definition, capabilities: [...definition.capabilities] }));
}
