import { expect, it } from "vitest";
import { receptionConfirmation } from "../src/modules/acquisition/application/reception-confirmation";

const match={actorId:"staff",assignmentId:"shift",centerId:"center",leadId:"lead",version:1,normalizedPhone:"0901234567"};
const secret="local-test-only-".repeat(3);

it("PAP-2958 binds a masked lookup to one staff shift and the same Lead revision",async()=>{
  const proof=receptionConfirmation(secret,()=>1000);
  const token=await proof.issue(match);
  expect(token.length).toBe(69);
  expect(await proof.verify(match,token)).toBe(true);
  for(const patch of [{actorId:"other"},{assignmentId:"next"},{centerId:"another"},
    {leadId:"different"},{version:2},{normalizedPhone:"0901234568"}]){
    expect(await proof.verify({...match,...patch},token)).toBe(false);
  }
});

it("PAP-2958 expires confirmation after five minutes and rejects malformed input",async()=>{
  let now=1000;
  const proof=receptionConfirmation(secret,()=>now);
  const token=await proof.issue(match);
  expect(await proof.verify(match,undefined)).toBe(false);
  expect(await proof.verify(match,token+"0")).toBe(false);
  now=999;
  expect(await proof.verify(match,token)).toBe(false);
  now=300999;
  expect(await proof.verify(match,token)).toBe(true);
  now++;
  expect(await proof.verify(match,token)).toBe(false);
});
