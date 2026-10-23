import { expect, it } from "vitest";
import graph from "./fixtures/pinoria-house-1920x1080-seed.json";
import { validateHouseSpatialConfig } from "../src/modules/pinoria/domain/pinoria-tv-spatial-config";

it("accepts the 1920x1080 saved House motion mesh as an initial global-fallback seed", () => {
  const result = validateHouseSpatialConfig({
    schemaVersion: 1,
    canvas: { width: 1920, height: 1080 },
    graph: { horizontalLanes: graph.horizontalLanes, rawConnectors: graph.rawConnectors },
    areas: [],
    emergencePins: [],
  });
  expect(result.valid, JSON.stringify(result.valid ? [] : result.issues)).toBe(true);
});
