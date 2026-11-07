import { describe, expect, it, vi } from "vitest";
import { dispatchFounderPathDirectoryRead } from "../src/transport/founder/founder-path-directory-read";

const row = { id:"01a03c6e-cc58-78f3-aa4f-3e9b3ac2afe2",code:"artchitect",display_name:"Artchitect",
  status:"ACTIVE",version:1,created_at:"2026-08-26T00:00:00.000Z",updated_at:"2026-08-26T00:00:00.000Z" };
const principal = {userId:"founder",email:"founder@example.invalid"};
function harness() {
  const calls:{sql:string;bindings:unknown[]}[]=[];
  let selected:{sql:string;bindings:unknown[]}|null=null;
  const env = { APP_ENV:"staging", DB: {
    prepare(sql:string){ const q={sql,bindings:[] as unknown[]}; selected=q; calls.push(q); return {
      bind(...values:unknown[]){q.bindings=values;return this;},
      all(){return Promise.resolve({results:[row]});},
    }; },
  } };
  const access = {
    authorizeFounderHo:vi.fn(()=>Promise.resolve(undefined)),
    authorize:vi.fn(()=>Promise.resolve(undefined)),
  };
  return {env,access,calls,get selected(){return selected;}};
}
describe("PAP-1594 HO-PATH-READ Core private Founder directory",()=>{
  it("returns only four named canonical codes, real metadata, no writes",async()=>{
    const h=harness();
    const result=await dispatchFounderPathDirectoryRead(h.env as never,{method:"GET",path:"learning/paths",body:{}},principal as never,h.access);
    expect(result?.status).toBe(200);
    expect((result?.body as {data:{paths:unknown[]}}).data.paths).toEqual([{
      id:row.id,code:row.code,displayName:row.display_name,status:row.status,version:1,
      createdAt:row.created_at,updatedAt:row.updated_at,createdByUserName:null,
    }]);
    expect(h.calls).toHaveLength(1);
    expect(h.selected?.sql).toMatch(/^SELECT /);
    expect(h.selected?.bindings).toEqual(["artchitect","pianohouse","little-piner-art","little-piner-piano"]);
    expect(h.access.authorizeFounderHo).toHaveBeenCalledOnce();
    expect(h.access.authorize).toHaveBeenCalledWith(principal,"catalog.learning.manage",{});
  });
  it("is inaccessible for unknown paths and cannot accept writes/filters",async()=>{
    const h=harness();
    expect(await dispatchFounderPathDirectoryRead(h.env as never,{method:"GET",path:"wrong"},principal as never,h.access)).toBeNull();
    await expect(dispatchFounderPathDirectoryRead(h.env as never,{method:"POST",path:"learning/paths"},principal as never,h.access)).rejects.toMatchObject({httpStatus:405});
    await expect(dispatchFounderPathDirectoryRead(h.env as never,{method:"GET",path:"learning/paths",body:{status:"ACTIVE"}},principal as never,h.access)).rejects.toMatchObject({httpStatus:400});
    expect(h.calls).toHaveLength(0);
  });
  it("does not skip denied founder authorization",async()=>{
    const h=harness();h.access.authorizeFounderHo.mockRejectedValueOnce(new Error("FOUNDER_AUTH_REQUIRED"));
    await expect(dispatchFounderPathDirectoryRead(h.env as never,{method:"GET",path:"learning/paths"},principal as never,h.access)).rejects.toThrow("FOUNDER_AUTH_REQUIRED");
    expect(h.calls).toHaveLength(0);
  });
});
