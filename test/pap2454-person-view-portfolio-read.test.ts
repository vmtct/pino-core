import {describe,it,expect,vi} from "vitest";
import {createPersonViewPortfolioRead} from "../src/transport/support/person-view-portfolio-read";
import type {PersonViewSessionControl} from "../src/modules/access-control/application/person-view-session-control";
import type {MemberPortfolioPublicationReader} from "../src/modules/piner-post/application/member-portfolio-publication-reader";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
type Authority=Awaited<ReturnType<PersonViewSessionControl["requireRead"]>>;
const id=<T extends string>(n:number)=>parseCanonicalId<T>("018f0000-0000-7000-8000-"+String(n).padStart(12,"0"));
const at="2026-11-29T06:30:00.000Z";
const base={sessionId:id<"person_view_session">(1),actorUserId:id<"access_user">(2),expiresAt:at};
const student=id<"student_profile">(3),person=id<"person">(4);
const afterschool:Authority={...base,target:{selection:{personId:person,actorId:student,actorKind:"STUDENT",surface:"PINER",program:"AFTERSCHOOL",studentId:student},readScope:{kind:"PINER_PRIVATE_PORTFOLIO",program:"AFTERSCHOOL",subjectPersonId:person,studentId:student},subjectAccessUserId:null}};
const mytime:Authority={...base,target:{selection:{personId:person,actorId:id<"mytime_guest">(5),actorKind:"GUEST",surface:"PINER",program:"MYTIME",studentId:null},readScope:{kind:"PINER_PRIVATE_PORTFOLIO",program:"MYTIME",subjectPersonId:person,studentId:null},subjectAccessUserId:null}};
const item={postId:id<"piner_post">(6),editorialVersion:8,caption:"Synthetic",occurredAt:at,media:[]};
const list={kind:"list",limit:10,cursor:null};
function harness(authority:Authority=afterschool){
  const requireCurrent=vi.fn<()=>Promise<Authority>>().mockResolvedValue(authority);
  const seen:unknown[]=[];
  const listAfterschool=vi.fn<MemberPortfolioPublicationReader["listAfterschool"]>().mockImplementation(async(load)=>{
    const a=await load(),b=await load();seen.push(a,b);return a&&b?{items:[item],nextCursor:null}:null;
  });
  const listMyTime=vi.fn<MemberPortfolioPublicationReader["listMyTime"]>().mockImplementation(async(load)=>{
    const a=await load(),b=await load();seen.push(a,b);return a&&b?{items:[item],nextCursor:null}:null;
  });
  const read=vi.fn<MemberPortfolioPublicationReader["read"]>().mockImplementation(async(_id,load)=>await load()&&await load()?item:null);
  const readMedia=vi.fn<MemberPortfolioPublicationReader["readMedia"]>().mockImplementation(async(_r,load)=>await load()&&await load()?{bytes:new Uint8Array([1,2]).buffer,mimeType:"image/png"}:null);
  const storage={readPinned:vi.fn()};
  return {requireCurrent,seen,listAfterschool,listMyTime,read,readMedia,execute:createPersonViewPortfolioRead(requireCurrent,{listAfterschool,listMyTime,read,readMedia},storage,"synthetic-private")};
}
describe("PAP-2454 unmounted support-only portfolio adapter",()=>{
  it("uses exact canonical scope and rechecks after reader returns",async()=>{
    const h=harness(),res=await h.execute("GET",list);
    expect(res.status).toBe(200);expect(await res.json()).toEqual({data:{items:[item],nextCursor:null}});
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(h.requireCurrent).toHaveBeenCalledTimes(4);
    expect(h.seen).toEqual(Array(2).fill({programKey:"AFTERSCHOOL",studentId:student,personId:person}));
    expect(h.listMyTime).not.toHaveBeenCalled();
  });
  it("uses exact MyTime own Person and existing detail/media reader",async()=>{
    const h=harness(mytime);expect((await h.execute("GET",list)).status).toBe(200);
    expect(h.seen).toEqual(Array(2).fill({programKey:"MYTIME",personId:person}));
    expect(h.listAfterschool).not.toHaveBeenCalled();
    expect((await h.execute("GET",{kind:"detail",postId:item.postId})).status).toBe(200);
    const media=await h.execute("GET",{kind:"media",postId:item.postId,attachmentId:id(7),editorialVersion:8});
    expect(media.status).toBe(200);expect(media.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await media.arrayBuffer())).toEqual(new Uint8Array([1,2]));
  });
  it("keeps a guardian linked learner distinct from the same parent's own MyTime scope",async()=>{
    const parentPerson=id<"person">(10),parentActor=id<"parent_user">(11);
    const linked:Authority={...base,target:{
      selection:{personId:parentPerson,actorId:parentActor,actorKind:"PARENT",surface:"PINER",program:"AFTERSCHOOL",studentId:student},
      readScope:{kind:"PINER_PRIVATE_PORTFOLIO",program:"AFTERSCHOOL",subjectPersonId:person,studentId:student},subjectAccessUserId:null}};
    const own:Authority={...base,target:{
      selection:{personId:parentPerson,actorId:parentActor,actorKind:"PARENT",surface:"PINER",program:"MYTIME",studentId:null},
      readScope:{kind:"PINER_PRIVATE_PORTFOLIO",program:"MYTIME",subjectPersonId:parentPerson,studentId:null},subjectAccessUserId:null}};
    const a=harness(linked),b=harness(own);
    expect((await a.execute("GET",list)).status).toBe(200);
    expect(a.seen).toEqual(Array(2).fill({programKey:"AFTERSCHOOL",studentId:student,personId:person}));
    expect(a.listMyTime).not.toHaveBeenCalled();
    expect((await b.execute("GET",list)).status).toBe(200);
    expect(b.seen).toEqual(Array(2).fill({programKey:"MYTIME",personId:parentPerson}));
    expect(b.listAfterschool).not.toHaveBeenCalled();
    const bad:Authority={...own,target:{...own.target,readScope:{kind:"PINER_PRIVATE_PORTFOLIO",program:"MYTIME",subjectPersonId:person,studentId:null}}};
    const denied=harness(bad);
    expect((await denied.execute("GET",list)).status).toBe(403);
    expect(denied.listMyTime).not.toHaveBeenCalled();
    expect(denied.listAfterschool).not.toHaveBeenCalled();
  });
  it("withholds detail and media when authority changes after the reader returns",async()=>{
    const operations=[{kind:"detail",postId:item.postId},{kind:"media",postId:item.postId,attachmentId:id(7),editorialVersion:8}];
    for(const op of operations){
      const h=harness(mytime);
      h.requireCurrent.mockResolvedValueOnce(mytime).mockResolvedValueOnce(mytime).mockResolvedValueOnce(mytime).mockResolvedValue(afterschool);
      const response=await h.execute("GET",op);
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({error:{message:"Portfolio unavailable"}});
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(h.requireCurrent).toHaveBeenCalledTimes(4);
      if(op.kind==="detail")expect(h.read).toHaveBeenCalledTimes(1);
      else expect(h.readMedia).toHaveBeenCalledTimes(1);
    }
  });
  it("rejects unsupported method/operation and caller target or cursor overrides",async()=>{
    const h=harness();expect((await h.execute("POST",list)).status).toBe(405);
    expect(h.requireCurrent).not.toHaveBeenCalled();
    for(const op of [{...list,personId:person},{...list,programKey:"MYTIME"},{...list,studentId:student},{...list,limit:11},{kind:"export"},{kind:"detail",postId:item.postId,centerId:id(8)},{kind:"media",postId:item.postId,attachmentId:id(7),editorialVersion:1}]){
      expect((await h.execute("GET",op)).status).toBe(400);
    }
    expect(h.listAfterschool).not.toHaveBeenCalled();expect(h.read).not.toHaveBeenCalled();expect(h.readMedia).not.toHaveBeenCalled();
  });
  it("denies changed or revoked authority before returning data",async()=>{
    for(const changed of [{...afterschool,sessionId:id<"person_view_session">(9)},{...afterschool,actorUserId:id<"access_user">(9)},mytime]){
      const h=harness();h.requireCurrent.mockResolvedValueOnce(afterschool).mockResolvedValue(changed);
      expect((await h.execute("GET",list)).status).toBe(404);
    }
    const revoked=harness();revoked.requireCurrent.mockResolvedValueOnce(afterschool).mockRejectedValue(new Error("revoked private context"));
    const res=await revoked.execute("GET",list);expect(res.status).toBe(403);expect(await res.json()).toEqual({error:{message:"Support read denied"}});
    const late=harness();late.requireCurrent.mockResolvedValueOnce(afterschool).mockResolvedValueOnce(afterschool).mockResolvedValueOnce(afterschool).mockResolvedValue(mytime);
    expect((await late.execute("GET",list)).status).toBe(404);
  });
});
