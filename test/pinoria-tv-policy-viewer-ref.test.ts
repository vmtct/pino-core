import { describe, expect, it } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import {
  formatTvViewerPolicyRef,
  parseTvViewerPolicyRef,
} from "../src/modules/pinoria/domain/pinoria-tv-policy-viewer-ref";

describe("PAP-1650 stable Policy Viewer references", () => {
  it("encodes DEFAULT as a stable logical Policy record", () => {
    expect(formatTvViewerPolicyRef({ kind: "DEFAULT" })).toBe("tvp1-default");
    expect(parseTvViewerPolicyRef("tvp1-default")).toEqual({ kind: "DEFAULT" });
  });

  it("roundtrips different Center policies without assigning a version UUID", () => {
    const a = createCanonicalId<"center">();
    const b = createCanonicalId<"center">();
    const link = formatTvViewerPolicyRef({ kind: "CENTER", centerId: a });
    expect(link).toBe("tvp1-center-" + a);
    expect(parseTvViewerPolicyRef(link)).toEqual({ kind: "CENTER", centerId: a });
    expect(formatTvViewerPolicyRef({ kind: "CENTER", centerId: a })).toBe(link);
    expect(formatTvViewerPolicyRef({ kind: "CENTER", centerId: b })).not.toBe(link);
  });

  it.each([
    null, undefined, 1, {}, "", "tvp1", "DEFAULT", "tvp1-DEFAULT",
    "tvp1-center-", "tvp1-center-foo",
    "tvp1-center-12345678-1234-4123-8123-123456789abc",
    "tvp1-center-12345678-1234-7123-8123-123456789ABC",
    "tvp1-default?token=unsafe", "tvp1-default/next",
    "tvp1-center-%2f", "tvp1-center-../../other",
    "00000000-0000-7000-8000-000000000000",
  ])("rejects invalid or version-like reference %#", input => {
    expect(parseTvViewerPolicyRef(input)).toBeNull();
  });

  it("rejects forged non-canonical Center IDs at formatting", () => {
    expect(() => formatTvViewerPolicyRef({
      kind: "CENTER", centerId: "not-a-center" as ReturnType<typeof createCanonicalId<"center">>,
    })).toThrow(TypeError);
  });
});
