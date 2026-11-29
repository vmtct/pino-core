import {describe,it,expect} from "vitest";
import {parsePrivatePortfolioRoute} from "../src/transport/member/private-portfolio-rpc-route";
const parse=(path:string)=>parsePrivatePortfolioRoute(new URL("https://core.test"+path));
const base="/private/afterschool/portfolio/";
describe("PAP-2432 exact private portfolio route grammar",()=>{
 it("maps list, detail, media and complete cursor",()=>{
  expect(parse(base+"list?program=MYTIME&limit=10")).toEqual({selection:{programKey:"MYTIME"},operation:{kind:"list",limit:10,cursor:null}});
  expect(parse(base+"detail?program=AFTERSCHOOL&studentId=s&postId=p")).toEqual({selection:{programKey:"AFTERSCHOOL",studentId:"s"},operation:{kind:"detail",postId:"p"}});
  expect(parse(base+"media?program=MYTIME&postId=p&attachmentId=a&editorialVersion=8")).toEqual({selection:{programKey:"MYTIME"},operation:{kind:"media",postId:"p",attachmentId:"a",editorialVersion:8}});
  expect(parse(base+"list?program=MYTIME&limit=2&cursorPostId=p&cursorOccurredAt=2026-11-28T00%3A00%3A00.000Z&cursorEditorialVersion=8")).toMatchObject({operation:{cursor:{postId:"p",occurredAt:"2026-11-28T00:00:00.000Z",editorialVersion:8}}});
 });
 it("does not recognize public or nonexact paths",()=>{
  for(const path of ["/v1/member/portfolio/list",base+"list/",base+"list%2f",base+"other"])expect(parse(path)).toBeNull();
 });
 it("rejects missing, foreign, duplicate and partial cursor fields",()=>{
  for(const query of ["program=MYTIME&limit=10&studentId=s","program=MYTIME&limit=10&personId=p","program=MYTIME&limit=10&centerId=c","program=MYTIME&limit=10&limit=1","program=AFTERSCHOOL&limit=10","program=MYTIME&limit=10&cursorPostId=p","program=MYTIME&limit=10&extra=x"])expect(parse(base+"list?"+query)).toBe(false);
 });
 it("does not coerce noncanonical integers",()=>{
  for(const value of ["01","1.5","1e1","-1","0","%201"])expect(parse(base+"list?program=MYTIME&limit="+value)).toMatchObject({operation:{limit:NaN}});
 });
});
