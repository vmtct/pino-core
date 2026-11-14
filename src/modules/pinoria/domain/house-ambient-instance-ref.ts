import { isCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

export const HOUSE_AMBIENT_DEFINITION_ID = "house-ambient";
const INSTANCE_PREFIX = "tvp2-" + HOUSE_AMBIENT_DEFINITION_ID + "-";

export type HouseAmbientInstance = Readonly<{
  definitionId: typeof HOUSE_AMBIENT_DEFINITION_ID;
  centerId: CanonicalId<"center">;
}>;

/** A stable routing target. Access requires separate Staff and assignment checks. */
export function formatHouseAmbientInstanceRef(centerId: CanonicalId<"center">): string {
  if (!isCanonicalId(centerId)) throw new TypeError("Invalid House Ambient Center ID");
  return INSTANCE_PREFIX + centerId;
}

export function parseHouseAmbientInstanceRef(ref: unknown): HouseAmbientInstance | null {
  if (typeof ref !== "string" || !ref.startsWith(INSTANCE_PREFIX)) return null;
  const centerId = ref.slice(INSTANCE_PREFIX.length);
  if (!isCanonicalId(centerId)) return null;
  return { definitionId: HOUSE_AMBIENT_DEFINITION_ID, centerId: centerId as CanonicalId<"center"> };
}
