/// <reference types="vite/client" />
import {describe,it,expect} from "vitest";
import index from "../src/index.ts?raw";
import bo from "../src/transport/bo/bo-transport.ts?raw";
import ho from "../src/transport/ho/ho-world-control-plane.ts?raw";
describe("PAP-2404 private Editorial Worker export",()=>{
 it("exposes only a dedicated password-session entrypoint, never BO or HTTP dispatch",()=>{
  expect(index.match(/executeHoEditorialPasswordSession/g)).toHaveLength(2);
  expect(index).toMatch(/export class HoEditorialControlPlane extends GreenfieldGuardedEntrypoint\{\s*async executeWithStaffPassword\(request:BoAccessRequest,token:string\):Promise<BoAccessResponse>\{\s*return executeHoEditorialPasswordSession\(this.env,request,token\);\s*\}\s*\}/);
  expect(bo).not.toMatch(/dispatchHoEditorial|executeHoEditorialPasswordSession|ho\/learning\/piner-posts\/editorial/);
  expect(ho).not.toMatch(/dispatchHoEditorial|executeHoEditorialPasswordSession/);
 });
});
