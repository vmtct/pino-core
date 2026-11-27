import {describe,it,expect,vi} from "vitest";
import {createPrivatePortfolioReadComposition} from "../src/transport/member/private-portfolio-read-composition";
import type {ParentAuthService} from "../src/modules/identity/application/parent-auth-service";
import type {MemberPortfolioPublicationReader} from "../src/modules/piner-post/application/member-portfolio-publication-reader";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
const id=(n:number)=>"018f0000-0000-7000-8000-"+String(n).padStart(12,"0");
const self={programKey:"MYTIME"};
const list={kind:"list",limit:10,cursor:null};
const detail={kind:"detail",postId:id(4)};
const media={kind:"media",postId:id(4),attachmentId:id(5),editorialVersion:8};
const at="2026-11-26T12:00:00.000Z";
const req=(method="GET",bearer="a".repeat(43))=>new Request("https://private.invalid",{method,headers:{authorization:"Bearer "+bearer}});
const item={postId:id(4),editorialVersion:8,caption:"Synthetic",occurredAt:at,media:[{attachmentId:id(5),position:1}]};
function harness(){
 const all=vi.fn().mockResolvedValue({results:[{parentUserId:id(1),personId:id(2),parentStatus:"ACTIVE"}]});
 const db={prepare:vi.fn(()=>({bind:()=>({all})}))} as unknown as D1Database;
 const validateParentSession=vi.fn().mockResolvedValue({principalType:"PARENT_USER",parentUserId:id(1),sessionId:id(3)});
 const getParentSessionSummary=vi.fn().mockResolvedValue({parentUserId:id(1),sessionId:id(3),issuedAt:"2026-11-26T11:59:00.000Z",expiresAt:"2026-11-26T12:01:00.000Z"});
 const auth={validateParentSession,getParentSessionSummary} as unknown as Pick<ParentAuthService,"validateParentSession"|"getParentSessionSummary">;
 const listMyTime=vi.fn< MemberPortfolioPublicationReader["listMyTime"] >().mockImplementation(async(load)=>await load()?{items:[item],nextCursor:null}:null);
 const listAfterschool=vi.fn< MemberPortfolioPublicationReader["listAfterschool"] >().mockResolvedValue(null);
 const read=vi.fn< MemberPortfolioPublicationReader["read"] >().mockImplementation(async(_post,load)=>await load()?item:null);
 const readMedia=vi.fn< MemberPortfolioPublicationReader["readMedia"] >().mockImplementation(async(_r,load)=>await load()?{bytes:new Uint8Array([1,2]).buffer,mimeType:"image/png"}:null);
 const storage={readPinned:vi.fn()};
 const execute=createPrivatePortfolioReadComposition(db,auth,{listMyTime,listAfterschool,read,readMedia},storage,"synthetic-private",()=>new Date(at));
 return {execute,listMyTime,listAfterschool,read,readMedia,validateParentSession,getParentSessionSummary,all};
}
describe("PAP-2388 unmounted private read composition",()=>{
 it("uses existing session own Person and serves no-store safe list",async()=>{
  const h=harness(),res=await h.execute(req(),self,list);
  expect(res.status).toBe(200);expect(await res.json()).toEqual({data:{items:[item],nextCursor:null}});
  expect(res.headers.get("cache-control")).toBe("no-store");expect(h.validateParentSession).toHaveBeenCalledTimes(2);
  expect(h.listAfterschool).not.toHaveBeenCalled();
 });
 it("routes detail and protected bytes through same verified scope",async()=>{
  const h=harness(),d=await h.execute(req(),self,detail),m=await h.execute(req(),self,media);
  expect(await d.json()).toEqual({data:item});expect(m.status).toBe(200);expect(m.headers.get("content-type")).toBe("image/png");
  expect(m.headers.get("x-content-type-options")).toBe("nosniff");expect(new Uint8Array(await m.arrayBuffer())).toEqual(new Uint8Array([1,2]));
  expect(h.validateParentSession).toHaveBeenCalledTimes(4);
 });
 it("rejects caller Person/Center, extraneous keys and invalid cursor",async()=>{
  const h=harness();
  for(const target of [{...self,personId:id(2)},{...self,centerId:id(2)},{programKey:"AFTERSCHOOL"},{programKey:"MYTIME",studentId:id(9)}])expect((await h.execute(req(),target,list)).status).toBe(400);
  for(const op of [{...list,limit:11},{...list,cursor:{postId:id(4),occurredAt:"bad",editorialVersion:8}},{...detail,personId:id(2)},{...media,editorialVersion:1}])expect((await h.execute(req(),self,op)).status).toBe(400);
  expect(h.validateParentSession).not.toHaveBeenCalled();expect(h.listMyTime).not.toHaveBeenCalled();
 });
 it("rejects unsupported method and malformed bearer",async()=>{
  const h=harness();expect((await h.execute(req("POST"),self,list)).status).toBe(405);
  expect((await h.execute(req("GET","bad"),self,list)).status).toBe(401);expect(h.listMyTime).not.toHaveBeenCalled();
 });
 it("uniformly denies null data and invalid or revoked session",async()=>{
  const h=harness();h.read.mockResolvedValueOnce(null);expect((await h.execute(req(),self,detail)).status).toBe(404);
  h.validateParentSession.mockRejectedValueOnce(new DomainError({code:ErrorCode.ParentAuthSessionRevoked,message:"internal",category:"unauthorized",httpStatus:401}));
  const denied=await h.execute(req(),self,list);expect(denied.status).toBe(401);expect(await denied.json()).toEqual({error:{message:"Member authentication required"}});
 });
 it("selects Afterschool only with canonical Student and never MyTime fallback",async()=>{
  const h=harness();expect((await h.execute(req(),{programKey:"AFTERSCHOOL",studentId:id(6)},list)).status).toBe(404);
  expect(h.listAfterschool).toHaveBeenCalledTimes(1);expect(h.listMyTime).not.toHaveBeenCalled();
 });
});
