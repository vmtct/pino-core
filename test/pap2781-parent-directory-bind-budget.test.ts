import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { ParentDirectoryReadService } from "../src/modules/identity/application/parent-directory-read-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

describe("PAP-2781 Parent Directory real migrated D1 bind budget", () => {
  it("preserves 95/96/100-row pages, complete pagination and exact authorized Center scope", async () => {
    const db = env.DB;
    const at = "2026-12-14T00:00:00.000Z";
    const context = createRequestContext("development");
    const qa = createCanonicalId<"center">(), other = createCanonicalId<"center">();
    const extra = Array.from({length:22}, () => createCanonicalId<"center">());
    const scopedCenters = [qa, other, ...extra];
    await db.batch(scopedCenters.map((id,index) => db.prepare(
      "INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)"
    ).bind(id,"pap2781-"+id.slice(-12), index===0?"PAP2781 QA":index===1?"PAP2781 Other":"PAP2781 Extra "+index,at,at)));

    const service = new ParentUserService(db, () => new Date(at));
    const email = (i:number) => "pap2781-"+String(i).padStart(3,"0")+"@example.invalid";
    const ids: string[] = [];
    for (let i=0;i<106;i++) {
      const key = ("2781"+i.toString(16).padStart(4,"0")).padEnd(64,"a");
      const result = await service.createStandalone(context, {
        displayName: i<105 ? "PAP2781 QA "+String(i).padStart(3,"0") : "PAP2781 Other Parent",
        contacts: [{identifierType:"EMAIL",value:email(i),isPrimary:true}],
        initiatedForCenterId:i<105?qa:other,idempotencyKeyHash:key,
        requestFingerprint:("2781"+i.toString(16).padStart(4,"0")).padEnd(64,"b"),
      });
      expect(result.version).toBe(1);
      ids.push(result.parentUserId);
    }
    // A direct parent + current guardian in QA must not show a second Center
    // in a QA-only read; the broader authorized scope may show both.
    for (const center of [qa,other]) {
      const student = await new StudentProfileService(db).create(context,{
        displayName:"PAP2781 synthetic learner",birthYear:2018,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY",
      });
      await new GuardianRelationshipService(db).create(context,{
        studentId:student.id,parentUserId:ids[0]! as Parameters<GuardianRelationshipService["create"]>[1]["parentUserId"],
        relationshipType:"PARENT",isPrimaryGuardian:true,effectiveFrom:"2026-12-01T00:00:00.000Z",
      });
      await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'FOUNDER_LEGACY',?,?)")
        .bind(student.id,center,"PAP-2781-local-fixture",at).run();
    }

    const bindingCounts:number[]=[];
    // Local D1 executes real migrated SQL. Emulate the hosted D1 parameter
    // limit explicitly so this fails on the previous implementation as well.
    const guarded = {
      prepare(query:string) {
        const statement = db.prepare(query);
        return {bind(...args:unknown[]) {
          bindingCounts.push(args.length);
          if(args.length>100)throw Error("D1 bind ceiling exceeded: "+args.length);
          return statement.bind(...args);
        }};
      }
    } as unknown as D1Database;
    const reader = new ParentDirectoryReadService(guarded);
    for (const limit of [95,96,100]) {
      const page = await reader.directory({centerIds:[qa],contactDisplayCenterId:qa,limit,offset:0,now:at});
      expect(page).toMatchObject({total:105,limit,offset:0});
      expect(page.items.map(x=>x.id)).toEqual(ids.slice(0,limit));
      expect(page.items[0]).toMatchObject({linkedStudentCount:1,centers:["PAP2781 QA"]});
      expect(page.items.every((x,i)=>x.contactDisplay?.value===email(i)&&x.centers.length===1&&x.centers[0]==="PAP2781 QA")).toBe(true);
      expect(page.items.slice(1).every(x=>x.linkedStudentCount===0)).toBe(true);
    }
    const tail = await reader.directory({centerIds:[qa],contactDisplayCenterId:qa,limit:100,offset:100,now:at});
    expect(tail.total).toBe(105);
    expect(tail.items.map(x=>x.id)).toEqual(ids.slice(100,105));
    const broad = await reader.directory({centerIds:scopedCenters,contactDisplayCenterId:qa,limit:100,now:at});
    const broadTail = await reader.directory({centerIds:scopedCenters,contactDisplayCenterId:qa,limit:100,offset:100,now:at});
    expect(broad.total).toBe(106);
    const all=[...broad.items,...broadTail.items];
    expect(new Set(all.map(x=>x.id))).toEqual(new Set(ids));
    expect(all.every(x=>x.contactDisplay===undefined)).toBe(true);
    expect(all.find(x=>x.id===ids[0])).toMatchObject({linkedStudentCount:2});
    expect([...all.find(x=>x.id===ids[0])!.centers].sort()).toEqual(["PAP2781 Other","PAP2781 QA"]);
    const otherOnly=await reader.directory({centerIds:[other],contactDisplayCenterId:other,limit:100,now:at});
    expect(new Set(otherOnly.items.map(x=>x.id))).toEqual(new Set([ids[0],ids[105]]));
    expect(otherOnly.items.every(x=>x.centers.length===1&&x.centers[0]==="PAP2781 Other")).toBe(true);
    expect((await reader.directory({centerIds:[],now:at})).items).toEqual([]);
    expect((await reader.directory({now:at,contactDisplayCenterId:qa})).items.every(x=>x.contactDisplay===undefined)).toBe(true);
    expect(Math.max(...bindingCounts)).toBeLessThanOrEqual(100);
  }, 120000);
});
