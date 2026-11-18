import {test} from "node:test";
import assert from "node:assert/strict";
import {openingReviewAccountRecorded} from "../src/modules/delivery/application/opening-review-attribution";
const id="00000000-0000-7000-8000-000000000092";
void test("PAP-2121 records account-only review without exposing identity or role",()=>{
 const result=openingReviewAccountRecorded({kind:"REVIEW",actor_staff_id:null,actor_user_id:id});
 assert.deepEqual(result,{reviewAccountRecorded:true});
 assert.equal(JSON.stringify(result).includes(id),false);
});
void test("PAP-2121 refuses to infer actor from absent, malformed, linked or non-review evidence",()=>{
 for(const event of [
  {kind:"REVIEW",actor_staff_id:null,actor_user_id:null},
  {kind:"REVIEW",actor_staff_id:null,actor_user_id:"not-an-id"},
  {kind:"REVIEW",actor_staff_id:id,actor_user_id:id},
  {kind:"SUBMISSION",actor_staff_id:null,actor_user_id:id},
  {kind:"REVIEW",actor_staff_id:undefined,actor_user_id:id},
 ])assert.deepEqual(openingReviewAccountRecorded(event),{});
});
