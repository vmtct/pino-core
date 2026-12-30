import { describe, expect, it } from "vitest";
import { validateHouseSpatialConfig, HOUSE_CANVAS } from "../src/modules/pinoria/domain/pinoria-tv-spatial-config";

const valid = () => ({
  schemaVersion: 1,
  canvas: { ...HOUSE_CANVAS },
  graph: {
    horizontalLanes: [
      { id: "lane-a", x1: 60, x2: 800, y: 450, midLayer: "front" },
      { id: "lane-b", x1: 60, x2: 800, y: 650, midLayer: "behind" },
    ],
    rawConnectors: [{ id: "stairs-a-b", from: { x: 500, y: 450 }, to: { x: 500, y: 650 } }],
  },
  areas: [
    { id: "art", laneIds: ["lane-a"], bounds: { x: 0, y: 350, width: 900, height: 200 }, pathCodes: ["ARTCHITECT"] },
    { id: "piano", laneIds: ["lane-b"], bounds: { x: 0, y: 550, width: 900, height: 250 }, learningSpaceCodes: ["PIANO_HOUSE"] },
  ],
  emergencePins: [
    { id: "art-entry", areaId: "art", laneId: "lane-a", x: 200, y: 450 },
    { id: "piano-entry", areaId: "piano", laneId: "lane-b", x: 200, y: 650 },
  ],
});
function errors(input: unknown) {
  const result = validateHouseSpatialConfig(input);
  return result.valid ? [] : result.issues.map((issue) => issue.code);
}
describe("PAP-664 spatial publication guard", () => {
  it("accepts explicit 16:9 House graph, semantic mappings and reachable emergence", () => {
    const result = validateHouseSpatialConfig(valid());
    expect(result.valid).toBe(true);
    if (result.valid) expect(result.value.canvas).toEqual({ width: 1920, height: 1080 });
  });
  it("rejects a stretched or foreign coordinate system", () => {
    const value = { ...valid(), canvas: { width: 1920, height: 1000 } };
    expect(errors(value)).toContain("EXPECTED_1920x1080_SCHEMA_V1");
  });
  it("rejects duplicate lane identity and out-of-bounds graph", () => {
    const value = valid(); value.graph.horizontalLanes[1]!.id = "lane-a"; value.graph.horizontalLanes[0]!.x2 = 2200;
    expect(errors(value)).toEqual(expect.arrayContaining(["DUPLICATE_LANE_ID", "LANE_OUT_OF_BOUNDS_OR_TOO_SHORT"]));
  });
  it("rejects connectors that do not attach to two real lanes", () => {
    const value = valid(); value.graph.rawConnectors[0]!.to.y = 1000;
    expect(errors(value)).toContain("CONNECTOR_UNREACHABLE");
  });
  it("rejects ambiguous Path mapping rather than silently routing to the first Area", () => {
    const value = valid(); value.areas[1]!.pathCodes = ["ARTCHITECT"];
    expect(errors(value)).toContain("AMBIGUOUS_PATH_MAPPING");
  });
  it("rejects a pin detached from its Area or legal lane safe margins", () => {
    const value = valid(); value.emergencePins[0]!.x = 61;
    expect(errors(value)).toContain("PIN_NOT_REACHABLE_IN_AREA");
  });
  it("rejects a multi-lane Area that cannot traverse its own graph", () => {
    const value = valid();
    value.areas[0]!.laneIds.push("lane-b");
    value.graph.rawConnectors = [];
    expect(errors(value)).toContain("AREA_LANES_DISCONNECTED");
  });
  it("does not require an Area mapping for every learner: neutral/global fallback stays possible", () => {
    const value = valid(); value.areas = []; value.emergencePins = [];
    expect(validateHouseSpatialConfig(value).valid).toBe(true);
  });
  it("rejects untrusted malformed and non-finite data without a throw", () => {
    expect(errors(null)).toContain("EXPECTED_1920x1080_SCHEMA_V1");
    const value = valid(); value.graph.horizontalLanes[0]!.x1 = Number.NaN;
    expect(errors(value)).toContain("INVALID_LANE");
  });
  it("accepts optional connector midLayer and junctions from Pi3 mesh config", () => {
    const value = valid();
    Object.assign(value.graph.rawConnectors[0]!, { midLayer: "behind", junctions: { "lane-mid": true, "lane-other": false } });
    expect(validateHouseSpatialConfig(value).valid).toBe(true);
  });
  it("rejects malformed connector midLayer and junctions", () => {
    const badLayer = valid();
    Object.assign(badLayer.graph.rawConnectors[0]!, { midLayer: "middle" });
    expect(errors(badLayer)).toContain("INVALID_CONNECTOR_LAYER");
    const badJunctions = valid();
    Object.assign(badJunctions.graph.rawConnectors[0]!, { junctions: { "lane-a": "yes" } });
    expect(errors(badJunctions)).toContain("INVALID_CONNECTOR_JUNCTIONS");
  });
});
