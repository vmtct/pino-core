import { describe, expect, it } from "vitest";
import { normalizePinoriaSelfNickname } from "../src/modules/pinoria/application/pinoria-self-nickname";

describe("PAP-1660 / PNR-WARD — Self-owned Nickname contract (pre-migration)", () => {
  it("treats an omitted Nickname as absent, not a Person label", () => {
    expect(normalizePinoriaSelfNickname(undefined)).toBeNull();
  });

  it("trims spaces and normalizes Unicode to NFC", () => {
    expect(normalizePinoriaSelfNickname("  Mây Hồng  ")).toBe("Mây Hồng");
    expect(normalizePinoriaSelfNickname("  e\u0301  ")).toBe("é");
  });

  it("accepts 40 Unicode code points but rejects 41", () => {
    expect(normalizePinoriaSelfNickname("🌿".repeat(40))).toBe("🌿".repeat(40));
    expect(() => normalizePinoriaSelfNickname("🌿".repeat(41))).toThrow();
  });

  it.each([null, 24, [], {}, "   ", "\t", "a\nb", "a\u007fb", "a\u0085b", "a\u2028b"])(
    "rejects invalid or control-character input %s rather than silently persisting it",
    value => {
      try {
        normalizePinoriaSelfNickname(value);
        throw Error("Expected PINORIA_SELF_NICKNAME_INVALID");
      } catch (error) {
        if (error instanceof Error && error.message === "Expected PINORIA_SELF_NICKNAME_INVALID") throw error;
        expect(error).toMatchObject({ httpStatus: 400 });
      }
    },
  );
});
