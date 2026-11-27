import {describe,it,expect,vi} from "vitest";
import {MemberPortfolioPublicationReader,type PortfolioPageCursor} from "../src/modules/piner-post/application/member-portfolio-publication-reader";
const id=(n:number)=>"018f0000-0000-7000-8000-"+String(n).padStart(12,"0");
const scope={programKey:"AFTERSCHOOL" as const,studentId:id(1),personId:id(2)};
const instant=(n:number)=>"2026-11-26T12:00:"+String(n).padStart(2,"0")+".000Z";
const row=(n:number,time=instant(n))=>({post_id:id(n),subject_person_id:id(2),student_id:id(1),center_id:id(99),program_key:"AFTERSCHOOL",submitted_version:7,editorial_version:8,caption:"Synthetic",occurred_at:time,media_order_json:JSON.stringify([id(n+20)]),position:1,source_position:1,attachment_id:id(n+20),attachment_version:2,media_asset_id:id(n+40),source_attachment_id:id(n+20),source_attachment_version:2,source_asset_id:id(n+40)});
type Row=ReturnType<typeof row>;
const key=(r:Row)=>({post_id:r.post_id,occurred_at:r.occurred_at,editorial_version:r.editorial_version});
const cursor=(r:Row):PortfolioPageCursor=>({postId:r.post_id,occurredAt:r.occurred_at,editorialVersion:r.editorial_version});
const a=row(6),b=row(5),c=row(4);
function harness(before=[a,b,c],after=before,anchors=[a,b,c]){
 let page=0;
 const calls:{sql:string;args:unknown[]}[]=[];
 const prepare=vi.fn((sql:string)=>({bind:(...args:unknown[])=>{
  calls.push({sql,args});
  return {first:()=>Promise.resolve(anchors.find(r=>r.post_id===args[3]&&r.occurred_at===args[4]&&r.editorial_version===args[5])??null),
   all:()=>Promise.resolve({results:sql.startsWith("SELECT post_id")?(++page===1?before:after).map(key):(page===1?before:after).filter(r=>r.post_id===args[0])})};
 }}));
 return {reader:new MemberPortfolioPublicationReader({prepare} as unknown as D1Database),calls,prepare};
}
describe("PAP-2388 bounded private publication list",()=>{
 it("returns stable safe rows and a scoped cursor, without a Center entitlement",async()=>{
  const h=harness(),auth=vi.fn(()=>Promise.resolve(scope));
  const result=await h.reader.listAfterschool(auth,2);
  expect(result).toEqual({items:[a,b].map(r=>({postId:r.post_id,editorialVersion:8,caption:"Synthetic",occurredAt:r.occurred_at,media:[{attachmentId:r.attachment_id,position:1}]})),nextCursor:cursor(b)});
  expect(auth).toHaveBeenCalledTimes(2);
  expect(h.calls[0]?.args).toEqual([id(2),id(1),"AFTERSCHOOL",3]);
  expect(h.calls[0]?.sql).toContain("ORDER BY occurred_at DESC,post_id DESC LIMIT ?");
  expect(h.calls[0]?.sql).not.toContain("center_id");
 });
 it("supports a current exact scoped cursor and ends the final page",async()=>{
  const h=harness([c],[c]);
  expect(await h.reader.listAfterschool(()=>Promise.resolve(scope),2,cursor(b))).toMatchObject({items:[{postId:c.post_id}],nextCursor:null});
  expect(h.calls[0]?.args).toEqual([id(2),id(1),"AFTERSCHOOL",b.post_id,b.occurred_at,8]);
  expect(h.calls[1]?.args).toEqual([id(2),id(1),"AFTERSCHOOL",b.occurred_at,b.occurred_at,b.post_id,3]);
 });
 it("fails closed on stale or foreign cursor and invalid limit",async()=>{
  const h=harness();
  for(const bad of [{...cursor(b),postId:id(9)},{...cursor(b),editorialVersion:9}])expect(await h.reader.listAfterschool(()=>Promise.resolve(scope),2,bad)).toBeNull();
  const malformed=harness();
  expect(await malformed.reader.listAfterschool(()=>Promise.resolve(scope),11)).toBeNull();
  expect(await malformed.reader.listAfterschool(()=>Promise.resolve(scope),2,{...cursor(b),occurredAt:"bad"})).toBeNull();
  expect(malformed.prepare).not.toHaveBeenCalled();
 });
 it("denies revoked or changed Person scope before returning list",async()=>{
  for(const next of [null,{...scope,personId:id(9)},{...scope,studentId:id(9)}]){
   const h=harness(),auth=vi.fn().mockResolvedValueOnce(scope).mockResolvedValueOnce(next);
   expect(await h.reader.listAfterschool(auth,2)).toBeNull();
  }
 });
 it("denies Hide, republish, changed immutable media or malformed ordering",async()=>{
  for(const h of [harness([a,b,c],[b,c]),harness([a,b,c],[{...a,editorial_version:9},b,c]),harness([a,b,c],[{...a,source_asset_id:id(9)},b,c]),harness([b,a,c]),harness([a,a,c])])
   expect(await h.reader.listAfterschool(()=>Promise.resolve(scope),2)).toBeNull();
 });
 it("uses post ID tie break and supports stable empty pages",async()=>{
  const tied=row(5,a.occurred_at),h=harness([a,tied,c]);
  expect(await h.reader.listAfterschool(()=>Promise.resolve(scope),2)).toMatchObject({items:[{postId:a.post_id},{postId:tied.post_id}]});
  expect(await harness([],[]).reader.listAfterschool(()=>Promise.resolve(scope),2)).toEqual({items:[],nextCursor:null});
 });
 it("lists MyTime own Person with null Student and historical Center",async()=>{
  const self={programKey:"MYTIME" as const,personId:id(2)};
  const m=[a,b,c].map(r=>({...r,student_id:null,program_key:"MYTIME",center_id:id(98)}));
  const h=harness(m as unknown as typeof a[],m as unknown as typeof a[]);
  expect(await h.reader.listMyTime(()=>Promise.resolve(self),2)).toMatchObject({items:[{postId:a.post_id},{postId:b.post_id}],nextCursor:cursor(b)});
  expect(h.calls[0]?.args).toEqual([id(2),null,"MYTIME",3]);
  expect(h.calls[0]?.sql).toContain("student_id IS ?");
  expect(h.calls[0]?.sql).not.toContain("center_id");
  const wrong=harness(m as unknown as typeof a[],m as unknown as typeof a[]);
  expect(await wrong.reader.listMyTime(()=>Promise.resolve({...self,personId:id(9)}),2)).toBeNull();
 });
});
