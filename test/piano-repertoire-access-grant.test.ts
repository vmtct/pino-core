import { env } from "cloudflare:test";
import { canonicalStudentFixtureStatements } from "./helpers/canonical-person-actor-fixtures";
import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { getPermissionDefinition } from "../src/modules/access-control/domain/permission-registry";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { PianoCatalogService } from "../src/modules/catalog/application/piano-catalog-service";
import { PianoProgressService } from "../src/modules/learning-progress/application/piano-progress-service";
import { MemberContentMembershipReader } from "../src/modules/membership/application/member-content-membership-reader";
import { MemberContentAuthorityService } from "../src/modules/member-content/application/member-content-authority-service";
import { PianoContentAccessService } from "../src/modules/member-content/application/piano-content-access-service";
import { MEMBER_CONTENT_CAPABILITIES,type PianoPracticeAccessPolicy } from "../src/modules/member-content/domain/member-content";
import { PolicyResolver } from "../src/modules/policy-center/application/policy-resolver";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { createCanonicalId,type CanonicalId } from "../src/platform/ids/canonical-id";
import { dispatchPianoPracticeTransport } from "../src/transport/bo/piano-practice-transport";

const db=env.DB,at="2026-09-01T15:00:00.000Z",context=()=>createRequestContext("development");

describe("PSP-PIANO/F1 explicit repertoire access",()=>{
  it("grants one repertoire without mutating Subscription or learning state and preserves immutable history",async()=>{
    expect(getPermissionDefinition("practice.repertoire_access.manage")).not.toBeNull();
    const f=await fixture("explicit"),catalog=new PianoCatalogService(db),authority=new MemberContentAuthorityService(db,()=>new Date(at));
    const resolver=new PianoContentAccessService(catalog,new PianoProgressService(db,catalog),new MemberContentMembershipReader(db),authority,new PolicyResolver(db));
    const before={subscriptions:await count("subscriptions","student_profile_id=?",f.student),progress:await count("student_repertoire_progress","student_profile_id=?",f.student)};
    const grant=await authority.grantRepertoireAccess(context(),grantInput(f,"g1","fp1"));    const decision=await resolver.resolvePianoContentAccess({studentProfileId:f.student,pianoRepertoireItemId:f.item,effectiveAt:at});
    expect(decision).toMatchObject({state:"FULL",recommendedAction:"NONE",authorityReasons:["REPERTOIRE_ACCESS_GRANT"]});
    const library=await resolver.pianoMemberLibrary({studentProfileId:f.student,pathProgramId:f.path,effectiveAt:at});
    expect(library.items).toHaveLength(1);
    expect(library.items[0]?.roles).toEqual(["EXPLICIT_ACCESS_GRANT"]);
    expect({subscriptions:await count("subscriptions","student_profile_id=?",f.student),progress:await count("student_repertoire_progress","student_profile_id=?",f.student)}).toEqual(before);
    await expect(authority.grantRepertoireAccess(context(),grantInput(f,"h2","qp2"))).rejects.toMatchObject({code:ErrorCode.MemberContentRepertoireGrantConflict,httpStatus:409});
    const revoked=await authority.revokeRepertoireAccess(context(),grant.id,{revokedAt:"2026-09-01T16:00:00.000Z",revokedByUserId:f.user,reason:"Founder correction"});
    expect(revoked.revokedAt).toBe("2026-09-01T16:00:00.000Z");
    expect(await authority.activeRepertoireAccess(f.student,f.item,"2026-09-01T16:00:00.000Z")).toBeNull();
    expect((await authority.repertoireAccessHistory(f.student,f.path))[0]).toMatchObject({id:grant.id,revokeReason:"Founder correction"});
    await expect(db.prepare(`DELETE FROM piano_repertoire_access_grants WHERE id=?`).bind(grant.id).run()).rejects.toThrow(/HISTORY_IMMUTABLE/);
    await expect(authority.grantRepertoireAccess(context(),grantInput(f,"i3","rp3"))).resolves.toMatchObject({pianoRepertoireItemId:f.item});
  });

  it("keeps member library source-agnostic when an explicit grant ends but Subscription still allows Practice",async()=>{
    const f=await fixture("source-agnostic"),catalog=new PianoCatalogService(db),authority=new MemberContentAuthorityService(db,()=>new Date(at));
    await activeSubscription(f.student,f.path);
    await seedPolicy(f.user);
    const resolver=new PianoContentAccessService(catalog,new PianoProgressService(db,catalog),new MemberContentMembershipReader(db),authority,new PolicyResolver(db));
    const grant=await authority.grantRepertoireAccess(context(),grantInput(f,"s1","sf1"));
    await authority.revokeRepertoireAccess(context(),grant.id,{revokedAt:"2026-09-01T16:00:00.000Z",revokedByUserId:f.user,reason:"Explicit window ended"});
    const effectiveAt="2026-09-01T16:00:00.000Z",decision=await resolver.resolvePianoContentAccess({studentProfileId:f.student,pianoRepertoireItemId:f.item,effectiveAt}),library=await resolver.pianoMemberLibrary({studentProfileId:f.student,pathProgramId:f.path,effectiveAt});
    expect(decision).toMatchObject({state:"FULL",capabilities:{OPEN_VIEWER:"ALLOWED"},authorityReasons:["ACTIVE_PATH_SUBSCRIPTION"]});
    const libraryItem=library.items.find(value=>value.repertoireItem.id===f.item);
    expect(libraryItem?.access.state).toBe("FULL");
    expect(libraryItem?.access.capabilities.OPEN_VIEWER).toBe("ALLOWED");
  });
  it("serializes concurrent revoke provenance to the one terminal winner",async()=>{
    const f=await fixture("revoke-race"),otherUser=createCanonicalId<"access_user">(),authority=new MemberContentAuthorityService(db,()=>new Date(at));
    await db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(otherUser,at,at).run();
    const grant=await authority.grantRepertoireAccess(context(),grantInput(f,"r1","rf1"));
    const [left,right]=await Promise.all([
      authority.revokeRepertoireAccess(context(),grant.id,{revokedAt:"2026-09-01T16:00:00.001Z",revokedByUserId:f.user,reason:"First concurrent revoke"}),
      authority.revokeRepertoireAccess(context(),grant.id,{revokedAt:"2026-09-01T16:00:00.002Z",revokedByUserId:otherUser,reason:"Second concurrent revoke"}),
    ]);
    expect(left.id).toBe(grant.id);expect(right.id).toBe(grant.id);
    const row=await db.prepare(`SELECT revoked_by_user_id,revoke_reason,revoke_audit_event_id FROM piano_repertoire_access_grants WHERE id=?`).bind(grant.id).first<{revoked_by_user_id:string;revoke_reason:string;revoke_audit_event_id:string}>();
    const audits=(await db.prepare(`SELECT id,payload_json FROM audit_events WHERE action='member_content.repertoire_access_revoked' AND subject_id=?`).bind(grant.id).all<{id:string;payload_json:string}>()).results;
    expect(audits).toHaveLength(1);expect(audits[0]?.id).toBe(row?.revoke_audit_event_id);
    expect(JSON.parse(audits[0]!.payload_json)).toMatchObject({revokedByUserId:row?.revoked_by_user_id,reason:row?.revoke_reason});
  });

  it("scopes BO grant and revoke from canonical repertoire context rather than caller input",async()=>{
    const a=await fixture("transport-a"),b=await fixture("transport-b"),principal={userId:a.user};
    const denied=()=>Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403}));
    const authorize=vi.fn((_principal:unknown,permission:string,resource:{pathId?:string})=>permission==="practice.repertoire_access.manage"&&resource.pathId===a.path?Promise.resolve():denied());
    const access={authorizeSurfaceEntry:vi.fn(()=>Promise.resolve()),authorizeSurface:vi.fn(()=>Promise.resolve()),authorize};
    const ctx=await dispatchPianoPracticeTransport(env,context(),access as never,principal as never,{method:"GET",path:"practice/repertoire-access/context"});    const paths=(ctx?.body.data as {paths:Array<{id:string}>}).paths;
    expect(paths.some(path=>path.id===a.path)).toBe(true);
    expect(paths.some(path=>path.id===b.path)).toBe(false);
    const created=await dispatchPianoPracticeTransport(env,context(),access as never,principal as never,{method:"POST",path:"practice/repertoire-access/grants",idempotencyKey:"transport-grant-a",body:{studentProfileId:a.student,pianoRepertoireItemId:a.item,validFrom:at,grantReason:"Manual repertoire unlock"}});
    const grantId=(created?.body.data as {id:string}).id;
    expect(created?.status).toBe(201);
    await expect(dispatchPianoPracticeTransport(env,context(),access as never,principal as never,{method:"POST",path:"practice/repertoire-access/grants",idempotencyKey:"transport-grant-b",body:{studentProfileId:a.student,pianoRepertoireItemId:b.item,grantReason:"Forged foreign path"}})).rejects.toMatchObject({code:ErrorCode.PracticeForbidden,httpStatus:403});
    const state=await dispatchPianoPracticeTransport(env,context(),access as never,principal as never,{method:"GET",path:`practice/repertoire-access?studentProfileId=${a.student}&pathProgramId=${a.path}&effectiveAt=2026-09-01T15:30:00.000Z`});
    expect(state?.body.data).toMatchObject({studentProfileId:a.student,pathProgramId:a.path,activeGrants:[{id:grantId}],history:[{id:grantId}],effectiveAccess:[{pianoRepertoireItemId:a.item,state:"FULL",recommendedAction:"NONE",authorityReasons:["REPERTOIRE_ACCESS_GRANT"]}]});
    const revoked=await dispatchPianoPracticeTransport(env,context(),access as never,principal as never,{method:"POST",path:`practice/repertoire-access/grants/${grantId}/revoke`,body:{reason:"Access no longer required"}});
    expect(revoked?.body.data).toMatchObject({id:grantId,revokeReason:"Access no longer required"});
    expect(authorize).toHaveBeenCalledWith(expect.anything(),"practice.repertoire_access.manage",{pathId:a.path});
    expect(authorize).toHaveBeenCalledWith(expect.anything(),"practice.repertoire_access.manage",{pathId:b.path});
  });
});

async function fixture(prefix:string){
  const paths=new PathProgramService(db),catalog=new PianoCatalogService(db),path=(await paths.create(context(),{code:unique(prefix),displayName:prefix})).id;
  const user=createCanonicalId<"access_user">(),student=createCanonicalId<"student_profile">(),center=createCanonicalId<"center">(),session=createCanonicalId<"session">(),participation=createCanonicalId<"session_participation">(),attendance=createCanonicalId<"attendance">();
  await db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(user,at,at).run();
  await db.batch(canonicalStudentFixtureStatements(db,{studentProfileId:student,fullName:`${prefix} Student`,birthYear:2018,birthMonth:6,birthPrecision:"YEAR_MONTH",createdAt:at}).statements);
  await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(center,unique("center"),prefix,at,at).run();
  await db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,'2026-09-01','2026-09-01T15:00','2026-09-01T16:00','2026-09-01T08:00:00.000Z','2026-09-01T09:00:00.000Z','Asia/Ho_Chi_Minh','[]','SCHEDULED',1,?,?,?)`).bind(session,center,path,user,at,at).run();
  await db.prepare(`INSERT INTO session_participations(id,student_profile_id,session_id,participation_basis,commercial_consequence,authorized_by_user_id,authorization_reason,settled_at,created_at) VALUES(?,?,?,'AUTHORIZED_EXCEPTION','NO_SERVICE_UNIT',?,'F1 access fixture','2026-09-01T09:00:00.000Z',?)`).bind(participation,student,session,user,at).run();
  await db.prepare(`INSERT INTO attendance_records(id,session_participation_id,status,recorded_at,recorded_by_user_id,created_at,updated_at,version) VALUES(?,?,'PRESENT','2026-09-01T09:00:00.000Z',?,?,?,1)`).bind(attendance,participation,user,at,at).run();
  await db.prepare(`INSERT INTO house_memberships(id,student_id,joined_at,source_attendance_id,created_at) VALUES(?,?,?,?,?)`).bind(createCanonicalId(),student,at,attendance,at).run();
  const profile=(await catalog.profiles()).find(value=>value.code==="HANH_TRINH_V1")!;
  const item=(await catalog.createItem(context(),{pathProgramId:path,code:unique(`${prefix}-item`),title:`${prefix} Repertoire`,repertoireClass:"HANH_TRINH",progressionProfileId:profile.id,status:"PUBLISHED"})).id;
  return{path,user,student,item};
}
function grantInput(f:Awaited<ReturnType<typeof fixture>>,key:string,fingerprint:string){return{studentProfileId:f.student,pianoRepertoireItemId:f.item,validFrom:at,validUntilExclusive:null,grantedByUserId:f.user,grantReason:"Founder explicit access",grantedAt:at,idempotencyKeyHash:hash(key),requestFingerprint:hash(fingerprint)};}
async function seedPolicy(user:CanonicalId<"access_user">){if(await db.prepare(`SELECT id FROM policy_streams WHERE domain='piano' AND policy_key='practice_access.v1' AND target_type='GLOBAL'`).first())return;const stream=createCanonicalId<"policy_stream">(),version=createCanonicalId<"policy_version">(),mutation=createCanonicalId<"policy_mutation">();await db.batch([db.prepare(`INSERT INTO policy_streams(id,domain,policy_key,target_type,target_id,revision,created_at,created_by_user_id) VALUES(?,'piano','practice_access.v1','GLOBAL',NULL,1,?,?)`).bind(stream,at,user),db.prepare(`INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,effective_until,payload_json,created_by_user_id,created_at,change_reason,publish_mutation_id) VALUES(?,?,1,'PUBLISHED','2026-09-01T00:00:00.000Z',NULL,?,?,?,'F1 source-agnostic test',?)`).bind(version,stream,JSON.stringify(policy()),user,at,mutation)]);}
function policy():PianoPracticeAccessPolicy{const rule=(allowed:string[])=>Object.fromEntries(MEMBER_CONTENT_CAPABILITIES.map(value=>[value,allowed.includes(value)?"ALLOW":"LOCK"])) as PianoPracticeAccessPolicy["targetedPreview"];return{freeBaseline:{KHOI_HANH:rule(["VIEW_LIBRARY_CARD","OPEN_VIEWER","PAGE_1","LATER_PAGES","RIGHT_HAND_GUIDANCE"]),HANH_TRINH:rule(["VIEW_LIBRARY_CARD"]),CHUYEN_DE:rule(["VIEW_LIBRARY_CARD"])},targetedPreview:rule(["VIEW_LIBRARY_CARD","OPEN_VIEWER","PAGE_1","RIGHT_HAND_GUIDANCE"])};}async function activeSubscription(student:CanonicalId<"student_profile">,path:CanonicalId<"path_program">){const subscription=createCanonicalId<"subscription">();await db.batch([db.prepare(`INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,'DRAFT','2026-09-01',1,?,?,1)`).bind(subscription,student,path,at,at),db.prepare(`INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,created_at) VALUES(?,?,'PURCHASED',1,?)`).bind(createCanonicalId(),subscription,at),db.prepare(`UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=2 WHERE id=?`).bind(at,at,subscription)]);}async function count(table:string,where="1=1",...values:unknown[]){return Number((await db.prepare(`SELECT count(*) count FROM ${table} WHERE ${where}`).bind(...values).first<{count:number}>())?.count??0);}
function hash(value:string){return value.charCodeAt(0).toString(16).padStart(2,"0").repeat(32);}
function unique(prefix:string){return`${prefix}-${createCanonicalId().slice(-8)}`.toLowerCase();}
