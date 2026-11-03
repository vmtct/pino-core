import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const registry = JSON.parse(fs.readFileSync(path.join(root, "docs/features/feature-registry.json"), "utf8"));
const feature = registry.features.find((item) => item.featureId === "pinoria-wardrobe-loadout");
const spec = fs.readFileSync(path.join(root, "docs/features/approved/pinoria-wardrobe-loadout.md"), "utf8");
const handoffPath = "docs/features/approved/pinoria-wardrobe-loadout-runtime-handoff-v2.md";
const handoff = fs.readFileSync(path.join(root, handoffPath), "utf8");
const legacyHandoff = "docs/features/approved/pinoria-wardrobe-loadout-runtime-handoff-v1.md";

test("PNR-WARD registry resolves the Self-native F2 handoff and retains v1 as history", () => {
  assert.equal(feature.featureCode, "PNR-WARD");
  assert.equal(feature.handoffPath, handoffPath);
  assert.equal(feature.handoffStatus, "READY_FOR_IMPLEMENTATION");
  assert.ok(feature.supplementalPaths.includes(legacyHandoff));
  assert.equal(feature.readinessStatus, "IMPLEMENTING");
});

test("approved parent spec explicitly supersedes legacy StudentProfile/Variant/Character F2", () => {
  assert.match(spec, /CURRENT FOUNDER OVERRIDE.*F2 SELF-NATIVE GREENFIELD/s);
  assert.match(spec, /SelfId\s*\+\s*ItemId/);
  assert.match(spec, /does \*\*not\*\* migrate, map, dual-write, backfill/i);
  assert.match(spec, /HAIR.*FACE.*HEADWEAR.*OUTFIT.*BACK.*AURA_BACK.*AURA_GROUND.*PATH_MARK/s);
});

test("SaveSlots is a complete eight-slot Self-version CAS command", () => {
  assert.match(handoff, /SaveSlots\(selfId, itemIdsBySlot, expectedSelfVersion, idempotencyKey\)/);
  assert.match(handoff, /complete map with exactly the eight canonical keys/i);
  assert.match(handoff, /pinoria_selfs\.version.*aggregate CAS token/i);
  assert.match(handoff, /exact retries converge to the original result without duplicate/i);
});

test("historical unpublished rendering and equipped Revoke are explicitly atomic", () => {
  assert.match(handoff, /previously published immutable Item revision/i);
  assert.match(handoff, /atomic D1 transaction that removes all base slot references/i);
  assert.match(handoff, /one atomic D1 transaction/i);
  assert.match(handoff, /must not leave dangling slot references/i);
});

test("S5 preserves separate S6 Set overlay and blocks legacy persistence", () => {
  assert.match(handoff, /must never set, clear, replace, flatten or rewrite the active Set/i);
  assert.match(handoff, /S5 does not implement Apply Set, Starter grants, Set completion, or Set activation\/clear/i);
  assert.match(handoff, /Do not map or backfill StudentProfile\/Variant\/Wish\/Shop ownership rows/i);
  assert.match(handoff, /Production remains READ-ONLY/i);
});
