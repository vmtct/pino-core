/// <reference types="vite/client" />
import {env} from "cloudflare:test";
import {expect,it,vi} from "vitest";
import type {RequestContext} from "../src/app/request-context";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {NativeWishEligibilityCandidate} from "../src/modules/wish/application/person-wish-native-eligibility-candidate";
import ledgerSql from "../ops/pap2029-person-pls-contract-candidate.sql?raw";
import presenceSql from "../ops/pap2029-person-wish-native-draw-admission-candidate.sql?raw";
import {canonicalStudentFixtureStatements} from "./helpers/canonical-person-actor-fixtures";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {D1AtomicWriter} from "../src/platform/persistence/atomic-writer";
import {loadNativeWishScopeCandidate,prepareNativeWishPresenceCandidate} from "../src/modules/wish/application/person-wish-native-scope-candidate";
it("native Person scope and receipt use actual migrated Student/Staff sources and one balance",async()=>{
 const db=env.DB,at="2026-11-29T01:00:00.000Z",later="2026-11-29T02:00:00.000Z";
 for(const sql of [ledgerSql,presenceSql])await db.batch(sql.trim().split(/;\s*\n(?=CREATE )/).map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
 const student=createCanonicalId<"student_profile">(),explicitStudent=createCanonicalId<"student_profile">();
 const f=canonicalStudentFixtureStatements(db,{studentProfileId:student,fullName:"Native Wish QA",birthYear:2018,birthPrecision:"YEAR_ONLY",createdAt:at});
 const explicit=canonicalStudentFixtureStatements(db,{studentProfileId:explicitStudent,fullName:"Explicit Wish QA",birthYear:2018,birthPrecision:"YEAR_ONLY",createdAt:at});
 const person=f.personId,other=explicit.personId,staff=createCanonicalId<"staff_member">(),center=createCanonicalId<"center">(),foreign=createCanonicalId<"center">(),actor=createCanonicalId<"access_user">();
 const self=createCanonicalId<"pinoria_self">(),otherSelf=createCanonicalId<"pinoria_self">(),visit=createCanonicalId<"student_visit">(),otherVisit=createCanonicalId<"student_visit">(),session=createCanonicalId<"student_visit">();
 await db.batch([...f.statements,...explicit.statements.slice(0,2),
 db.prepare("INSERT INTO person_student_profile_explicit_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)").bind(explicitStudent,other,at),
 ...[center,foreign].map(c=>db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(c,"native-"+c,"Synthetic QA",at,at)),
 db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,at,at),
 db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(staff,"Synthetic Staff",at,at),
 db.prepare("INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)").bind(staff,person,at),
 ...[[self,person],[otherSelf,other]].map(([s,p])=>db.prepare("INSERT INTO pinoria_selfs(id,person_id,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)").bind(s,p,at,at)),
 ...[student,explicitStudent].map(s=>db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(s,center,"native-synthetic",at,actor)),
 ...[[visit,student],[otherVisit,explicitStudent]].map(([v,s])=>db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)").bind(v,s,center,at,at,at)),
 db.prepare("INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,work_date,status,check_in_at,created_at,updated_at) VALUES(?,?,?,'2026-11-29','OPEN',?,?,?)").bind(session,staff,center,at,at,at)]);
 // Synthetic candidate funding only, not genuine Training award or live source.
 const debit=(id:string,p:string,kind:string,delta:number)=>db.prepare("INSERT INTO candidate_person_pls_events(id,person_id,center_id,actor_ref,source_kind,source_id,delta,reversal_of,occurred_at) VALUES(?,?,?,?,?,?,?,NULL,?)").bind(id,p,center,actor,kind,id,delta,at);
 await debit(createCanonicalId<"person_pls_event">(),person,"STAFF_TRAINING",100).run();
 await debit(createCanonicalId<"person_pls_event">(),other,"STAFF_TRAINING",50).run();
 const access={authorizeSurface:vi.fn(()=>Promise.resolve(undefined)),authorize:vi.fn(()=>Promise.resolve(undefined))};
 const principal:AccessPrincipal={userId:actor,staffMemberId:staff,externalProvider:"staff_pin",externalSubject:"qa",email:"qa@example.invalid"};
 const proof={staffMemberId:staff,active:true};
 const context:RequestContext={requestId:createCanonicalId<"request">(),environment:"staging",actor:{actorType:"user",actorId:actor,subject:"qa"}};
 const eligibility=new NativeWishEligibilityCandidate(db,access);
 const result=await eligibility.lookup(context,principal,proof,{personId:person,centerId:center});
 expect(result).toMatchObject({personId:person,centerId:center,balance:100,guestAvailable:false,sources:[{sourceType:"STUDENT_VISIT",sourceId:visit,studentVisitVersion:1},{sourceType:"TIMEKEEPING_SESSION",sourceId:session,studentVisitVersion:null}]});
 expect(access.authorize).toHaveBeenCalledWith(principal,"pinoria.wish.view",{centerId:center});
 expect(await eligibility.lookup(context,principal,proof,{personId:other,centerId:center})).toMatchObject({personId:other,sources:[{sourceId:otherVisit}]});
 expect(await eligibility.lookup(context,principal,proof,{personId:person,centerId:foreign})).toBeNull();
 await expect(eligibility.lookup({...context,environment:"production"},principal,proof,{personId:person,centerId:center})).rejects.toMatchObject({httpStatus:403});
 await expect(eligibility.lookup(context,principal,null,{personId:person,centerId:center})).rejects.toMatchObject({httpStatus:403});
 access.authorize.mockRejectedValueOnce(Error("denied"));
 await expect(eligibility.lookup(context,principal,proof,{personId:person,centerId:center})).rejects.toThrow("denied");

 const sk={personId:person,centerId:center,sourceType:"STUDENT_VISIT" as const,sourceId:visit};
 const tk={personId:person,centerId:center,sourceType:"TIMEKEEPING_SESSION" as const,sourceId:session};
 const s=await loadNativeWishScopeCandidate(db,sk),t=await loadNativeWishScopeCandidate(db,tk);
 expect(s).toMatchObject({selfId:self,balance:100,studentVisitVersion:1,sourceOpenedAt:at});
 expect(t).toMatchObject({selfId:self,balance:100,studentVisitVersion:null,sourceOpenedAt:at});
 expect(await loadNativeWishScopeCandidate(db,{...sk,personId:other,sourceId:otherVisit})).toMatchObject({selfId:otherSelf,balance:50});
 await expect(loadNativeWishScopeCandidate(db,{...sk,personId:other})).rejects.toThrow("WISH_NATIVE_SCOPE_UNAVAILABLE");
 await expect(loadNativeWishScopeCandidate(db,{...tk,centerId:foreign})).rejects.toThrow("WISH_NATIVE_SCOPE_UNAVAILABLE");
 const writer=new D1AtomicWriter(db),id=createCanonicalId<"person_pls_event">();
 await writer.commit([debit(id,person,"WISH_DRAW",-10),prepareNativeWishPresenceCandidate(db,s,id)]);
 expect((await loadNativeWishScopeCandidate(db,tk)).balance).toBe(90);
 const stale=createCanonicalId<"person_pls_event">();
 await expect(writer.commit([debit(stale,person,"WISH_DRAW",-10),prepareNativeWishPresenceCandidate(db,t,stale)])).rejects.toThrow();
 expect((await loadNativeWishScopeCandidate(db,sk)).balance).toBe(90);
 const fresh=await loadNativeWishScopeCandidate(db,tk);
 await db.prepare("UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,close_mutation_id=?,updated_at=? WHERE id=?").bind(later,createCanonicalId<"request">(),later,session).run();
 await expect(loadNativeWishScopeCandidate(db,tk)).rejects.toThrow("WISH_NATIVE_SCOPE_UNAVAILABLE");
 expect(await eligibility.lookup(context,principal,proof,{personId:person,centerId:center})).toMatchObject({balance:90,sources:[{sourceType:"STUDENT_VISIT",sourceId:visit}]});
 await expect(writer.commit([debit(stale,person,"WISH_DRAW",-10),prepareNativeWishPresenceCandidate(db,fresh,stale)])).rejects.toThrow();
 expect((await loadNativeWishScopeCandidate(db,sk)).balance).toBe(90);
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events WHERE id=?").bind(stale).first()).toMatchObject({n:0});
});
