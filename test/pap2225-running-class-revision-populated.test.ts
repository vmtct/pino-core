/// <reference types="vite/client" />
import {applyD1Migrations,env} from "cloudflare:test";
import type {D1Migration} from "@cloudflare/vitest-pool-workers";
import {expect,it} from "vitest";
import draft from "../docs/features/approved/running-class-revision-migration-draft.sql?raw";
import {createRequestContext,type RequestContext} from "../src/app/request-context";
import {PathProgramService} from "../src/modules/catalog/application/path-program-service";
import {LearningSpaceService} from "../src/modules/delivery/application/learning-space-service";
import {RunningClassService,type RunningClassInput} from "../src/modules/delivery/application/running-class-service";
import {SessionService} from "../src/modules/delivery/application/session-service";
import {RunningClassRevisionReader} from "../src/modules/delivery/application/running-class-revision-reader";
import {OccurrenceResolver} from "../src/modules/delivery/application/occurrence-resolver";
import {REVISION_OCCURRENCE_RESOLVER_VERSION} from "../src/modules/delivery/domain/occurrence";
import {createCanonicalId} from "../src/platform/ids/canonical-id";

it("PAP-2225 populated D1 rehearsal preserves Session, canonical CAS and create replay",async()=>{
 const e=env as typeof env & {TEST_MIGRATIONS:D1Migration[];MIGRATION_REHEARSAL_DB:D1Database};
 const db=e.MIGRATION_REHEARSAL_DB;
 await applyD1Migrations(db,e.TEST_MIGRATIONS);
 const userId=createCanonicalId<"access_user">(),centerId=createCanonicalId<"center">(),at=new Date().toISOString();
 await db.batch([
  db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at),
  db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(centerId,"rc-"+centerId,"RC rehearsal",at,at)
 ]);
 const ctx:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:userId,subject:"rc-rehearsal"}};
 const path=await new PathProgramService(db).create(ctx,{code:"rc-path",displayName:"RC Path"});
 const space=await new LearningSpaceService(db).create(ctx,{centerId,code:"rc-room",displayName:"RC Room",optimalConcurrentCapacity:10});
 const classes=new RunningClassService(db),sessions=new SessionService(db);
 const input:RunningClassInput={centerId,pathProgramId:path.id,learningSpaceId:space.id,operationalName:"Original",weekdayIso:3,windowStartsLocal:"18:00",windowEndsLocal:"19:30",deliveryTopology:"FIXED_COHORT",optimalConcurrentCapacity:8,status:"ACTIVE"};
 const original=await classes.create(ctx,input);
 const made=await sessions.materializeRecurring(ctx,{runningClassId:original.id,localDate:"2026-09-02",asOfEffectiveInstant:new Date(Date.now()+1000).toISOString(),createdByUserId:userId,idempotencyKeyHash:"d".repeat(64),requestFingerprint:"e".repeat(64)});
 expect(made.outcome).toBe("MATERIALIZED");
 if(!made.session)throw Error("missing Session");
 const snapshot=await db.prepare("SELECT * FROM sessions WHERE id=?").bind(made.session.id).first();

 const queries=draft.split(/(?=^CREATE |^INSERT )/m).map(s=>s.trim()).filter(s=>/^(CREATE|INSERT) /.test(s));
 expect(queries).toHaveLength(8);
 const stamp="SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now') at";
 const migration=await db.batch<{at:string}>([db.prepare(stamp),...queries.map(sql=>db.prepare(sql)),db.prepare(stamp)]);
 const before=migration[0]?.results[0]?.at,after=migration.at(-1)?.results[0]?.at;
 if(!before||!after)throw Error("missing D1 cutover bounds");
 const baseline=await db.prepare("SELECT version,origin,effective_at FROM running_class_revisions WHERE running_class_id=?").bind(original.id).first<{version:number;origin:string;effective_at:string}>();
 expect(baseline).toMatchObject({version:1,origin:"BASELINE"});
 const effective=baseline?.effective_at;
 if(!effective)throw Error("missing baseline effective timestamp");
 expect(effective>=before&&effective<=after).toBe(true);
 expect(await db.prepare("SELECT version FROM running_class_revisions WHERE running_class_id=? AND effective_at<?").bind(original.id,before).first()).toBeNull();
 const probe=await db.batch([db.prepare("CREATE TABLE rc_rehearsal_probe(id INTEGER PRIMARY KEY,v INTEGER)"),db.prepare("CREATE TABLE rc_rehearsal_probe_history(v INTEGER)"),db.prepare("CREATE TRIGGER rc_rehearsal_probe_capture AFTER UPDATE ON rc_rehearsal_probe BEGIN INSERT INTO rc_rehearsal_probe_history VALUES(NEW.v); END"),db.prepare("INSERT INTO rc_rehearsal_probe VALUES(1,1)"),db.prepare("UPDATE rc_rehearsal_probe SET v=2 WHERE id=1 AND v=1"),db.prepare("SELECT changes() affected")]);
 expect(probe[4]?.meta.changes).toBe(2);
 expect(probe[5]?.results).toEqual([{affected:1}]);
 const reader=new RunningClassRevisionReader(db);
 const baselineSelection=await reader.select(original.id,effective);
 expect(baselineSelection).toMatchObject({snapshot:original,effectiveAt:effective,origin:"BASELINE",currentVersion:1});
 await expect(reader.select(original.id,"2000-01-01T00:00:00.000Z")).rejects.toMatchObject({httpStatus:409});
 await expect(reader.select(createCanonicalId<"running_class">(),effective)).rejects.toMatchObject({httpStatus:404});
 await expect(reader.select(original.id,"invalid")).rejects.toMatchObject({httpStatus:400});
 // Wait for a strictly later DB clock instant so the old version has a nonempty effective interval.
 const later=async()=>{for(let i=0;i<100;i++){const stampRow=await db.prepare(stamp).first<{at:string}>();if(stampRow&&stampRow.at>effective)return;await new Promise(resolve=>setTimeout(resolve,2));}throw Error("D1 clock did not advance");};
 await later();
 const updated=await classes.updateInline(ctx,original.id,{expectedVersion:1,operationalName:"Revised",optimalConcurrentCapacity:9});
 expect(updated.version).toBe(2);
 const currentSelection=await reader.select(original.id,"2099-01-01T00:00:00.000Z");
 expect(currentSelection).toMatchObject({snapshot:updated,origin:"UPDATE",currentVersion:2});
 expect(currentSelection.effectiveAt>effective).toBe(true);
 expect(await reader.select(original.id,effective)).toMatchObject({snapshot:original,origin:"BASELINE",currentVersion:2});
 const resolver=new OccurrenceResolver(db),request={runningClassId:original.id,localDate:"2026-09-09",requestedResolverVersion:REVISION_OCCURRENCE_RESOLVER_VERSION};
 const oldOccurrence=await resolver.resolve({...request,asOfEffectiveInstant:effective}),newOccurrence=await resolver.resolve({...request,asOfEffectiveInstant:currentSelection.effectiveAt});
 expect(oldOccurrence).toMatchObject({status:"PROJECTED",runningClassVersion:1,runningClassCapacity:{optimal:8},provenance:{runningClassEffectiveAt:effective,dependencyContext:"CURRENT_SPACE_BLOCK_CYCLE"}});
 expect(newOccurrence).toMatchObject({status:"PROJECTED",runningClassVersion:2,runningClassCapacity:{optimal:9},provenance:{runningClassEffectiveAt:currentSelection.effectiveAt,dependencyContext:"CURRENT_SPACE_BLOCK_CYCLE"}});
 await expect(resolver.resolve({...request,asOfEffectiveInstant:"2000-01-01T00:00:00.000Z"})).rejects.toMatchObject({httpStatus:409});
 const legacy=await resolver.resolve({runningClassId:original.id,localDate:request.localDate,asOfEffectiveInstant:effective});
 expect(legacy).toMatchObject({runningClassVersion:2,runningClassCapacity:{optimal:9}});
 await expect(classes.updateInline(ctx,original.id,{expectedVersion:1,operationalName:"Stale"})).rejects.toMatchObject({httpStatus:409});
 const rows=await db.prepare("SELECT version,origin,operational_name,optimal_concurrent_capacity FROM running_class_revisions WHERE running_class_id=? ORDER BY version").bind(original.id).all();
 expect(rows.results).toEqual([{version:1,origin:"BASELINE",operational_name:"Original",optimal_concurrent_capacity:8},{version:2,origin:"UPDATE",operational_name:"Revised",optimal_concurrent_capacity:9}]);
 const key={idempotencyKeyHash:"a".repeat(64),requestFingerprint:"b".repeat(64)},inactive={...input,status:"INACTIVE" as const,operationalName:"New"};
 const [a,b]=await Promise.all([classes.create(ctx,inactive,key),classes.create(ctx,inactive,key)]);
 expect(a).toEqual(b);
 expect((await db.prepare("SELECT version,origin,status FROM running_class_revisions WHERE running_class_id=?").bind(a.id).all()).results).toEqual([{version:1,origin:"CREATE",status:"INACTIVE"}]);
 expect(await db.prepare("SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='delivery.running_class_updated'").bind(original.id).first()).toEqual({count:1});
 expect(await db.prepare("SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='delivery.running_class_created'").bind(a.id).first()).toEqual({count:1});
 expect(await db.prepare("SELECT count(*) count FROM command_receipts WHERE subject_id=? AND command_scope='delivery.running_class.create'").bind(a.id).first()).toEqual({count:1});
 expect(await db.prepare("SELECT * FROM sessions WHERE id=?").bind(made.session.id).first()).toEqual(snapshot);
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},120000);
