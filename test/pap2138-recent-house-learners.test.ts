import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {PinoriaHouseService} from "../src/modules/pinoria/application/pinoria-house-service";
import {StudentVisitService} from "../src/modules/participation/application/student-visit-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
const db=env.DB,at="2026-11-01T00:00:00.000Z",ctx=createRequestContext("development");
type Student=CanonicalId<"student_profile">;type Center=CanonicalId<"center">;
const stamp=(day:number,hour=0)=>new Date(Date.UTC(2026,10,day,hour)).toISOString();
describe("PAP-2138 distinct recent House learners",()=>{
 it("latest three, stable ties, openVisit, no other Center or inactive/no-history, fewer and empty",async()=>{
  const A=createCanonicalId<"center">(),B=createCanonicalId<"center">(),C=createCanonicalId<"center">(),actor=createCanonicalId<"access_user">();
  const ids=Array.from({length:7},()=>createCanonicalId<"student_profile">());
  await db.batch([
   ...[A,B,C].map(id=>db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Recent QA','Asia/Ho_Chi_Minh','active',?,?)").bind(id,"recent-"+id,at,at)),
   db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,at,at),
   ...ids.map((id,i)=>db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?, ?,2019,'YEAR_ONLY','ACTIVE',?,?,1)").bind(id,"Recent QA "+i,at,at)),
  ]);
  const visit=new StudentVisitService(db,()=>new Date(stamp(18)));
  async function record(studentProfileId:Student,centerId:Center,day:number,close=true){
    const v=await visit.checkInStudent(ctx,{studentProfileId,centerId,checkedInAt:stamp(day),recordedByUserId:actor,reason:"QA"});
    if(close)await visit.checkOutStudent(ctx,{studentProfileId,centerId,checkedOutAt:stamp(day,1),checkedOutByUserId:actor,expectedVersion:v.version,reason:"QA"});
    return v;
  }
  const house=new PinoriaHouseService(db);
  expect(await house.recentLearners(A)).toEqual([]);
  await record(ids[0]!,A,1);await record(ids[0]!,A,6);
  const opened=await record(ids[1]!,A,7,false);
  await record(ids[2]!,A,6);await record(ids[3]!,A,3);
  await record(ids[4]!,B,17);
  await record(ids[5]!,A,16);
  await db.prepare("UPDATE student_profiles SET status='INACTIVE' WHERE id=?").bind(ids[5]).run();
  const result=await house.recentLearners(A);
  const tie=[ids[0]!,ids[2]!].sort();
  expect(result.map(x=>x.studentProfileId)).toEqual([ids[1],...tie]);
  expect(result[0]?.openVisit).toEqual({id:opened.id,checkedInAt:opened.checkedInAt,version:opened.version});
  expect(result.slice(1).every(x=>x.openVisit===null)).toBe(true);
  expect(result.every(x=>x.hasCharacter===false)).toBe(true);
  expect((await house.recentLearners(B)).map(x=>x.studentProfileId)).toEqual([ids[4]]);
  expect(await house.recentLearners(C)).toEqual([]);
  await visit.checkOutStudent(ctx,{studentProfileId:ids[1]!,centerId:A,checkedOutAt:stamp(7,1),checkedOutByUserId:actor,expectedVersion:opened.version,reason:"QA"});
  await record(ids[3]!,A,18,false);
  expect((await house.recentLearners(A)).map(x=>x.studentProfileId)).toEqual([ids[3],ids[1],tie[0]]);
  expect((await house.recentLearners(A))[1]?.openVisit).toBeNull();
 });
});