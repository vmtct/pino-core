import { describe,expect,it } from "vitest";
import { assertGlobalTermForHo } from "../src/modules/operating-cycle/application/global-term-week-guard";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import type { Term } from "../src/modules/operating-cycle/domain/operating-cycle";

describe("PAP-1197/PAP-1198 HO Global TermWeek create parent validation", () => {
  const globalId=createCanonicalId<"term">();
  const centerId=createCanonicalId<"term">();
  const anchor=createCanonicalId<"center">();
  const makeTerm=(id:Term["id"],scopeType:"GLOBAL" | "CENTER"):Term=>({
    id,scopeType,centerId:anchor,code:"2026",
    displayName:"Term 2026",startDate:"2026-11-01",endDate:"2026-12-31",
    createdAt:"2026-10-30T00:00:00.000Z",updatedAt:"2026-10-30T00:00:00.000Z",
  });
  const terms=[makeTerm(globalId,"GLOBAL"),makeTerm(centerId,"CENTER")];
  it("accepts only existing GLOBAL parent regardless of legacy Center anchor",()=>{
    expect(()=>assertGlobalTermForHo(terms,globalId)).not.toThrow();
  });
  it("rejects Center Term and unknown Term without leaking Center ownership",()=>{
    for(const id of [centerId,createCanonicalId<"term">()]) {
      expect(()=>assertGlobalTermForHo(terms,id)).toThrowError(
        expect.objectContaining({httpStatus:404}),
      );
    }
  });
  it("rejects a spoofed GLOBAL id that is not among authoritative global Terms",()=>{
    expect(()=>assertGlobalTermForHo([makeTerm(centerId,"CENTER")],globalId))
      .toThrowError(expect.objectContaining({httpStatus:404}));
  });
});
