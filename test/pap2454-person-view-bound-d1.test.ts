/// <reference types="vite/client" />
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { createPersonViewPinerAuthority } from "../src/app/person-view-piner-authority";
import { createPersonViewTeamAuthority } from "../src/app/person-view-team-authority";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { PersonIdentityService } from "../src/modules/identity/application/person-identity-service";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import { AccessRepository } from "../src/modules/access-control/infrastructure/d1/access-repository";
import { PersonViewEligibilityService, PersonViewBoundAuthority } from "../src/modules/access-control/application/person-view-eligibility";
import { PersonViewBoundSessionControl } from "../src/modules/access-control/application/person-view-bound-session-control";
import {createPersonViewTargetComposition} from "../src/transport/support/person-view-target-composition";
import {createPersonViewTeamRead} from "../src/app/person-view-team-read";
import {MemberPortfolioPublicationReader} from "../src/modules/piner-post/application/member-portfolio-publication-reader";
import {PostDraftService} from "../src/modules/piner-post/application/post-draft-service";
import {PostWorkflowAuthority} from "../src/modules/piner-post/application/post-workflow-authority";
import {PostAttachmentReservationService} from "../src/modules/piner-post/application/post-attachment-reservation-service";
import {PostAttachmentConfirmationService} from "../src/modules/piner-post/application/post-attachment-confirmation-service";
import {R2PostAttachmentStorage} from "../src/modules/piner-post/infrastructure/r2/r2-post-attachment-storage";
import {EditorialCommandService} from "../src/modules/piner-post/application/post-editorial-command-service";
import {EditorialMediaProof} from "../src/modules/piner-post/application/post-editorial-media-proof";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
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
    const pinerOrigin="https://piner-support.example.invalid";
    const pinerHttp=createPersonViewTargetComposition({origin:pinerOrigin,surface:"PINER"},{db,control,portfolio:{reader:new MemberPortfolioPublicationReader(db),storage:{readPinned:()=>Promise.reject(new Error("Unexpected media read"))},bucketIdentity:"synthetic-local-member-media"}},()=>new Date(at));
    const pinerCookie="__Host-pino-person-view="+composed.sessionId+"."+active.secret;
    const pinerGet=(query:string)=>pinerHttp(new Request(pinerOrigin+"/support/view/portfolio?"+query,{headers:{cookie:pinerCookie,"sec-fetch-site":"same-origin"}}),context);
    const emptyPortfolio=await pinerGet("kind=list&limit=10");
    expect(emptyPortfolio.status).toBe(200);
    expect(await emptyPortfolio.json()).toEqual({data:{items:[],nextCursor:null}});
    expect((await pinerGet("kind=detail&postId="+createCanonicalId())).status).toBe(404);
    expect((await pinerGet("kind=list&limit=10&studentId="+studentId)).status).toBe(400);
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
    const managerId=createCanonicalId<"staff_member">(),managerPersonId=createCanonicalId<"person">(),managerUserId=createCanonicalId<"access_user">();
    const otherCenter=createCanonicalId<"center">(),foreignStaff=createCanonicalId<"staff_member">();
    const roleAt=new Date().toISOString();
    const membership=(staff:string,center:string)=>{
      const membershipId=createCanonicalId();
      return db.prepare("INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,'ACTIVE','HO_MANUAL_CREATE',?,?,?,?,?)").bind(membershipId,staff,center,membershipId,roleAt,boot.founderUserId,roleAt,boot.founderUserId);
    };
    await db.batch([
      db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(otherCenter,"pap2454-"+otherCenter.slice(-8),"Foreign Center",roleAt,roleAt),
      db.prepare("INSERT INTO persons(id,full_name,gender,birth_year,birth_month,birth_day,birth_precision,mobile,created_at,updated_at,version) VALUES(?,?,NULL,NULL,NULL,NULL,'UNKNOWN',NULL,?,?,1)").bind(managerPersonId,"Synthetic Manager",roleAt,roleAt),
      db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)").bind(managerId,"Synthetic Manager","manager-private@pino.invalid",roleAt,roleAt),
      db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)").bind(foreignStaff,"Foreign staff","foreign-private@pino.invalid",roleAt,roleAt),
      db.prepare("INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)").bind(managerId,managerPersonId,roleAt),
      db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(managerUserId,managerId,roleAt,roleAt),
      membership(managerId,centerId),membership(foreignStaff,otherCenter),
    ]);
    const realAuth=new StaffPasswordService(db,pepper);
    const realFounder=await realAuth.resolve(next.token);
    const roleId=await access.createRole(context,realFounder,{roleKey:"pap2454-"+managerUserId.slice(-8),displayName:"Synthetic support Manager",permissionKeys:["team.bo.access","staff.record.view"]});
    await access.assignRole(context,realFounder,{userId:managerUserId,roleId,scopeType:"CENTER",scopeId:centerId});
    const team=createPersonViewTeamAuthority(db),piner=createPersonViewPinerAuthority(db);
    const actualIssuer=new PersonViewBoundSessionIssuer(realAuth,new PersonViewEligibilityService(access,team,piner),new PersonViewOriginSessionProof(db,realAuth,access),repo);
    const actualControl=new PersonViewBoundSessionControl(new PersonViewBoundAuthority(new AccessRepository(db),team,piner),repo);
    const boSelection={surface:"BO",actorKind:"MANAGER",actorId:managerId,personId:managerPersonId,centerId};
    await expect(actualIssuer.issue(context,next.token,{selection:{...boSelection,centerId:otherCenter},password,reason:"Synthetic wrong Center"})).rejects.toThrow();
    const boLaunch=await actualIssuer.issue(context,next.token,{selection:boSelection,password,reason:"Synthetic Center support"});
    const boOrigin="https://bo-support.example.invalid",boHttp=createPersonViewTargetComposition({origin:boOrigin,surface:"BO"},{db,control:actualControl});
    const activation=await boHttp(new Request(boOrigin+"/support/view/activate",{method:"POST",headers:{origin:boOrigin,"sec-fetch-site":"same-origin","x-pino-person-view":"1","content-type":"application/json"},body:JSON.stringify({sessionId:boLaunch.sessionId,launch:boLaunch.launch})}),context);
    expect(activation.status).toBe(204);
    const boCookie=activation.headers.get("set-cookie")!.split(";")[0]!;
    expect(boCookie).toMatch(/^__Host-pino-person-view=/);
    const directory=await boHttp(new Request(boOrigin+"/support/view/directory",{headers:{cookie:boCookie,"sec-fetch-site":"same-origin"}}),context);
    expect(directory.status).toBe(200);
    expect(await directory.json()).toEqual({data:[{id:managerId,displayLabel:"Synthetic Manager",status:"active",department:null,roleLabel:null}]});
    expect((await boHttp(new Request(boOrigin+"/support/view/directory?centerId="+otherCenter,{headers:{cookie:boCookie,"sec-fetch-site":"same-origin"}}),context)).status).toBe(403);
    const exit=await boHttp(new Request(boOrigin+"/support/view/exit",{method:"POST",headers:{origin:boOrigin,"sec-fetch-site":"same-origin","x-pino-person-view":"1",cookie:boCookie}}),context);
    expect(exit.status).toBe(204);
    expect((await boHttp(new Request(boOrigin+"/support/view/directory",{headers:{cookie:boCookie,"sec-fetch-site":"same-origin"}}),context)).status).toBe(403);

    // Independent TOS-only synthetic Staff; the real migrated D1 authority and
    // bounded projection must agree without an ordinary subject login.
    const staffPerson=await new PersonIdentityService(db).createAndLinkStaff(context,foreignStaff);
    const staffUser=createCanonicalId<"access_user">();
    await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(staffUser,foreignStaff,roleAt,roleAt).run();
    const staffRole=await access.createRole(context,realFounder,{roleKey:"pap2454-tos-"+staffUser.slice(-8),displayName:"Synthetic TOS self profile",permissionKeys:["staff.profile.view_self"]});
    const staffAssignment=await access.assignRole(context,realFounder,{userId:staffUser,roleId:staffRole,scopeType:"CENTER",scopeId:otherCenter});
    const tosSelection={surface:"TOS",actorKind:"STAFF",personId:staffPerson.id,actorId:foreignStaff,centerId:null};
    const tosLaunch=await actualIssuer.issue(context,next.token,{selection:tosSelection,password,reason:"Synthetic TOS profile coverage"});
    const tosActive=await actualControl.activate(context,"TOS",tosLaunch.sessionId,tosLaunch.launch);
    const tosAuthority=()=>actualControl.requireRead(context,"TOS",tosLaunch.sessionId,tosActive.secret,"TOS_SELF_PROFILE");
    const tosProjection=createPersonViewTeamRead(db,tosAuthority);
    const profile=await tosProjection("GET",{operation:"profile.get_self"});
    expect(profile.status).toBe(200);
    expect(await profile.json()).toEqual({data:{id:foreignStaff,displayLabel:"Foreign staff",status:"active",department:null,roleLabel:null}});
    expect((await tosProjection("GET",{operation:"directory.list_center"})).status).toBe(403);
    expect((await tosProjection("GET",{operation:"profile.get_self",staffId:managerId})).status).toBe(403);
    await access.removeRoleAssignment(context,realFounder,staffAssignment);
    expect((await tosProjection("GET",{operation:"profile.get_self"})).status).toBe(403);
    await actualControl.exit(context,"TOS",tosLaunch.sessionId,tosActive.secret);
    // Separate synthetic author and local-only editorial fixture. The deployed
    // HO staging admission is intentionally not asserted by this local test.
    const postRole=await access.createRole(context,realFounder,{roleKey:"pap2454-post-"+managerUserId.slice(-8),displayName:"Synthetic Post author",permissionKeys:["piner.post.view","piner.post.create","piner.post.edit","piner.post.submit"]});
    await access.assignRole(context,realFounder,{userId:managerUserId,roleId:postRole,scopeType:"CENTER",scopeId:centerId});
    const author:AccessPrincipal={userId:managerUserId,staffMemberId:managerId,externalProvider:"local_password",externalSubject:"local-password:"+managerUserId,email:"manager-private@pino.invalid"};
    const authorCtx={...context,actor:{actorType:"user" as const,actorId:managerUserId,subject:author.externalSubject}};
    const service=new PostDraftService(db,access,undefined,undefined,new PostWorkflowAuthority(db,access));
    const bucketIdentity=env.MEMBER_MEDIA_BUCKET_IDENTITY,r2=env.MEMBER_MEDIA;
    if(!bucketIdentity||!r2)throw new Error("Synthetic local protected media binding required");
    const storage=new R2PostAttachmentStorage(r2);
    const draft=await service.create(authorCtx,author,{centerId,studentId,caption:"Synthetic private draft",idempotencyKey:"pap2454-draft-0001"});
    const postId=draft.post.id;
    const bytes=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII="),v=>v.charCodeAt(0)).buffer;
    const reserved=await new PostAttachmentReservationService(db,service,bucketIdentity).reserve(authorCtx,author,{centerId,postId,expectedPostVersion:1,idempotencyKey:"pap2454-reserve-0001",mimeType:"image/png",body:bytes});
    const attachmentId=reserved.attachment.id;
    await new PostAttachmentConfirmationService(db,service,storage,bucketIdentity).confirm(authorCtx,author,{centerId,postId,attachmentId,expectedPostVersion:2,expectedAttachmentVersion:1,idempotencyKey:"pap2454-confirm-0001",mimeType:"image/png",body:bytes});
    const submitted=await service.submit(authorCtx,author,{centerId,postId,expectedVersion:3,attachmentIds:[attachmentId],idempotencyKey:"pap2454-submit-0001"});
    const founderCtx={...context,actor:{actorType:"user" as const,actorId:realFounder.userId,subject:realFounder.externalSubject}};
    const editorial=new EditorialCommandService(db,{require:async(c,p,surface,action)=>{
      if(c.environment!=="development"||p.userId!==realFounder.userId||surface!=="HO"||action!=="manage"||c.actor?.actorType!=="user"||c.actor.actorId!==p.userId||c.actor.subject!==p.externalSubject)throw new Error("Synthetic editorial fixture denied");
      await access.authorizeFounderHo(p);
    }},new EditorialMediaProof(db,storage,bucketIdentity));
    const memberLaunch=await actualIssuer.issue(context,next.token,{selection,password,reason:"Synthetic published support read"});
    const memberActive=await actualControl.activate(context,"PINER",memberLaunch.sessionId,memberLaunch.launch);
    const memberHttp=createPersonViewTargetComposition({origin:pinerOrigin,surface:"PINER"},{db,control:actualControl,portfolio:{reader:new MemberPortfolioPublicationReader(db),storage,bucketIdentity}});
    const memberCookie="__Host-pino-person-view="+memberActive.sessionId+"."+memberActive.secret;
    const memberGet=(q:string)=>memberHttp(new Request(pinerOrigin+"/support/view/portfolio?"+q,{headers:{cookie:memberCookie,"sec-fetch-site":"same-origin"}}),context);
    expect((await memberGet("kind=detail&postId="+postId)).status).toBe(404);
    const published=await editorial.execute(founderCtx,realFounder,"HO",{action:"PUBLISH",centerId,postId,expectedVersion:submitted.committedVersion,idempotencyKey:"pap2454-publish-0001",caption:"Synthetic published",attachmentIds:[attachmentId]});
    const detail=await memberGet("kind=detail&postId="+postId);
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({data:{postId,caption:"Synthetic published",editorialVersion:published.committedVersion,media:[{attachmentId,position:1}]}});
    const list=await memberGet("kind=list&limit=10");
    expect(list.status).toBe(200);expect(await list.json()).toMatchObject({data:{items:[{postId,caption:"Synthetic published"}],nextCursor:null}});
    const mediaQuery="kind=media&postId="+postId+"&attachmentId="+attachmentId+"&editorialVersion=";
    const media=await memberGet(mediaQuery+published.committedVersion);
    expect(media.status).toBe(200);expect(media.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await media.arrayBuffer())).toEqual(new Uint8Array(bytes));
    expect((await memberGet(mediaQuery+submitted.committedVersion)).status).toBe(404);
    expect((await memberGet("kind=detail&postId="+createCanonicalId())).status).toBe(404);
    await editorial.execute(founderCtx,realFounder,"HO",{action:"HIDE",centerId,postId,expectedVersion:published.committedVersion,idempotencyKey:"pap2454-hide-0001"});
    expect((await memberGet("kind=detail&postId="+postId)).status).toBe(404);
    expect((await memberGet(mediaQuery+published.committedVersion)).status).toBe(404);
    await actualControl.exit(context,"PINER",memberActive.sessionId,memberActive.secret);
  },90000);
});
