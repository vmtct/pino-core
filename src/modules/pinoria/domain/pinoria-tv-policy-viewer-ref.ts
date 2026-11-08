import { isCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

/**
 * PAP-1650 / PNR-TV: stable, non-secret identity of a logical projection Policy.
 * Not a version ID, authentication credential, bearer token or authorization.
 * Transport must validate the TOS/HO session, role, Center grant and published
 * Policy before fetching/displaying anything. DEFAULT is Founder-only as a
 * direct Policy link; TOS viewers need a Center-scoped read.
 */
export type TvViewerPolicyRef =
  | { kind: "DEFAULT" }
  | { kind: "CENTER"; centerId: CanonicalId<"center"> };

const DEFAULT_REF = "tvp1-default";
const CENTER_PREFIX = "tvp1-center-";

/** URL-safe stable Policy ref, unaffected by publish/revert version IDs. */
export function formatTvViewerPolicyRef(scope: TvViewerPolicyRef): string {
  if (scope.kind === "DEFAULT") return DEFAULT_REF;
  if (!isCanonicalId(scope.centerId)) throw new TypeError("Viewer Policy Center ID must be a canonical UUIDv7");
  return CENTER_PREFIX + scope.centerId;
}

/** Strict reader: malformed refs fail closed before any DB read. */
export function parseTvViewerPolicyRef(input: unknown): TvViewerPolicyRef | null {
  if (typeof input !== "string") return null;
  if (input === DEFAULT_REF) return { kind: "DEFAULT" };
  if (!input.startsWith(CENTER_PREFIX)) return null;
  const centerId = input.slice(CENTER_PREFIX.length);
  if (!isCanonicalId(centerId)) return null;
  return { kind: "CENTER", centerId: centerId as CanonicalId<"center"> };
}
