import {describe,it,expect,vi} from "vitest";
import type {RequestContext} from "../src/app/request-context";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {DraftPost} from "../src/modules/piner-post/application/post-draft-service";
import {BoEditorialProjectionService} from "../src/modules/piner-post/application/bo-editorial-projection-service";
const id=(n:number)=>"018f0000-0000-7000-8000-"+String(n).padStart(12,"0");
const ctx={} as RequestContext,principal={} as AccessPrincipal;
const p={id:id(1),centerId:id(2),personId:id(3),studentId:id(4),programKey:"AFTERSCHOOL",status:"PENDING_APPROVAL",version:7} as DraftPost;
const row={producer_status:"PENDING_APPROVAL",producer_version:7,event_version:8,event_action:"PUBLISH",submitted_version:7,returned_version:null,return_reason:null};
function harness(post:DraftPost=p,record:unknown=row,after:unknown=record){
 const detail=vi.fn().mockResolvedValue(post);
 const first=vi.fn().mockResolvedValueOnce(record).mockResolvedValueOnce(after);
 const bind=vi.fn(()=>({first})),prepare=vi.fn(()=>({bind}));
 const service=new BoEditorialProjectionService({prepare} as unknown as D1Database,{detail});
 return {service,detail,prepare,bind};
}
describe("PAP-2400 additive BO editorial state",()=>{
 it("keeps producer status/version separate and projects exact publication",async()=>{
  const h=harness();expect(await h.service.read(ctx,principal,p.centerId,p.id)).toEqual({status:"PUBLISHED",editorialVersion:8,submittedVersion:7,returnReason:null});
  expect(h.detail).toHaveBeenCalledTimes(2);expect(h.bind).toHaveBeenCalledWith(p.id,p.centerId,p.personId,p.studentId,p.programKey,p.status,p.version);
 });
 it("distinguishes pending, hidden and returned drafts",async()=>{
  for(const [post,record,expected] of [
   [p,{...row,event_version:null,event_action:null,submitted_version:null},{status:"PENDING_APPROVAL",editorialVersion:7,submittedVersion:7,returnReason:null}],
   [p,{...row,event_version:9,event_action:"HIDE"},{status:"HIDDEN",editorialVersion:9,submittedVersion:7,returnReason:null}],
   [{...p,status:"DRAFT",version:5},{...row,producer_status:"DRAFT",producer_version:5,event_version:null,event_action:null,submitted_version:null,returned_version:5,return_reason:"Fix caption"},{status:"DRAFT",editorialVersion:5,submittedVersion:null,returnReason:"Fix caption"}]
  ] as const){
   const h=harness(post,record);expect(await h.service.read(ctx,principal,p.centerId,p.id)).toEqual(expected);
  }
 });
 it("never looks up metadata before BO authorization",async()=>{
  const h=harness();h.detail.mockRejectedValueOnce(new Error("denied"));await expect(h.service.read(ctx,principal,p.centerId,p.id)).rejects.toThrow("denied");expect(h.prepare).not.toHaveBeenCalled();
 });
 it("rejects changed producer version, revoked permission and editorial race",async()=>{
  const h=harness();h.detail.mockResolvedValueOnce(p).mockResolvedValueOnce({...p,version:8});
  await expect(h.service.read(ctx,principal,p.centerId,p.id)).rejects.toThrow("Editorial projection changed");
  const h2=harness();h2.detail.mockResolvedValueOnce(p).mockRejectedValueOnce(new Error("revoked"));
  await expect(h2.service.read(ctx,principal,p.centerId,p.id)).rejects.toThrow("revoked");
  const h3=harness(p,row,{...row,event_version:9,event_action:"HIDE"});
  await expect(h3.service.read(ctx,principal,p.centerId,p.id)).rejects.toThrow("Editorial projection changed");
 });
 it("rejects stale submission or unknown action",async()=>{
  for(const record of [{...row,submitted_version:6},{...row,event_action:"UNKNOWN"},null]){
   const h=harness(p,record);await expect(h.service.read(ctx,principal,p.centerId,p.id)).rejects.toThrow("Editorial projection changed");
  }
 });
});
