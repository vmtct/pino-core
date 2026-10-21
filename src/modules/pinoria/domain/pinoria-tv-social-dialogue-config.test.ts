import { describe, expect, it } from "vitest";
import { validateSocialDialogueConfig } from "./pinoria-tv-social-dialogue-config";
const valid = { revision: 1, durationMs: 5000, proximityPx: 90, maxTvBubbles: 3,
  maxZoneBubbles: 1, pool: [["Xin chào", "Chào bạn"]] };
describe("PAP-657 Core dialogue config boundary", () => {
  it("copies valid approved text", () => {
    const result = validateSocialDialogueConfig(valid);
    expect(result.valid).toBe(true);
    if (result.valid) expect(result.value.pool).not.toBe(valid.pool);
  });
  it("rejects empty pool and unsafe dialogue", () => {
    expect(validateSocialDialogueConfig({ ...valid, pool: [] }).valid).toBe(false);
    expect(validateSocialDialogueConfig({ ...valid, pool: [["<script>", "ok"]] }).valid).toBe(false);
  });
  it("rejects increased concurrency caps", () => {
    expect(validateSocialDialogueConfig({ ...valid, maxTvBubbles: 4 }).valid).toBe(false);
    expect(validateSocialDialogueConfig({ ...valid, maxZoneBubbles: 2 }).valid).toBe(false);
  });
});
