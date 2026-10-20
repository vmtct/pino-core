import {describe,expect,it} from "vitest";
import graph from "./fixtures/pinoria-house-1920x1080-seed.json";
import prototype from "./fixtures/pinoria-house-areas-prototype.json";
import {isValidHousePolygon,polygonBounds,pointInsideHousePolygon,polygonHasSelfIntersection} from "../src/modules/pinoria/domain/pinoria-tv-polygon";
import {validateHouseSpatialConfig} from "../src/modules/pinoria/domain/pinoria-tv-spatial-config";

const laneMap:Record<string,string>={
  reception:"lane-04",artchitect:"lane-06","little-piner":"lane-07",pianohouse:"lane-10",
};
function proto(){
  return {
    schemaVersion:1,canvas:{width:1920,height:1080},
    graph:{horizontalLanes:graph.horizontalLanes,rawConnectors:graph.rawConnectors},
    areas:prototype.areas.map(a=>({id:a.id,points:a.points,bounds:polygonBounds(a.points),laneIds:[laneMap[a.id]!]})),
    emergencePins:[{id:"reception-default",laneId:"lane-01",x:170,y:931}],
  };
}
describe("PAP-664 prototype polygon fidelity",()=>{
 it("accepts all four exact Founder-designed Area polygons and global emergence pin",()=>{
   const data=proto(),result=validateHouseSpatialConfig(data);
   expect(result.valid,result.valid?"":JSON.stringify(result.issues)).toBe(true);
   expect(data.areas).toHaveLength(4);
   expect(data.areas.map(a=>a.points.length)).toEqual([5,4,5,4]);
 });
 it("keeps prototype polygon vertices inside the approved 16:9 canvas",()=>{
   for(const a of prototype.areas)expect(isValidHousePolygon(a.points)).toBe(true);
 });
 it("rejects self-intersection, duplicate and degenerate boundary",()=>{
   expect(polygonHasSelfIntersection([{x:0,y:0},{x:100,y:100},{x:0,y:100},{x:100,y:0}])).toBe(true);
   expect(isValidHousePolygon([{x:0,y:0},{x:100,y:100},{x:0,y:100},{x:100,y:0}])).toBe(false);
   expect(isValidHousePolygon([{x:0,y:0},{x:0,y:0},{x:0,y:0}])).toBe(false);
 });
 it("rejects polygon outside declared bounds",()=>{
   const data=proto();
   data.areas[0]!.bounds.width=4;
   const result=validateHouseSpatialConfig(data);
   expect(result.valid).toBe(false);
   if(!result.valid)expect(result.issues.map(x=>x.code)).toContain("POLYGON_OUTSIDE_AREA_BOUNDS");
 });
 it("rejects emergence pin outside Area polygon when assigned",()=>{
   const data=proto();
   data.emergencePins[0]!.id="art-pin";
   const asArea={...data.emergencePins[0]!,areaId:"artchitect",laneId:"lane-06",x:600,y:807};
   asArea.x=1880;
   const result=validateHouseSpatialConfig({...data,emergencePins:[asArea]});
   expect(result.valid).toBe(false);
   if(!result.valid)expect(result.issues.map(x=>x.code)).toContain("PIN_NOT_REACHABLE_IN_AREA");
 });
 it("does not consider a global emergence pin a semantic Area mapping",()=>{
   const data=proto();
   expect(pointInsideHousePolygon({x:600,y:820},data.areas[1]!.points)).toBe(true);
   expect(data.emergencePins[0]!.laneId).toBe("lane-01");
 });
});
