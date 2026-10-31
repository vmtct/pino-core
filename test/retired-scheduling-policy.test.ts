import { describe, expect, it } from "vitest";
import { isRetiredSchedulingPolicy, mayAccessSchedulingPolicyRoute } from "../src/modules/workforce/domain/retired-scheduling-policy";

describe("PAP-1197 retire ONLY scheduling Policy Center gates", () => {
  const schedulingKeys = ["AVAILABILITY_WINDOW_V1","PLANNING_WINDOW_V1","AVAILABILITY_ELIGIBILITY"];
  for (const key of schedulingKeys) {
    const definition = {domain:"workforce",key};
    it(key+" preserves stream history, rejects draft/publish and effective resolver",() => {
      expect(isRetiredSchedulingPolicy(definition)).toBe(true);
      expect(mayAccessSchedulingPolicyRoute(definition,"GET","stream")).toBe(true);
      for(const [method,tail] of [["GET","effective"],["GET",""],["POST","versions"],
        ["POST","versions/test/publish"],["DELETE","stream"]]) {
        expect(mayAccessSchedulingPolicyRoute(definition,method!,tail!)).toBe(false);
      }
    });
  }
  it("does not retire Timekeeping eligibility or unrelated domain policies",()=>{
    for(const definition of [
      {domain:"workforce",key:"TIMEKEEPING_ELIGIBILITY"},
      {domain:"learning",key:"AVAILABILITY_WINDOW_V1"},
      {domain:"open_studio",key:"CANCELLATION_POLICY"},
    ]) {
      expect(isRetiredSchedulingPolicy(definition)).toBe(false);
      expect(mayAccessSchedulingPolicyRoute(definition,"POST","versions")).toBe(true);
    }
  });
});
