import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

const teamAsset = "public/bo-ui-replica/bo-public-views.js";
const teamAssetSha256 = "c5c1511dfbece9a8683db33e95491f9335f1c32666c7c07a40329052a6ff9d69";

// Team regenerates this tracked asset from its pinned source and lockfile during build.
export function verifyCandidateSourceStatus(checkout, status, builtTeam) {
  if (!builtTeam && status === "") return undefined;
  if (builtTeam && status.trimEnd() === " M " + teamAsset) {
    const path = join(checkout, teamAsset);
    if (lstatSync(path).isFile()) {
      const actual = createHash("sha256").update(readFileSync(path)).digest("hex");
      if (actual === teamAssetSha256) return actual;
    }
  }
  throw Error("CANDIDATE_REHEARSAL_SOURCE_DRIFT");
}
