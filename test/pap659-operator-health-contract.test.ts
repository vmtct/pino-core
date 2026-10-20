import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {describe,expect,it} from "vitest";
const source=readFileSync(resolve(process.cwd(),"src/transport/tos/tos-transport.ts"),"utf8");
const start=source.indexOf('path==="pinoria/presentations/operator-health"');
const end=source.indexOf('path==="pinoria/presentations/queue"',start);
const handler=source.slice(start,end);
describe("PAP-659 authenticated Core operator health",()=>{
 it("is center-scoped and explicitly authorizes viewing",()=>{
  expect(start).toBeGreaterThan(0);
  expect(handler).toContain('parseCanonicalId<"center">');
  expect(handler).toContain('access.authorize(principal,"pinoria.presentation.view",{centerId})');
  expect(handler).toContain('PINORIA_PRESENTATION_OPERATOR_HEALTH_INSPECTED');
 });
 it("never claims renderer acknowledgement or fabricates build/asset diagnostics",()=>{
  expect(handler).toContain('rendererAcknowledged:false');
  for(const field of ["runtimeConnectivity:null","buildIdentity:null","appliedConfigVersion:null","assetHealth:null"])expect(handler).toContain(field);
  expect(handler).not.toContain('runtimeToken');
 });
});
