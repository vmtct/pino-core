/// <reference types="vite/client" />
// PAP-1574 / PAP-2474: exact candidate migration and actual D1 batch on local test binding only.
import {applyD1Migrations,env} from "cloudflare:test";
import type {D1Migration} from "@cloudflare/vitest-pool-workers";
import {expect,it} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext,type RequestContext} from "../src/app/request-context";
import {GuestHouseVisitStoreCandidate,type GuestVisitCommand,type GuestVisitReceipt} from "../src/modules/pinoria/infrastructure/guest-house-visit-store-candidate";
import {GuestHouseVisitReadCandidate} from "../src/modules/pinoria/infrastructure/guest-house-visit-read-candidate";
import {createGuestHouseVisitAdmissionCandidate} from "../src/modules/pinoria/application/guest-house-visit-admission-candidate";
import {executeTosLearningAsPrincipal} from "../src/transport/tos/tos-transport";
it("PAP-1574 actual migrated local D1: atomic Guest Visit, exact replay, CAS and Student preservation",async()=>{
 const e=env as typeof env&{TEST_MIGRATIONS:D1Migration[];MIGRATION_REHEARSAL_DB:D1Database};
 const db=e.MIGRATION_REHEARSAL_DB;
 const index=e.TEST_MIGRATIONS.findIndex(m=>m.name==="0218_pinoria_guest_house_visit.sql");
 expect(index).toBeGreaterThan(0);
 expect(e.TEST_MIGRATIONS[index-1]?.name).toBe("0217_delivery_opening_checklist.sql");
 await applyD1Migrations(db,e.TEST_MIGRATIONS.slice(0,index));
 const actor=createCanonicalId<"access_user">(),center=createCanonicalId(),other=createCanonicalId(),person=createCanonicalId(),guest=createCanonicalId(),student=createCanonicalId(),studentPerson=createCanonicalId(),studentVisit=createCanonicalId();
 const at="2026-11-30T08:00:00.000Z",out="2026-11-30T09:00:00.000Z";let now=at;
 const staff=createCanonicalId<"staff_member">(),role=createCanonicalId(),permission=createCanonicalId(),viewPermission=createCanonicalId(),assignment=createCanonicalId();
 await db.batch([
 db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Synthetic Reception','active',?,?)").bind(staff,at,at),
 db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(actor,staff,at,at),
 db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'qa_guest_visit','Synthetic Guest Visit','custom','active',?,?)").bind(role,at,at),
 db.prepare("INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,created_at,updated_at) VALUES(?,'pinoria.guest_house_visit.manage','pinoria','QA Guest Visit','Synthetic local fixture only','mutation','TOS',?,?,?)").bind(permission,JSON.stringify(["CENTER"]),at,at),
 db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)").bind(role,permission,at),
 db.prepare("INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,created_at,updated_at) VALUES(?,'pinoria.guest_house_visit.view','pinoria','QA Guest Read','Synthetic local fixture only','read','TOS',?,?,?)").bind(viewPermission,JSON.stringify(["CENTER"]),at,at),
 db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)").bind(role,viewPermission,at),
 ...[center,other].map(c=>db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'QA','Asia/Ho_Chi_Minh','active',?,?)").bind(c,c,at,at)),
 db.prepare("INSERT INTO persons(id,full_name,gender,mobile,created_at,updated_at,version) VALUES(?,'Synthetic Guest','FEMALE','+84900000091',?,?,1)").bind(person,at,at),
 db.prepare("INSERT INTO persons(id,full_name,created_at,updated_at,version) VALUES(?,'Synthetic Student',?,?,1)").bind(studentPerson,at,at),
 db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(student,at,at),
 db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(student,studentPerson,at),
 db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(student,center,student,at,actor),
 db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,recorded_by_user_id,check_in_reason,created_at,updated_at,version) VALUES(?,?,?,?,?,'Synthetic Student arrival',?,?,1)").bind(studentVisit,student,center,at,actor,at,at),
 db.prepare("INSERT INTO mytime_guest_profiles(id,person_id,center_id,category,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,'ADULT',?,?,?,?,?)").bind(guest,person,center,at,actor,at,actor,createCanonicalId())
 ]);
 await db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,'CENTER',?,?,'active',?)").bind(assignment,actor,role,center,"2020-01-01T00:00:00.000Z",at).run();
 const revoke=()=>db.prepare("DELETE FROM access_role_permissions WHERE role_id=? AND permission_id=?").bind(role,permission).run();
 const restore=()=>db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)").bind(role,permission,at).run();
 // Snapshot only the relevant application tables in this isolated fixture.
 const tables=["persons","access_users","centers","mytime_guest_profiles","student_profiles","student_visits","person_student_profile_links","person_student_profile_explicit_links","student_center_affiliations","audit_events","pinoria_selfs","pinoria_presence_events","pinoria_presence_projection_stream","attendance_records","session_participations"];
 const counts=async()=>Object.fromEntries(await Promise.all(tables.map(async t=>[t,(await db.prepare('SELECT count(*) n FROM "'+t.replaceAll('"','""')+'"').first<{n:number}>())?.n] as const)));
 const original=await counts();
 const studentBefore=await db.prepare("SELECT * FROM student_visits WHERE id=?").bind(studentVisit).first();
 await applyD1Migrations(db,[e.TEST_MIGRATIONS[index]!]);
 expect(await counts()).toEqual(original);
 const ctx:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:actor,subject:"synthetic"}};
 const store=new GuestHouseVisitStoreCandidate(db,()=>new Date(now));
 const principal={userId:actor,staffMemberId:staff,externalProvider:"local_password",externalSubject:"synthetic",email:"qa@example.invalid"} as const;
 const reader=new GuestHouseVisitReadCandidate(db);
 const admission=createGuestHouseVisitAdmissionCandidate(db);
 for(const op of ["READ","TRANSITION","REPLAY"] as const)await admission.authorize(ctx,principal,center,op);
 await expect(admission.authorize(ctx,principal,other,"READ")).rejects.toThrow();
 await revoke();
 await admission.authorize(ctx,principal,center,"READ");
 await expect(admission.authorize(ctx,principal,center,"TRANSITION")).rejects.toThrow();
 await expect(admission.authorize(ctx,principal,center,"REPLAY")).rejects.toThrow();
 await restore();
 const search=()=>reader.search(ctx,principal,center,"Synthetic Guest");
 const expectedRead={kind:"ADULT_GUEST",guestProfileId:guest,personId:person,centerId:center,displayName:"Synthetic Guest",guestVersion:1,personVersion:1,entryEligible:true,adultEligibility:"CURRENT_VERIFIED",visitState:"ABSENT",openVisit:null,allowedAction:"CHECK_IN",welcome:"UNAVAILABLE"};
 expect(await search()).toEqual([expectedRead]);
 expect(await reader.recent(ctx,principal,center)).toEqual([]);
 await db.prepare("UPDATE centers SET time_zone='UTC' WHERE id=?").bind(center).run();
 expect(await search()).toEqual([]);
 await expect(store.transition(ctx,principal,{action:"CHECK_IN",centerId:center,personId:person,guestId:guest,idempotencyKey:"unsupported-zone",expectedGuestVersion:1,expectedPersonVersion:1})).rejects.toThrow();
 await db.prepare("UPDATE centers SET time_zone='Asia/Ho_Chi_Minh' WHERE id=?").bind(center).run();
 expect(await reader.search(ctx,principal,center,"%")).toEqual([]);
 await expect(reader.search(ctx,principal,other,"Synthetic Guest")).rejects.toThrow();
 await revoke();expect(await search()).toEqual([{...expectedRead,allowedAction:null}]);await restore();
 await db.prepare("DELETE FROM access_role_permissions WHERE role_id=? AND permission_id=?").bind(role,viewPermission).run();
 await expect(search()).rejects.toThrow();
 await db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)").bind(role,viewPermission,at).run();
 const entry={action:"CHECK_IN",centerId:center,personId:person,guestId:guest,idempotencyKey:"qa-entry",expectedGuestVersion:1,expectedPersonVersion:1} as const;
 const count=async(t:string)=>(await db.prepare("SELECT count(*) n FROM "+t).first<{n:number}>())?.n;
 const originalAudit=await count("audit_events");
 await expect(store.transition(ctx,{...principal,staffMemberId:createCanonicalId<"staff_member">()},entry)).rejects.toThrow();
 const revokedDb={prepare:(q:string)=>db.prepare(q),batch:async(stmts:D1PreparedStatement[])=>{await revoke();return db.batch(stmts)}} as unknown as D1Database;
 const revokedStore=new GuestHouseVisitStoreCandidate(revokedDb,()=>new Date(now));
 await expect(revokedStore.transition(ctx,principal,entry)).rejects.toThrow();
 expect(await count("pinoria_guest_house_visits")).toBe(0);expect(await count("pinoria_guest_house_visit_receipts")).toBe(0);expect(await count("audit_events")).toBe(originalAudit);
 await restore();
 await expect(store.transition(ctx,principal,{...entry,centerId:other})).rejects.toThrow();
 await expect(store.transition(ctx,principal,{...entry,expectedPersonVersion:2})).rejects.toThrow();
 expect(await count("pinoria_guest_house_visits")).toBe(0);
 expect(await count("audit_events")).toBe(originalAudit);
 await db.prepare("CREATE TRIGGER fail_guest_audit BEFORE INSERT ON audit_events WHEN NEW.action='PINORIA_GUEST_HOUSE_CHECKED_IN' BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END;").run();
 await expect(store.transition(ctx,principal,entry)).rejects.toThrow();
 expect(await count("pinoria_guest_house_visits")).toBe(0);
 expect(await count("pinoria_guest_house_visit_receipts")).toBe(0);
 expect(await count("audit_events")).toBe(originalAudit);
 await db.prepare("DROP TRIGGER fail_guest_audit").run();
 const arrival=await store.transition(ctx,principal,entry);
 expect(arrival.version).toBe(1);expect(arrival.replayed).toBe(false);
 const openRead={...expectedRead,visitState:"OPEN",openVisit:{id:arrival.visitId,checkedInAt:at,version:1},allowedAction:"CHECK_OUT"};
 expect(await search()).toEqual([openRead]);
 expect(await reader.recent(ctx,principal,center)).toEqual([openRead]);
 await revoke();await expect(store.transition(ctx,principal,entry)).rejects.toThrow();await restore();
 expect(await store.transition(ctx,principal,entry)).toEqual({...arrival,replayed:true});
 await expect(store.transition(ctx,principal,{...entry,idempotencyKey:"duplicate-entry"})).rejects.toThrow();
 await expect(store.transition(ctx,principal,{...entry,expectedGuestVersion:2})).rejects.toThrow();
 const linkedStudent=createCanonicalId();
 await db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(linkedStudent,at,at).run();
 await db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,recorded_by_user_id,check_in_reason,created_at,updated_at,version) VALUES(?,?,?,?,?,'Synthetic conflicting Student',?,?,1)").bind(createCanonicalId(),linkedStudent,center,at,actor,at,at).run();
 await expect(db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(linkedStudent,person,at).run()).rejects.toThrow(/HOUSE_VISIT_ALREADY_OPEN/);
 await db.prepare("UPDATE centers SET time_zone='UTC' WHERE id=?").bind(center).run();
 expect(await search()).toEqual([{...openRead,entryEligible:false,adultEligibility:"ENTRY_VERIFIED"}]);
 now=out;
 const exit:GuestVisitCommand={action:"CHECK_OUT",centerId:center,personId:person,guestId:guest,idempotencyKey:"qa-exit",expectedVisitId:arrival.visitId,expectedVersion:1,reason:"Guest departed"};
 await expect(store.transition(ctx,principal,{...exit,expectedVisitId:createCanonicalId()})).rejects.toThrow();
 expect(await count("audit_events")).toBe((originalAudit??0)+1);
 const departure=await store.transition(ctx,principal,exit);
 expect(departure.version).toBe(2);expect(departure.visitId).toBe(arrival.visitId);
 expect(await search()).toEqual([]);expect(await reader.recent(ctx,principal,center)).toEqual([]);
 await db.prepare("UPDATE centers SET time_zone='Asia/Ho_Chi_Minh' WHERE id=?").bind(center).run();
 expect(await search()).toEqual([expectedRead]);expect(await reader.recent(ctx,principal,center)).toEqual([expectedRead]);
 expect(await store.transition(ctx,principal,exit)).toEqual({...departure,replayed:true});
 expect(await store.transition(ctx,principal,entry)).toEqual({...arrival,replayed:true});
 await expect(store.transition(ctx,principal,{...exit,idempotencyKey:"duplicate-exit"})).rejects.toThrow();
 expect(await count("pinoria_guest_house_visit_receipts")).toBe(2);
 expect(await count("audit_events")).toBe((originalAudit??0)+2);
 expect(await db.prepare("SELECT * FROM student_visits WHERE id=?").bind(studentVisit).first()).toEqual(studentBefore);
 const after=await counts();
 for(const [table,n] of Object.entries(original))expect(after[table],table).toBe((n??0)+(table==="audit_events"?2:table==="student_profiles"||table==="student_visits"?1:0));
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
 // Founder selected-Center path in the real Workerd D1 binding. The second synthetic
 // Founder keeps the canonical last-Founder protection intact during revocation.
 const founder=createCanonicalId<"access_user">(),backup=createCanonicalId<"access_user">(),stranger=createCanonicalId<"access_user">();
 const founderRole=createCanonicalId(),founderAssignment=createCanonicalId(),backupAssignment=createCanonicalId();
 await db.batch([
  ...[founder,backup,stranger].map(id=>db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(id,at,at)),
  db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'founder','Founder','system','active',?,?)").bind(founderRole,at,at),
  ...[[founder,founderAssignment],[backup,backupAssignment]].map(([id,a])=>db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,effective_from,status,created_at) VALUES(?,?,?,'GLOBAL',?,'active',?)").bind(a,id,founderRole,"2020-01-01T00:00:00.000Z",at))
 ]);
 const founderPrincipal={...principal,userId:founder,staffMemberId:null,externalSubject:"synthetic-founder"};
 const founderContext:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:founder,subject:"synthetic-founder"}};
 const strangerPrincipal={...founderPrincipal,userId:stranger,externalSubject:"synthetic-stranger"};
 const strangerContext:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:stranger,subject:"synthetic-stranger"}};
 const founderSearch=()=>reader.search(founderContext,founderPrincipal,center,"Synthetic Guest");
 for(const op of ["READ","TRANSITION","REPLAY"] as const)await admission.authorize(founderContext,founderPrincipal,center,op);
 await expect(admission.authorize(strangerContext,strangerPrincipal,center,"READ")).rejects.toThrow();
 await expect(admission.authorize({...founderContext,environment:"staging"},founderPrincipal,center,"READ")).rejects.toThrow();
 const founderEntry={...entry,idempotencyKey:"founder-entry"};
 const removeFounder=()=>db.prepare("UPDATE access_role_assignments SET status='removed' WHERE id=?").bind(founderAssignment).run();
 const restoreFounder=()=>db.prepare("UPDATE access_role_assignments SET status='active' WHERE id=?").bind(founderAssignment).run();
 expect(await founderSearch()).toEqual([expectedRead]);
 expect(await reader.search(founderContext,founderPrincipal,other,"Synthetic Guest")).toEqual([]);
 await expect(reader.search(strangerContext,strangerPrincipal,center,"Synthetic Guest")).rejects.toThrow();
 await expect(reader.search(founderContext,{...founderPrincipal,staffMemberId:staff},center,"Synthetic Guest")).rejects.toThrow();
 await expect(reader.search({...founderContext,environment:"staging"},founderPrincipal,center,"Synthetic Guest")).rejects.toThrow();
 await db.prepare("UPDATE centers SET status='inactive' WHERE id=?").bind(center).run();
 await expect(founderSearch()).rejects.toThrow();
 await db.prepare("UPDATE centers SET status='active' WHERE id=?").bind(center).run();
 await db.prepare("UPDATE access_permissions SET allowed_scopes_json=? WHERE id=?").bind(JSON.stringify(["GLOBAL"]),viewPermission).run();
 await expect(founderSearch()).rejects.toThrow();
 await db.prepare("UPDATE access_permissions SET allowed_scopes_json=? WHERE id=?").bind(JSON.stringify(["CENTER"]),viewPermission).run();
 await db.prepare("UPDATE access_permissions SET allowed_scopes_json=? WHERE id=?").bind(JSON.stringify(["GLOBAL"]),permission).run();
 expect(await founderSearch()).toEqual([{...expectedRead,allowedAction:null}]);
 await expect(store.transition(founderContext,founderPrincipal,founderEntry)).rejects.toThrow();
 await db.prepare("UPDATE access_permissions SET allowed_scopes_json=? WHERE id=?").bind(JSON.stringify(["CENTER"]),permission).run();
 now="2026-11-30T10:00:00.000Z";
 const founderRaceDb={prepare:(q:string)=>db.prepare(q),batch:async(stmts:D1PreparedStatement[])=>{await removeFounder();return db.batch(stmts)}} as unknown as D1Database;
 const founderRace=new GuestHouseVisitStoreCandidate(founderRaceDb,()=>new Date(now));
 await expect(founderRace.transition(founderContext,founderPrincipal,founderEntry)).rejects.toThrow();
 expect(await count("pinoria_guest_house_visit_receipts")).toBe(2);
 expect(await count("audit_events")).toBe((originalAudit??0)+2);
 await expect(founderSearch()).rejects.toThrow();
 await restoreFounder();
 const founderArrival=await store.transition(founderContext,founderPrincipal,founderEntry);
 expect(founderArrival.version).toBe(1);expect(founderArrival.replayed).toBe(false);
 expect(await founderSearch()).toEqual([{...openRead,openVisit:{id:founderArrival.visitId,checkedInAt:now,version:1}}]);
 await removeFounder();
 await expect(store.transition(founderContext,founderPrincipal,founderEntry)).rejects.toThrow();
 await restoreFounder();
 expect(await store.transition(founderContext,founderPrincipal,founderEntry)).toEqual({...founderArrival,replayed:true});
 now="2026-11-30T11:00:00.000Z";
 const founderExit={...exit,idempotencyKey:"founder-exit",expectedVisitId:founderArrival.visitId};
 const founderDeparture=await store.transition(founderContext,founderPrincipal,founderExit);
 expect(founderDeparture.version).toBe(2);expect(founderDeparture.visitId).toBe(founderArrival.visitId);
 expect(await count("pinoria_guest_house_visit_receipts")).toBe(4);
 expect(await count("audit_events")).toBe((originalAudit??0)+4);
 expect(await db.prepare("SELECT * FROM student_visits WHERE id=?").bind(studentVisit).first()).toEqual(studentBefore);
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
 // Real authenticated TOS dispatcher with the same isolated migrated binding.
 const routeEnv={...env,DB:db,APP_ENV:"development" as const} as Env;
 const base="pinoria/house/guests/";
 const request=(method:string,action:string,body:Record<string,unknown>,idempotencyKey?:string)=>({
  method,path:base+action,body,...(idempotencyKey?{idempotencyKey}:{})
 });
 const call=(method:string,action:string,body:Record<string,unknown>,key?:string)=>executeTosLearningAsPrincipal(routeEnv,request(method,action,body,key),principal);
 const scoped={centerId:center,personId:person,guestId:guest};
 const transportEntry={...scoped,expectedGuestVersion:1,expectedPersonVersion:1};
 const searched=await call("GET","search",{centerId:center,query:"Synthetic Guest"});
 expect(searched.status).toBe(200);expect(searched.body).toEqual({data:[expectedRead]});
 expect((await call("GET","search",{centerId:other,query:"Synthetic Guest"})).status).toBe(403);
 expect((await call("POST","check-in",{...transportEntry,actorId:founder},"injected")).status).toBe(400);
 for(const environment of ["staging","production"] as const){
  const closed=await executeTosLearningAsPrincipal({...routeEnv,APP_ENV:environment},request("POST","check-in",transportEntry,"not-admitted"),principal);
  expect(closed.status).toBe(403);
 }
 const inResult=await call("POST","check-in",transportEntry,"transport-entry");
 expect(inResult.status).toBe(201);
 const arrived=(inResult.body as {data:GuestVisitReceipt}).data;
 expect(arrived).toMatchObject({...scoped,action:"CHECK_IN",version:1,replayed:false});
 const replay=await call("POST","check-in",transportEntry,"transport-entry");
 expect(replay.status).toBe(201);expect(replay.body).toEqual({data:{...arrived,replayed:true}});
 expect((await call("POST","check-in",transportEntry,"second-entry")).status).toBe(409);
 const transportExit={...scoped,expectedVisitId:arrived.visitId,expectedVersion:1,verifiedAdultExit:true,reason:"Verified adult departure"};
 expect((await call("POST","check-out",{...transportExit,verifiedAdultExit:false},"unverified")).status).toBe(400);
 const outResult=await call("POST","check-out",transportExit,"transport-exit");
 expect(outResult.status).toBe(200);
 expect(outResult.body).toMatchObject({data:{...scoped,visitId:arrived.visitId,action:"CHECK_OUT",version:2,replayed:false}});
 expect(await count("pinoria_guest_house_visit_receipts")).toBe(6);
 expect(await count("audit_events")).toBe((originalAudit??0)+6);
 expect(await db.prepare("SELECT * FROM student_visits WHERE id=?").bind(studentVisit).first()).toEqual(studentBefore);
 // Synthetic provider configuration only; no live flag or Staging binding.
 const enabled={...routeEnv,APP_ENV:"staging" as const,GUEST_HOUSE_VISIT_MODE:"GUEST_V1"} as Env;
 const stageCall=(method:string,action:string,body:Record<string,unknown>,key?:string)=>executeTosLearningAsPrincipal(enabled,request(method,action,body,key),principal);
 for(const mode of ["HOLD","GUEST_V1 ",""]){
  const denied=await executeTosLearningAsPrincipal({...enabled,GUEST_HOUSE_VISIT_MODE:mode} as Env,request("POST","check-in",transportEntry,"disabled-mode"),principal);
  expect(denied.status).toBe(403);
 }
 const production=await executeTosLearningAsPrincipal({...enabled,APP_ENV:"production"},request("POST","check-in",transportEntry,"disabled-prod"),principal);
 expect(production.status).toBe(403);
 expect((await stageCall("GET","search",{centerId:other,query:"Synthetic Guest"})).status).toBe(403);
 expect((await stageCall("POST","check-in",{...transportEntry,mode:"GUEST_V1"},"forged-mode")).status).toBe(400);
 const stageEntry=await stageCall("POST","check-in",transportEntry,"stage-entry");
 expect(stageEntry.status).toBe(201);
 const staged=(stageEntry.body as {data:GuestVisitReceipt}).data;
 expect(staged).toMatchObject({...scoped,action:"CHECK_IN",version:1,replayed:false});
 const stageExit={...scoped,expectedVisitId:staged.visitId,expectedVersion:1,verifiedAdultExit:true,reason:"Verified adult departure"};
 const stageDeparture=await stageCall("POST","check-out",stageExit,"stage-exit");
 expect(stageDeparture.status).toBe(200);
 const confirmedStageExit=(stageDeparture.body as {data:GuestVisitReceipt}).data;
 expect(confirmedStageExit).toMatchObject({...scoped,visitId:staged.visitId,action:"CHECK_OUT",version:2,replayed:false});
 expect((await stageCall("POST","check-out",stageExit,"stage-exit")).body).toEqual({data:{...confirmedStageExit,replayed:true}});
 expect(await count("pinoria_guest_house_visit_receipts")).toBe(8);
 expect(await count("audit_events")).toBe((originalAudit??0)+8);
 expect(await db.prepare("SELECT environment FROM audit_events WHERE id=?").bind(confirmedStageExit.auditEventId).first()).toEqual({environment:"staging"});
 expect(await db.prepare("SELECT * FROM student_visits WHERE id=?").bind(studentVisit).first()).toEqual(studentBefore);
},120_000);
