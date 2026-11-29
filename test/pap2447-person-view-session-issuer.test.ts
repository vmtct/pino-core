import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { createPersonViewPinerAuthority } from "../src/app/person-view-piner-authority";
import { createPersonViewTeamAuthority } from "../src/app/person-view-team-authority";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import { PersonViewEligibilityService } from "../src/modules/access-control/application/person-view-eligibility";
import { PersonViewSessionIssuer } from "../src/modules/access-control/application/person-view-session-issuer";
import { PersonViewSessionRepository } from "../src/modules/access-control/infrastructure/d1/person-view-session-repository";
import { planPersonViewActivation, planPersonViewRevocation } from "../src/modules/access-control/domain/person-view-session-plan";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { canonicalStudentFixtureStatements } from "./helpers/canonical-person-actor-fixtures";

describe("PAP-2447 actual synthetic Founder step-up and durable VIEW issue",()=>{
  it("uses canonical password proof, does not issue subject login, denies wrong password and suspended target",async()=>{
    const db=env.DB,context=createRequestContext("development"),at="2026-11-29T05:30:00.000Z";
    const email="pap2447-fixture-founder@pino.invalid",password="Synthetic-Fixture-Only-2026!",pepper="pap2447-synthetic-test-pepper-000000000000000000000";
    const boot=await ensureFounderLocalPasswordBootstrap(db,context,email,password,pepper);
    await ensurePermissionRegistry(db,context);
    const auth=new StaffPasswordService(db,pepper,()=>new Date(at));
    const login=await auth.login(context,{loginIdentifier:email,password});
    const centerId=createCanonicalId<"center">(),studentId=createCanonicalId<"student_profile">();
    const student=canonicalStudentFixtureStatements(db,{studentProfileId:studentId,fullName:"Synthetic Student",birthYear:2017,birthPrecision:"YEAR_ONLY",createdAt:at});
    await db.batch([
      db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(centerId,"pap2447-"+centerId.slice(-8),"Synthetic Center",at,at),
      ...student.statements,
      db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'FOUNDER_LEGACY',?,?,NULL,1)").bind(studentId,centerId,"pap2447-"+studentId,at),
    ]);
    const person=await db.prepare("SELECT version FROM persons WHERE id=?").bind(student.personId).first<{version:number}>();
    await db.prepare("INSERT INTO person_piner_accounts(person_id,status,created_center_id,person_version_at_creation,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,?,?,1)").bind(student.personId,centerId,person!.version,at,at).run();
    const access=new AccessService(db),repo=new PersonViewSessionRepository(db);
    const eligibility=new PersonViewEligibilityService(access,createPersonViewTeamAuthority(db),createPersonViewPinerAuthority(db),()=>new Date(at));
    const issuer=new PersonViewSessionIssuer(auth,eligibility,repo,()=>new Date(at));
    const selection={personId:student.personId,actorId:studentId,actorKind:"STUDENT",surface:"PINER",program:"AFTERSCHOOL",studentId};
    const input={selection,password,reason:"Synthetic support fixture"};
    await expect(issuer.issue(context,login.token,{...input,password:"Wrong-synthetic-2026!"})).rejects.toThrow();
    expect(await db.prepare("SELECT count(*) n FROM access_person_view_sessions").first()).toEqual({n:0});
    const issued=await issuer.issue(context,login.token,input);
    expect(issued).toMatchObject({surface:"PINER",expiresAt:"2026-11-29T05:45:00.000Z"});
    const stored=await repo.findOwned(context,issued.sessionId,boot.founderUserId);
    expect(stored).toMatchObject({state:"PENDING_LAUNCH",target:{selection,readScope:{kind:"PINER_PRIVATE_PORTFOLIO",studentId}}});
    const row=await db.prepare("SELECT launch_digest,session_digest FROM access_person_view_sessions WHERE id=?").bind(issued.sessionId).first<{launch_digest:string;session_digest:string|null}>();
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(issued.launch))),b=>b.toString(16).padStart(2,"0")).join("");
    expect(row).toEqual({launch_digest:digest,session_digest:null});
    expect(row?.launch_digest).not.toBe(issued.launch);
    const audit=await db.prepare("SELECT payload_json FROM audit_events WHERE subject_id=?").bind(issued.sessionId).first<{payload_json:string}>();
    expect(audit?.payload_json).not.toContain(issued.launch);
    expect(audit?.payload_json).not.toContain(password);
    const actor=await auth.resolve(login.token);
    const target=await eligibility.requireEligible(actor,selection);
    const activation=planPersonViewActivation(stored!,{actorUserId:actor.userId,target},at)!;
    const activeDigest="b".repeat(64);
    expect(await repo.activate(context,activation,"c".repeat(64),activeDigest)).toBe(false);
    expect(await repo.activate(context,activation,digest,activeDigest)).toBe(true);
    expect(await repo.activate(context,activation,digest,activeDigest)).toBe(false);
    expect(await repo.findActive(context,issued.sessionId,actor.userId,activeDigest,at)).toEqual(activation.next);
    const revoked=planPersonViewRevocation(activation.next,actor.userId,at)!;
    expect(await repo.revoke(context,revoked)).toBe(true);
    expect(await repo.revoke(context,revoked)).toBe(false);
    expect(await repo.findActive(context,issued.sessionId,actor.userId,activeDigest,at)).toBeNull();
    await db.prepare("UPDATE person_piner_accounts SET status='SUSPENDED',version=version+1,updated_at=? WHERE person_id=?").bind(at,student.personId).run();
    await expect(issuer.issue(context,login.token,input)).rejects.toThrow();
    expect(await db.prepare("SELECT count(*) n FROM access_person_view_sessions").first()).toEqual({n:1});
  });
});
