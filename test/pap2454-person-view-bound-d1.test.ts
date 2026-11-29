/// <reference types="vite/client" />
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { createPersonViewPinerAuthority } from "../src/app/person-view-piner-authority";
import { createPersonViewTeamAuthority } from "../src/app/person-view-team-authority";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import { AccessRepository } from "../src/modules/access-control/infrastructure/d1/access-repository";
import { PersonViewEligibilityService, PersonViewBoundAuthority } from "../src/modules/access-control/application/person-view-eligibility";
import { PersonViewBoundSessionControl } from "../src/modules/access-control/application/person-view-bound-session-control";
import { PersonViewBoundSessionIssuer } from "../src/modules/access-control/application/person-view-bound-session-issuer";
import { PersonViewOriginSessionProof } from "../src/modules/access-control/application/person-view-origin-session-proof";
import candidate from "../ops/pap2455-person-view-origin-binding-candidate.sql?raw";
import { PersonViewSessionRepository } from "../src/modules/access-control/infrastructure/d1/person-view-session-repository";

import { planPersonViewActivation } from "../src/modules/access-control/domain/person-view-session-plan";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { canonicalStudentFixtureStatements } from "./helpers/canonical-person-actor-fixtures";

describe("PAP-2454 actual local D1 atomic bound issuance",()=>{
  it("commits exact origin binding with support audit and rolls back an invalid origin",async()=>{
    const db=env.DB,context=createRequestContext("development");
    const statements=candidate.replace(/^\s*--[^\n]*$/gm,"").split(/(?=^CREATE )/m).map(x=>x.trim()).filter(x=>x.startsWith("CREATE "));
    expect(statements).toHaveLength(5);
    await db.batch(statements.map(sql=>db.prepare(sql)));
    const email="pap2454-bound-d1-fixture@pino.invalid",password="Synthetic-Fixture-Only-2026!",pepper="pap2447-synthetic-test-pepper-000000000000000000000";
    const boot=await ensureFounderLocalPasswordBootstrap(db,context,email,password,pepper);
    await ensurePermissionRegistry(db,context);
    const at=new Date().toISOString();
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
    const origin=new PersonViewOriginSessionProof(db,auth,access,()=>new Date(at));
    const issuer=new PersonViewBoundSessionIssuer(auth,eligibility,origin,repo,()=>new Date(at));
    const selection={personId:student.personId,actorId:studentId,actorKind:"STUDENT",surface:"PINER",program:"AFTERSCHOOL",studentId};
    const input={selection,password,reason:"Synthetic support fixture"};
    const binding=await origin.capture(login.token);
    const counts=async()=>({
      support:await db.prepare("SELECT count(*) n FROM access_person_view_sessions").first(),
      binding:await db.prepare("SELECT count(*) n FROM access_person_view_origin_bindings").first(),
      audit:await db.prepare("SELECT count(*) n FROM audit_events WHERE action='PERSON_VIEW_ISSUED'").first(),
    });
    const empty=await counts();
    const invalid=new PersonViewBoundSessionIssuer(auth,eligibility,origin,{
      issueBound:(ctx,s,hash,b)=>repo.issueBound(ctx,s,hash,{...b,originSessionId:createCanonicalId<"staff_session">()})
    },()=>new Date(at));
    await expect(invalid.issue(context,login.token,input)).rejects.toThrow();
    expect(await counts()).toEqual(empty);
    await expect(issuer.issue(context,login.token,{...input,password:"Wrong-synthetic-2026!"})).rejects.toThrow();
    expect(await counts()).toEqual(empty);
    const issued=await issuer.issue(context,login.token,input);
    expect(await counts()).toEqual({support:{n:1},binding:{n:1},audit:{n:1}});
    const row=await db.prepare("SELECT support_session_id,origin_session_id,actor_user_id,origin_expires_at FROM access_person_view_origin_bindings WHERE support_session_id=?").bind(issued.sessionId).first();
    expect(row).toEqual({support_session_id:issued.sessionId,origin_session_id:binding.originSessionId,actor_user_id:boot.founderUserId,origin_expires_at:binding.originExpiresAt});
    expect(JSON.stringify(row)).not.toContain(login.token);
    expect(JSON.stringify(row)).not.toContain(issued.launch);
    const live=()=>db.prepare("SELECT origin_session_id FROM access_person_view_current_origin_bindings WHERE support_session_id=? AND environment=? AND bound_at<=? AND support_expires_at>? AND origin_expires_at>?").bind(issued.sessionId,context.environment,at,at,at).first();
    expect(await live()).toEqual({origin_session_id:binding.originSessionId});
    const sha=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,"0")).join("");
    const launchDigest=await sha(issued.launch),activeDigest="a".repeat(64);
    const pending=await repo.findBound(context,issued.sessionId,"PINER","launch",launchDigest,at);
    expect(pending).toMatchObject({state:"PENDING_LAUNCH",actorUserId:binding.actorUserId});
    expect(await repo.findBound(context,issued.sessionId,"BO","launch",launchDigest,at)).toBeNull();
    expect(await repo.findBound(createRequestContext("staging"),issued.sessionId,"PINER","launch",launchDigest,at)).toBeNull();
    expect(await repo.findBound(context,issued.sessionId,"PINER","launch","b".repeat(64),at)).toBeNull();
    expect(await repo.findBound(context,issued.sessionId,"PINER","launch",launchDigest,issued.expiresAt)).toBeNull();
    const actor=await auth.resolve(login.token),target=await eligibility.requireEligible(actor,selection);
    const grantReader=new AccessRepository(db);
    const bound=new PersonViewBoundAuthority(grantReader,createPersonViewTeamAuthority(db),createPersonViewPinerAuthority(db),()=>new Date(at));
    expect(await bound.requireCurrent(pending!)).toEqual(target);
    const deniedGrant=new PersonViewBoundAuthority({getUserState:id=>grantReader.getUserState(id),listEffectiveGrants:()=>Promise.resolve([])},createPersonViewTeamAuthority(db),createPersonViewPinerAuthority(db),()=>new Date(at));
    await expect(deniedGrant.requireCurrent(pending!)).rejects.toThrow();
    await db.prepare("UPDATE person_piner_accounts SET status='SUSPENDED',version=version+1,updated_at=? WHERE person_id=?").bind(at,student.personId).run();
    await expect(bound.requireCurrent(pending!)).rejects.toThrow();
    await db.prepare("UPDATE person_piner_accounts SET status='ACTIVE',version=version+1,updated_at=? WHERE person_id=?").bind(at,student.personId).run();
    const plan=planPersonViewActivation(pending!,{actorUserId:actor.userId,target},at)!;
    expect(await repo.activateBound(context,plan,"b".repeat(64),activeDigest)).toBe(false);
    expect(await repo.activateBound(context,plan,launchDigest,activeDigest)).toBe(true);
    expect(await repo.activateBound(context,plan,launchDigest,activeDigest)).toBe(false);
    expect(await repo.findBound(context,issued.sessionId,"PINER","launch",launchDigest,at)).toBeNull();
    expect(await repo.findBound(context,issued.sessionId,"PINER","active",activeDigest,at)).toEqual(plan.next);
    expect(await repo.findBound(context,issued.sessionId,"PINER","active",launchDigest,at)).toBeNull();
    expect(await repo.findBound(context,issued.sessionId,"PINER","active",activeDigest,issued.expiresAt)).toBeNull();
    const control=new PersonViewBoundSessionControl(bound,repo,()=>new Date(at));
    const composed=await issuer.issue(context,login.token,input);
    await expect(control.activate(context,"BO",composed.sessionId,composed.launch)).rejects.toThrow();
    await expect(control.activate(context,"PINER",composed.sessionId,"b".repeat(64))).rejects.toThrow();
    const active=await control.activate(context,"PINER",composed.sessionId,composed.launch);
    expect(active.secret).not.toBe(composed.launch);
    await expect(control.activate(context,"PINER",composed.sessionId,composed.launch)).rejects.toThrow();
    expect(await control.requireRead(context,"PINER",composed.sessionId,active.secret,"PINER_PRIVATE_PORTFOLIO")).toEqual({sessionId:composed.sessionId,actorUserId:binding.actorUserId,target,expiresAt:composed.expiresAt});
    await expect(control.requireRead(context,"PINER",composed.sessionId,active.secret,"TOS_SELF_PROFILE")).rejects.toThrow();
    await expect(control.requireRead(context,"PINER",composed.sessionId,composed.launch,"PINER_PRIVATE_PORTFOLIO")).rejects.toThrow();
    await db.prepare("UPDATE person_piner_accounts SET status='SUSPENDED',version=version+1,updated_at=? WHERE person_id=?").bind(at,student.personId).run();
    await expect(control.requireRead(context,"PINER",composed.sessionId,active.secret,"PINER_PRIVATE_PORTFOLIO")).rejects.toThrow();
    await db.prepare("UPDATE person_piner_accounts SET status='ACTIVE',version=version+1,updated_at=? WHERE person_id=?").bind(at,student.personId).run();
    const exitCandidate=await issuer.issue(context,login.token,input);
    const exiting=await control.activate(context,"PINER",exitCandidate.sessionId,exitCandidate.launch);
    await expect(control.exit(context,"BO",exitCandidate.sessionId,exiting.secret)).rejects.toThrow();
    await expect(control.exit(createRequestContext("staging"),"PINER",exitCandidate.sessionId,exiting.secret)).rejects.toThrow();
    await expect(control.exit(context,"PINER",exitCandidate.sessionId,exitCandidate.launch)).rejects.toThrow();
    await expect(control.exit(context,"PINER",exitCandidate.sessionId,"b".repeat(64))).rejects.toThrow();
    await db.prepare("UPDATE person_piner_accounts SET status='SUSPENDED',version=version+1,updated_at=? WHERE person_id=?").bind(at,student.personId).run();
    await control.exit(context,"PINER",exitCandidate.sessionId,exiting.secret);
    await control.exit(context,"PINER",exitCandidate.sessionId,exiting.secret);
    await expect(control.requireRead(context,"PINER",exitCandidate.sessionId,exiting.secret,"PINER_PRIVATE_PORTFOLIO")).rejects.toThrow();
    await db.prepare("UPDATE person_piner_accounts SET status='ACTIVE',version=version+1,updated_at=? WHERE person_id=?").bind(at,student.personId).run();
    const other=await issuer.issue(context,login.token,input),otherDigest=await sha(other.launch);
    const otherPending=await repo.findBound(context,other.sessionId,"PINER","launch",otherDigest,at);
    const otherPlan=planPersonViewActivation(otherPending!,{actorUserId:actor.userId,target},at)!;
    await auth.revoke(login.token);
    await control.exit(context,"PINER",composed.sessionId,active.secret);
    await control.exit(context,"PINER",composed.sessionId,active.secret);
    expect(await db.prepare("SELECT count(*) n FROM audit_events WHERE action='PERSON_VIEW_REVOKED'").first()).toEqual({n:2});
    await expect(control.exit(context,"PINER",other.sessionId,other.launch)).rejects.toThrow();
    await expect(control.requireRead(context,"PINER",composed.sessionId,active.secret,"PINER_PRIVATE_PORTFOLIO")).rejects.toThrow();
    await expect(control.activate(context,"PINER",other.sessionId,other.launch)).rejects.toThrow();
    expect(await repo.findBound(context,issued.sessionId,"PINER","active",activeDigest,at)).toBeNull();
    expect(await repo.findBound(context,other.sessionId,"PINER","launch",otherDigest,at)).toBeNull();
    expect(await repo.activateBound(context,otherPlan,otherDigest,"c".repeat(64))).toBe(false);
    expect(await live()).toBeNull();
    const next=await auth.login(context,{loginIdentifier:email,password});
    expect((await origin.capture(next.token)).originSessionId).not.toBe(binding.originSessionId);
    expect(await live()).toBeNull();
    expect(await counts()).toEqual({support:{n:4},binding:{n:4},audit:{n:4}});
  },30000);
});
