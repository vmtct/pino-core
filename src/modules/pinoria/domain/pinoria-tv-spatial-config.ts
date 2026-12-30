import {isValidHousePolygon,polygonBounds,pointInsideHousePolygon} from "./pinoria-tv-polygon";
/**
 * PAP-664: immutable publication contract for the Reception TV House canvas.
 * This module contains no D1, React, domain rewards, or business-side effects.
 * It is shared conceptually with the PAP-651 motion editor/runtime contract.
 */
export const HOUSE_CANVAS = { width: 1920, height: 1080 } as const;
export const HOUSE_MIN_CLEARANCE_PX = 72;
const CONNECTOR_SNAP_PX = 120;
const IDENTIFIER = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/;
type Point = { x: number; y: number };
type Lane = { id: string; x1: number; x2: number; y: number; midLayer: "front" | "behind" };
type Connector = { id: string; from: Point; to: Point; midLayer?: "front" | "behind"; junctions?: Record<string, boolean> };
type Area = {
  id: string;
  laneIds: string[];
  bounds: { x: number; y: number; width: number; height: number };
  points?: Point[];
  pathCodes?: string[];
  learningSpaceCodes?: string[];
};
type Emergence = { id: string; areaId?: string; laneId: string; x: number; y: number };
export type HouseSpatialConfiguration = {
  schemaVersion: 1;
  canvas: { width: 1920; height: 1080 };
  graph: { horizontalLanes: Lane[]; rawConnectors: Connector[] };
  areas: Area[];
  emergencePins: Emergence[];
};
export type SpatialIssue = { path: string; code: string };
export type SpatialValidation = { valid: true; value: HouseSpatialConfiguration; issues: [] } | { valid: false; issues: SpatialIssue[] };
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): value is unknown[] => Array.isArray(value);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const id = (v: unknown): v is string => typeof v === "string" && IDENTIFIER.test(v);
const point = (value: unknown): value is Point => record(value) && finite(value.x) && finite(value.y);
const inCanvas = (p: Point) => p.x >= 0 && p.x <= HOUSE_CANVAS.width && p.y >= 0 && p.y <= HOUSE_CANVAS.height;
const distanceToLane = (p: Point, lane: Lane) => Math.hypot(p.x < lane.x1 ? lane.x1 - p.x : p.x > lane.x2 ? p.x - lane.x2 : 0, p.y - lane.y);
const nearestLane = (p: Point, lanes: Lane[]) => {
  const sorted = [...lanes].sort((a, b) => distanceToLane(p, a) - distanceToLane(p, b) || a.id.localeCompare(b.id));
  return sorted[0] && distanceToLane(p, sorted[0]) <= CONNECTOR_SNAP_PX ? sorted[0] : null;
};
function codes(value: unknown): value is string[] {
  return list(value) && value.every((x) => typeof x === "string" && x.length >= 1 && x.length <= 96 && x.trim() === x)
    && new Set(value).size === value.length;
}
/** Validate BEFORE a publish CAS. Drafts may carry errors, published content must not. */
export function validateHouseSpatialConfig(input: unknown): SpatialValidation {
  const issues: SpatialIssue[] = [];
  const bad = (path: string, code: string) => { issues.push({ path, code }); };
  if (!record(input) || input.schemaVersion !== 1 || !record(input.canvas)
      || input.canvas.width !== HOUSE_CANVAS.width || input.canvas.height !== HOUSE_CANVAS.height) {
    return { valid: false, issues: [{ path: "canvas", code: "EXPECTED_1920x1080_SCHEMA_V1" }] };
  }
  if (!record(input.graph) || !list(input.graph.horizontalLanes) || !list(input.graph.rawConnectors)
      || !list(input.areas) || !list(input.emergencePins)) {
    return { valid: false, issues: [{ path: "graph", code: "INVALID_SPATIAL_SHAPE" }] };
  }
  const lanes: Lane[] = [];
  const laneIds = new Set<string>();
  if (input.graph.horizontalLanes.length === 0 || input.graph.horizontalLanes.length > 100) bad("graph.horizontalLanes", "INVALID_LANE_COUNT");
  for (const [i, raw] of input.graph.horizontalLanes.entries()) {
    const p = `graph.horizontalLanes[${i}]`;
    if (!record(raw) || !id(raw.id) || !finite(raw.x1) || !finite(raw.x2) || !finite(raw.y)
        || (raw.midLayer !== "front" && raw.midLayer !== "behind")) { bad(p, "INVALID_LANE"); continue; }
    if (laneIds.has(raw.id)) bad(p, "DUPLICATE_LANE_ID");
    laneIds.add(raw.id);
    if (raw.x1 < 0 || raw.x2 > HOUSE_CANVAS.width || raw.x1 >= raw.x2
        || raw.x2 - raw.x1 < HOUSE_MIN_CLEARANCE_PX || raw.y < 0 || raw.y > HOUSE_CANVAS.height) bad(p, "LANE_OUT_OF_BOUNDS_OR_TOO_SHORT");
    lanes.push({ id: raw.id, x1: raw.x1, x2: raw.x2, y: raw.y, midLayer: raw.midLayer });
  }
  const connectorIds = new Set<string>();
  const edges = new Map<string, Set<string>>(lanes.map((l) => [l.id, new Set<string>()]));
  if (input.graph.rawConnectors.length > 300) bad("graph.rawConnectors", "TOO_MANY_CONNECTORS");
  for (const [i, raw] of input.graph.rawConnectors.entries()) {
    const p = `graph.rawConnectors[${i}]`;
    if (!record(raw) || !id(raw.id) || !point(raw.from) || !point(raw.to)) { bad(p, "INVALID_CONNECTOR"); continue; }
    if (raw.midLayer !== undefined && raw.midLayer !== "front" && raw.midLayer !== "behind") bad(p, "INVALID_CONNECTOR_LAYER");
    if (raw.junctions !== undefined) {
      if (!record(raw.junctions) || Object.entries(raw.junctions).some(([laneKey, flag]) => !id(laneKey) || typeof flag !== "boolean")) {
        bad(p, "INVALID_CONNECTOR_JUNCTIONS");
      }
    }
    if (connectorIds.has(raw.id)) bad(p, "DUPLICATE_CONNECTOR_ID");
    connectorIds.add(raw.id);
    if (!inCanvas(raw.from) || !inCanvas(raw.to)) bad(p, "CONNECTOR_OUT_OF_BOUNDS");
    const from = nearestLane(raw.from, lanes), to = nearestLane(raw.to, lanes);
    if (!from || !to || from.id === to.id) { bad(p, "CONNECTOR_UNREACHABLE"); continue; }
    edges.get(from.id)?.add(to.id); edges.get(to.id)?.add(from.id);
  }
  const areas: Area[] = [];
  const areaIds = new Set<string>();
  const pathOwner = new Map<string, string>(), spaceOwner = new Map<string, string>();
  if (input.areas.length > 80) bad("areas", "TOO_MANY_AREAS");
  for (const [i, raw] of input.areas.entries()) {
    const p = `areas[${i}]`;
    if (!record(raw) || !id(raw.id) || !list(raw.laneIds) || !raw.laneIds.every(id)
        || !record(raw.bounds) || !finite(raw.bounds.x) || !finite(raw.bounds.y)
        || !finite(raw.bounds.width) || !finite(raw.bounds.height)
        || (raw.pathCodes !== undefined && !codes(raw.pathCodes))
        || (raw.learningSpaceCodes !== undefined && !codes(raw.learningSpaceCodes))) { bad(p, "INVALID_AREA"); continue; }
    if (areaIds.has(raw.id)) bad(p, "DUPLICATE_AREA_ID");
    areaIds.add(raw.id);
    if (raw.bounds.x < 0 || raw.bounds.y < 0 || raw.bounds.width <= 0 || raw.bounds.height <= 0
        || raw.bounds.x + raw.bounds.width > HOUSE_CANVAS.width
        || raw.bounds.y + raw.bounds.height > HOUSE_CANVAS.height) bad(p, "AREA_OUT_OF_BOUNDS");
    if(raw.points!==undefined){
      if(!list(raw.points)||!raw.points.every(point)||!isValidHousePolygon(raw.points))bad(p,"INVALID_AREA_POLYGON");
      else {
        const polygon=polygonBounds(raw.points);
        if(polygon.x<raw.bounds.x||polygon.y<raw.bounds.y
          ||polygon.x+polygon.width>raw.bounds.x+raw.bounds.width
          ||polygon.y+polygon.height>raw.bounds.y+raw.bounds.height)bad(p,"POLYGON_OUTSIDE_AREA_BOUNDS");
      }
    }
    if (raw.laneIds.length === 0 || new Set(raw.laneIds).size !== raw.laneIds.length
        || raw.laneIds.some((lane) => !laneIds.has(lane))) bad(p, "AREA_LANE_MISSING_OR_DUPLICATE");
    const areaId = raw.id;
    const own = (owner: Map<string, string>, value: unknown, kind: string) => {
      for (const code of (value as string[] | undefined) ?? []) {
        const previous = owner.get(code);
        if (previous && previous !== raw.id) bad(p, `AMBIGUOUS_${kind}_MAPPING`);
        owner.set(code, areaId);
      }
    };
    own(pathOwner, raw.pathCodes, "PATH"); own(spaceOwner, raw.learningSpaceCodes, "SPACE");
    areas.push({ id: raw.id, laneIds: [...raw.laneIds], bounds: { x: raw.bounds.x, y: raw.bounds.y, width: raw.bounds.width, height: raw.bounds.height },
      ...(raw.points !== undefined && list(raw.points) ? {points:raw.points.filter(point)} : {}),
      ...(raw.pathCodes !== undefined ? { pathCodes: raw.pathCodes } : {}),
      ...(raw.learningSpaceCodes !== undefined ? { learningSpaceCodes: raw.learningSpaceCodes } : {}) });
  }
  const pinIds = new Set<string>();
  if (input.emergencePins.length > 200) bad("emergencePins", "TOO_MANY_PINS");
  for (const [i, raw] of input.emergencePins.entries()) {
    const p = `emergencePins[${i}]`;
    if (!record(raw) || !id(raw.id) || (raw.areaId !== undefined && !id(raw.areaId)) || !id(raw.laneId) || !finite(raw.x) || !finite(raw.y)) { bad(p, "INVALID_PIN"); continue; }
    if (pinIds.has(raw.id)) bad(p, "DUPLICATE_PIN_ID");
    pinIds.add(raw.id);
    const area = raw.areaId ? areas.find((a) => a.id === raw.areaId) : undefined;
    const lane = lanes.find((l) => l.id === raw.laneId);
    if (!lane || (raw.areaId !== undefined && (!area || !area.laneIds.includes(lane.id)))
        || raw.x < lane.x1 + HOUSE_MIN_CLEARANCE_PX / 2 || raw.x > lane.x2 - HOUSE_MIN_CLEARANCE_PX / 2
        || Math.abs(raw.y - lane.y) > 0.01 || !inCanvas({ x: raw.x, y: raw.y })
        || (area && (raw.x < area.bounds.x || raw.x > area.bounds.x + area.bounds.width
          || raw.y < area.bounds.y || raw.y > area.bounds.y + area.bounds.height
          || (area.points && !pointInsideHousePolygon({x:raw.x,y:raw.y},area.points))))) bad(p, "PIN_NOT_REACHABLE_IN_AREA");
  }
  // An Area using more than one lane must be traversable without teleporting.
  for (const [i, area] of areas.entries()) {
    if (area.laneIds.length <= 1 || area.laneIds.some((lane) => !laneIds.has(lane))) continue;
    const visited = new Set<string>([area.laneIds[0]!]);
    const queue = [area.laneIds[0]!];
    for (let index = 0; index < queue.length; index++) {
      for (const neighbor of edges.get(queue[index]!) ?? []) {
        if (!visited.has(neighbor)) { visited.add(neighbor); queue.push(neighbor); }
      }
    }
    if (area.laneIds.some((lane) => !visited.has(lane))) bad(`areas[${i}]`, "AREA_LANES_DISCONNECTED");
  }
  if (issues.length) return { valid: false, issues };
  return { valid: true, value: input as HouseSpatialConfiguration, issues: [] };
}
