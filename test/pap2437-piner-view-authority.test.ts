import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { createPersonViewPinerAuthority } from "../src/app/person-view-piner-authority";
import { createPersonViewTeamAuthority } from "../src/app/person-view-team-authority";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { PersonViewEligibilityService } from "../src/modules/access-control/application/person-view-eligibility";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { createCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";
import { canonicalParentFixtureStatements, canonicalStudentFixtureStatements } from "./helpers/canonical-person-actor-fixtures";

const db=env.DB;
const context=()=>createRequestContext("development");
const at="2026-11-29T02:00:00.000Z";
const end="2026-11-29T02:15:00.000Z";

describe("PAP-2437 actual canonical Piner portfolio VIEW eligibility (unmounted)",()=>{
  it("proves Student, Parent and Guest scope without normal member credentials; revocation and mismatch deny",async()=>{
    const access=new AccessService(db);
    const boot=await ensureFounderBootstrap(db,context(),"pap2437-piner-founder@pino.invalid");
    await ensurePermissionRegistry(db,context());
    const founder=await access.validatePrincipal({userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail});
    const centerId=createCanonicalId<"center">();
    const studentId=createCanonicalId<"student_profile">(), parentId=createCanonicalId<"parent_user">();
    const parent=canonicalParentFixtureStatements(db,{parentUserId:parentId,fullName:"Synthetic Parent",createdAt:at});
    const student=canonicalStudentFixtureStatements(db,{studentProfileId:studentId,fullName:"Synthetic Student",birthYear:2017,birthPrecision:"YEAR_ONLY",createdAt:at});
    await db.batch([
      db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(centerId,"pap2437-piner-"+centerId.slice(-8),"Synthetic Center",at,at),
      ...parent.statements,...student.statements,
      db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'FOUNDER_LEGACY',?,?,NULL,1)").bind(studentId,centerId,"pap2437-piner-"+studentId,at),
    ]);
    await new GuardianRelationshipService(db,()=>new Date(at)).create(context(),{studentId,parentUserId:parentId,relationshipType:"GUARDIAN",isPrimaryGuardian:false,effectiveFrom:at,effectiveUntilExclusive:end});
    const guestResult=await executeBoAccessAsPrincipal(env,{method:"POST",path:"identity/mytime-guests?centerId="+centerId,body:{category:"ADULT",name:"Synthetic Guest",gender:"FEMALE",phone:"0900000097"},idempotencyKey:"pap2437-guest-"+centerId},founder);
    expect(guestResult.status).toBe(201);
    const guest=(guestResult.body as {data:{guest:{id:string;personId:string;version:number}}}).data.guest;
    const guestPersonId=parseCanonicalId<"person">(guest.personId);
    const guestId=parseCanonicalId<"mytime_guest">(guest.id);
    for(const personId of [parent.personId,student.personId,guestPersonId]){
      const row=await db.prepare("SELECT version FROM persons WHERE id=?").bind(personId).first<{version:number}>();
      expect(row).not.toBeNull();
      await db.prepare("INSERT INTO person_piner_accounts(person_id,status,created_center_id,person_version_at_creation,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,?,?,1)").bind(personId,centerId,row!.version,at,at).run();
    }
    let now=at;
    const service=new PersonViewEligibilityService(access,createPersonViewTeamAuthority(db),createPersonViewPinerAuthority(db),()=>new Date(now));
    const studentTarget={personId:student.personId,actorId:studentId,actorKind:"STUDENT",surface:"PINER",program:"AFTERSCHOOL",studentId};
    const parentTarget={personId:parent.personId,actorId:parentId,actorKind:"PARENT",surface:"PINER",program:"AFTERSCHOOL",studentId};
    const guestTarget={personId:guestPersonId,actorId:guestId,actorKind:"GUEST",surface:"PINER",program:"MYTIME",studentId:null};
    for(const target of [studentTarget,parentTarget]){
      await expect(service.requireEligible(founder,target)).resolves.toMatchObject({readScope:{kind:"PINER_PRIVATE_PORTFOLIO",program:"AFTERSCHOOL",studentId,subjectPersonId:student.personId}});
    }
    await expect(service.requireEligible(founder,guestTarget)).resolves.toMatchObject({readScope:{kind:"PINER_PRIVATE_PORTFOLIO",program:"MYTIME",subjectPersonId:guestPersonId,studentId:null}});
    await expect(service.requireEligible(founder,{...guestTarget,personId:parent.personId})).rejects.toThrow();
    await expect(service.requireEligible(founder,{...parentTarget,studentId:createCanonicalId<"student_profile">()})).rejects.toThrow();
    now=end;
    await expect(service.requireEligible(founder,parentTarget)).rejects.toThrow();
    await expect(service.requireEligible(founder,studentTarget)).resolves.toBeTruthy();
    await db.prepare("UPDATE person_piner_accounts SET status='SUSPENDED',version=version+1,updated_at=? WHERE person_id=?").bind(end,guestPersonId).run();
    await expect(service.requireEligible(founder,guestTarget)).rejects.toThrow();
    expect(await db.prepare("SELECT COUNT(*) n FROM parent_auth_sessions WHERE parent_user_id=?").bind(parentId).first()).toEqual({n:0});
    expect(await db.prepare("SELECT COUNT(*) n FROM parent_pin_credentials WHERE parent_user_id=?").bind(parentId).first()).toEqual({n:0});
  });
});
