import {describe, expect, it, vi} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {LearnerLifecycleReadService} from "../src/modules/membership/application/learner-lifecycle-read-service";

const runningClassId=createCanonicalId<"running_class">();
const pathProgramId=createCanonicalId<"path_program">();
const subscriptionId=createCanonicalId<"subscription">();
const studentProfileId=createCanonicalId<"student_profile">();
const id1=createCanonicalId<"enrollment">();
const id2=createCanonicalId<"enrollment">();
const id3=createCanonicalId<"enrollment">();
const row=(id:string,from:string,until:string|null)=>({
  id,running_class_id:runningClassId,subscription_id:subscriptionId,
  student_profile_id:studentProfileId,student_display_name:"Học viên mẫu",
  effective_from_local_date:from,effective_until_exclusive_local_date:until,
});

function fixture(results: ReturnType<typeof row>[]) {
  const all=vi.fn(()=>Promise.resolve({results}));
  const bind=vi.fn((...args:unknown[])=>{expect(args.length).toBeGreaterThan(0);return {all};});
  const prepare=vi.fn((sql:string)=>{expect(sql).toContain("enrollments");return {bind};});
  const service=new LearnerLifecycleReadService({prepare} as unknown as D1Database);
  return {service,prepare,bind};
}

describe("PAP-1039 Running Class learner Enrollment read",()=>{
  it("uses a single bounded class+path query with stable descending cursor and truthful dates",async()=>{
    const {service,prepare,bind}=fixture([
      row(id1,"2026-10-25",null),
      row(id2,"2026-10-20","2026-10-25"),
      row(id3,"2026-10-05","2026-10-20"),
    ]);
    const page=await service.runningClassEnrollments({runningClassId,pathProgramId,limit:2});
    expect(page.items).toHaveLength(2);
    expect(page.items[0]).toMatchObject({id:id1,studentProfileId,subscriptionId,studentDisplayName:"Học viên mẫu",effectiveUntilExclusiveLocalDate:null});
    expect(page.items[1]).toMatchObject({id:id2,effectiveUntilExclusiveLocalDate:"2026-10-25"});
    expect(page.nextCursor).toEqual({effectiveFromLocalDate:"2026-10-20",id:id2});
    expect(prepare).toHaveBeenCalledTimes(1);
    const sql=String(prepare.mock.calls[0]?.[0]);
    expect(sql).toContain("e.running_class_id=? AND s.path_program_id=?");
    expect(sql).toContain("JOIN subscriptions s ON s.id=e.subscription_id");
    expect(sql).toContain("JOIN student_profiles sp ON sp.id=s.student_profile_id");
    expect(sql).toContain("ORDER BY e.effective_from_local_date DESC,e.id DESC LIMIT ?");
    expect(bind).toHaveBeenCalledWith(runningClassId,pathProgramId,null,null,null,null,3);
  });

  it("completes empty and final pages without inventing student identity or dates",async()=>{
    const empty=await fixture([]).service.runningClassEnrollments({runningClassId,pathProgramId});
    expect(empty).toEqual({items:[],limit:50,nextCursor:null});
    const one=await fixture([row(id1,"2026-10-05",null)]).service.runningClassEnrollments({
      runningClassId,pathProgramId,limit:2,beforeFrom:"2026-10-20",beforeId:id2
    });
    expect(one.items).toHaveLength(1);
    expect(one.nextCursor).toBeNull();
  });

  it("rejects incomplete, invalid, and oversized cursor and paging inputs",async()=>{
    const {service}=fixture([]);
    await expect(service.runningClassEnrollments({runningClassId,pathProgramId,limit:101})).rejects.toMatchObject({httpStatus:400});
    await expect(service.runningClassEnrollments({runningClassId,pathProgramId,limit:0})).rejects.toMatchObject({httpStatus:400});
    await expect(service.runningClassEnrollments({runningClassId,pathProgramId,beforeFrom:"2026-10-20"})).rejects.toMatchObject({httpStatus:400});
    await expect(service.runningClassEnrollments({runningClassId,pathProgramId,beforeId:id1})).rejects.toMatchObject({httpStatus:400});
    await expect(service.runningClassEnrollments({runningClassId,pathProgramId,beforeFrom:"20/10/2026",beforeId:id1})).rejects.toMatchObject({httpStatus:400});
  });
});
