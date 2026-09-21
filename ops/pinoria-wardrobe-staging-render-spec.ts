import { PINORIA_WARDROBE_SLOTS, type PinoriaWardrobeSlot } from "../src/modules/pinoria/application/pinoria-wardrobe-service";
import { isUsableWardRender, type WardRenderMode } from "../src/modules/pinoria/domain/ward-render-contract";

export const PINORIA_WARDROBE_STAGING_V2_TIMELINE = {
  fixtureV1CheckInAt: "2026-09-18T12:32:00.000Z",
  reconcileCheckoutAt: "2026-09-18T12:33:00.000Z",
  checkInAt: "2026-09-18T12:34:00.000Z",
} as const;

export interface PinoriaWardrobeStagingRenderSpec {
  renderMode: WardRenderMode;
  assetKey: string;
  posterAssetKey: null;
  renderMetadata: { anchor: string; zIndex: number };
  assetRevision: string;
  assetChecksum: string;
}

const MEDIA: Record<PinoriaWardrobeSlot, string> = {
  "HEAD/HAIR": "draft/Char_hair_girl_short.png",
  FACE: "draft/Char_face_smiley.png",
  HEADWEAR: "draft/AuraLv3.png",
  OUTFIT: "draft/Char_body_painting_girl.png",
  BACK: "draft/AuraLv3.png",
  AURA_BACK: "draft/AuraLv3.png",
  AURA_GROUND: "draft/AuraLv3.png",
  PATH_MARK: "draft/AuraLv3.png",
};
const Z_INDEX: Record<PinoriaWardrobeSlot, number> = {
  "HEAD/HAIR": 30,
  FACE: 40,
  HEADWEAR: 50,
  OUTFIT: 20,
  BACK: 10,
  AURA_BACK: 8,
  AURA_GROUND: 5,
  PATH_MARK: 6,
};

export function stagingWardRenderSpec(slot: PinoriaWardrobeSlot): PinoriaWardrobeStagingRenderSpec {
  const slug = slot.toLowerCase().replaceAll("/", "-").replaceAll("_", "-");
  const render = {
    renderMode: "LAYER" as const,
    assetKey: MEDIA[slot],
    posterAssetKey: null,
    renderMetadata: { anchor: "character", zIndex: Z_INDEX[slot] },
    assetRevision: "v001",
    assetChecksum: `fixture-v2-seeded-${slug}`,
  };
  if (!isUsableWardRender(render)) throw new Error(`INVALID_STAGING_WARD_RENDER_${slot}`);
  return render;
}

export function allStagingWardRenderSpecs() {
  return PINORIA_WARDROBE_SLOTS.map((slot) => ({ slot, ...stagingWardRenderSpec(slot) }));
}
