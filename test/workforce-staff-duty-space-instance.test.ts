import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { DeliveryOperationalResponsibilitySessionProvider } from "../src/modules/delivery/application/operational-session-context-provider";
import { SessionService } from "../src/modules/delivery/application/session-service";
import { WorkforceOperationalSpaceTargetResolver } from "../src/modules/workforce/application/operational-space-target-resolver";
import { StaffDutySpaceInstanceService } from "../src/modules/workforce/application/staff-duty-space-instance-service";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB;
const at="2026-10-11T00:00:00.000Z";
const workDate="2026-10-13";

interface Fixture{
  userId:CanonicalId<"access_user">;centerId:CanonicalId<"center">;pathId:CanonicalId<"path_program">;assignmentId:CanonicalId<"shift_assignment">;
  spaceA:CanonicalId<"learning_space">;spaceB:CanonicalId<"learning_space">;
  classA:CanonicalId<"running_class">;classB:CanonicalId<"running_class">;
  sessionA:CanonicalId<"session">;sessionB:CanonicalId<"session">;
  responsibilityA:CanonicalId<"running_class_responsibility">;responsibilityB:CanonicalId<"running_class_responsibility">;
}

describe("PAP-464 SHIFT_SPACE DutyInstance materialization",()=>{
  it("dedupes two assigned RunningClasses sharing one Space into one immutable instance",async()=>{
    const f=await setupFixture(false),service=createService();
    const first=await service.materialize(createRequestContext("development"),{shiftAssignmentId:f.assignmentId,definitionRef:"TA_SPACE_SETUP",actorUserId:f.userId});
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({shiftAssignmentId:f.assignmentId,targetType:"SPACE",targetId:f.spaceA,dedupeScope:"SHIFT_SPACE",definitionRef:"TA_SPACE_SETUP"});
    expect(first[0]!.sources.map(source=>source.runningClassId).sort()).toEqual([f.classA,f.classB].sort());
    expect(first[0]!.sources.map(source=>source.sessionId).sort()).toEqual([f.sessionA,f.sessionB].sort());

    const replay=await service.materialize(createRequestContext("development"),{shiftAssignmentId:f.assignmentId,definitionRef:"TA_SPACE_SETUP",actorUserId:f.userId});
    expect(replay).toHaveLength(1);
    expect(replay[0]!.id).toBe(first[0]!.id);
    const instanceCount=await db.prepare(`SELECT count(*) count FROM workforce_staff_duty_instances WHERE shift_assignment_id=? AND definition_ref='TA_SPACE_SETUP'`).bind(f.assignmentId).first<{count:number}>();
    const sourceCount=await db.prepare(`SELECT count(*) count FROM workforce_staff_duty_instance_sources WHERE duty_instance_id=?`).bind(first[0]!.id).first<{count:number}>();
    expect(Number(instanceCount!.count)).toBe(1);expect(Number(sourceCount!.count)).toBe(2);
  });

  it("creates one instance per Space and keeps definition identity explicit",async()=>{
    const f=await setupFixture(true),service=createService();
    const setup=await service.materialize(createRequestContext("development"),{shiftAssignmentId:f.assignmentId,definitionRef:"TA_SPACE_SETUP",actorUserId:f.userId});
    expect(setup.map(item=>item.targetId).sort()).toEqual([f.spaceA,f.spaceB].sort());
    const closeout=await service.materialize(createRequestContext("development"),{shiftAssignmentId:f.assignmentId,definitionRef:"SPACE_CLOSEOUT",actorUserId:f.userId});
    expect(closeout).toHaveLength(2);
    expect(new Set([...setup,...closeout].map(item=>item.id)).size).toBe(4);
  });

  it("never retargets a materialized instance from current RunningClass room drift",async()=>{
    const f=await setupFixture(false),service=createService();
    const first=await service.materialize(createRequestContext("development"),{shiftAssignmentId:f.assignmentId,definitionRef:"TA_SPACE_SETUP",actorUserId:f.userId});
    await db.prepare(`UPDATE running_classes SET learning_space_id=?,version=version+1,updated_at=? WHERE id IN (?,?)`).bind(f.spaceB,"2026-10-11T01:00:00.000Z",f.classA,f.classB).run();
    const replay=await service.materialize(createRequestContext("development"),{shiftAssignmentId:f.assignmentId,definitionRef:"TA_SPACE_SETUP",actorUserId:f.userId});
    expect(replay).toHaveLength(1);expect(replay[0]!.id).toBe(first[0]!.id);expect(replay[0]!.targetId).toBe(f.spaceA);
  });

  it("protects DutyInstance and source provenance from update/delete rewrites",async()=>{
    const f=await setupFixture(false),service=createService();
    const [instance]=await service.materialize(createRequestContext("development"),{shiftAssignmentId:f.assignmentId,definitionRef:"TA_SPACE_SETUP",actorUserId:f.userId});
    await expect(db.prepare(`UPDATE workforce_staff_duty_instances SET definition_ref='MUTATED' WHERE id=?`).bind(instance!.id).run()).rejects.toThrow("WORKFORCE_STAFF_DUTY_INSTANCE_IMMUTABLE");
    await expect(db.prepare(`DELETE FROM workforce_staff_duty_instance_sources WHERE duty_instance_id=?`).bind(instance!.id).run()).rejects.toThrow("WORKFORCE_STAFF_DUTY_SOURCE_IMMUTABLE");
  });
  it("keeps identical definition+Space distinct across ShiftAssignments",async()=>{
    const f=await setupFixture(false),service=createService();
    const [first]=await service.materialize(createRequestContext("development"),{shiftAssignmentId:f.assignmentId,definitionRef:"TA_SPACE_SETUP",actorUserId:f.userId});
    const row=await db.prepare(`SELECT shift_template_id FROM workforce_shift_assignments WHERE id=?`).bind(f.assignmentId).first<{shift_template_id:string}>();
    const staff2=createCanonicalId<"staff_member">(),assignment2=createCanonicalId<"shift_assignment">(),instance2=createCanonicalId<"staff_duty_instance">();
    await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'PAP464 second staff','active',?,?)`).bind(staff2,at,at).run();
    await db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`).bind(assignment2,staff2,f.centerId,workDate,row!.shift_template_id,`${workDate}T17:30`,`${workDate}T21:00`,JSON.stringify({sourceType:'SHIFT_TEMPLATE',shiftTemplateId:row!.shift_template_id}),f.userId,at,f.userId,at,at,at).run();
    await db.prepare(`INSERT INTO workforce_staff_duty_instances(id,shift_assignment_id,staff_member_id,center_id,work_date,definition_ref,target_type,target_id,dedupe_scope,created_by_user_id,created_at) VALUES(?,?,?,?,?,'TA_SPACE_SETUP','SPACE',?,'SHIFT_SPACE',?,?)`).bind(instance2,assignment2,staff2,f.centerId,workDate,f.spaceA,f.userId,at).run();
    expect(instance2).not.toBe(first!.id);
    const rows=await db.prepare(`SELECT id FROM workforce_staff_duty_instances WHERE definition_ref='TA_SPACE_SETUP' AND target_id=? AND shift_assignment_id IN (?,?)`).bind(f.spaceA,f.assignmentId,assignment2).all<{id:string}>();
    expect(rows.results).toHaveLength(2);
  });

  it("fails closed when persisted DutyInstance context disagrees with its ShiftAssignment",async()=>{
    const f=await setupFixture(false),bad=createCanonicalId<"staff_duty_instance">();
    await expect(db.prepare(`INSERT INTO workforce_staff_duty_instances(id,shift_assignment_id,staff_member_id,center_id,work_date,definition_ref,target_type,target_id,dedupe_scope,created_by_user_id,created_at) VALUES(?,?,?,?,?,'TA_SPACE_SETUP','SPACE',?,'SHIFT_SPACE',?,?)`).bind(bad,f.assignmentId,createCanonicalId<"staff_member">(),f.centerId,workDate,f.spaceA,f.userId,at).run()).rejects.toThrow("WORKFORCE_STAFF_DUTY_SHIFT_CONTEXT_INVALID");
  });

  it("keeps assigned replacement Sessions inside ShiftTemplate when outside CUSTOM_RANGE",async()=>{
    const f=await setupFixture(true),context=createRequestContext("development");
    const custom=await createCustomCoverageAssignment(f,workDate+"T18:00",workDate+"T20:00");
    const sessions=new SessionService(db,undefined,()=>new Date("2026-10-11T04:45:00.000Z"));
    await sessions.cancel(context,f.sessionB,{expectedVersion:1,cancelledByUserId:f.userId,reason:"Move replacement outside finalized coverage"});
    const replacement=await sessions.createStandalone(context,{centerId:f.centerId,pathProgramId:f.pathId,learningSpaceId:f.spaceB,localDate:workDate,windowStartsLocal:"20:00",windowEndsLocal:"20:30",replacementForSessionId:f.sessionB,createdByUserId:f.userId});
    const resolver=new WorkforceOperationalSpaceTargetResolver(db,new DeliveryOperationalResponsibilitySessionProvider(db));
    const resolution=await resolver.resolve(custom.responsibilityId);
    expect(resolution.targets).toHaveLength(1);
    expect(resolution.targets[0]).toMatchObject({sessionId:replacement.id,rootSessionId:f.sessionB});
    expect(resolution.exclusions).not.toContainEqual({sessionId:replacement.id,rootSessionId:f.sessionB,reason:"OUTSIDE_ASSIGNMENT_COVERAGE"});
    const service=new StaffDutySpaceInstanceService(db,resolver,()=>new Date("2026-10-11T05:00:00.000Z"));
    await expect(service.materialize(context,{shiftAssignmentId:custom.assignmentId,definitionRef:"TA_SPACE_SETUP",actorUserId:f.userId})).resolves.toHaveLength(1);
  });

  it("persists an authorized DutyInstance outside custom hours without extending the assignment",async()=>{
    const f=await setupFixture(true),context=createRequestContext("development");
    const custom=await createCustomCoverageAssignment(f,workDate+"T18:00",workDate+"T20:00");
    const sessions=new SessionService(db,undefined,()=>new Date("2026-10-11T04:46:00.000Z"));
    await sessions.cancel(context,f.sessionB,{expectedVersion:1,cancelledByUserId:f.userId,reason:"Move replacement outside finalized coverage"});
    const replacement=await sessions.createStandalone(context,{centerId:f.centerId,pathProgramId:f.pathId,learningSpaceId:f.spaceB,localDate:workDate,windowStartsLocal:"20:00",windowEndsLocal:"20:30",replacementForSessionId:f.sessionB,createdByUserId:f.userId});
    const row=await db.prepare(`SELECT shift_template_id FROM workforce_shift_assignments WHERE id=?`).bind(custom.assignmentId).first<{shift_template_id:string}>();
    const resolver={
      resolve:()=>Promise.resolve({
        responsibilityId:custom.responsibilityId,shiftAssignmentId:custom.assignmentId,runningClassId:f.classB,centerId:f.centerId,workDate,
        targets:[{responsibilityId:custom.responsibilityId,shiftAssignmentId:custom.assignmentId,shiftTemplateId:parseCanonicalId<"shift_template">(row!.shift_template_id),roleType:"TEACHING_ASSISTANT" as const,runningClassId:f.classB,rootSessionId:f.sessionB,sessionId:replacement.id,replacementForSessionId:f.sessionB,replacementDepth:1,learningSpaceId:f.spaceB,centerId:f.centerId,workDate,scheduledStartsLocal:workDate+"T20:00",scheduledEndsLocal:workDate+"T20:30"}],
        exclusions:[],
      }),
    } as unknown as WorkforceOperationalSpaceTargetResolver;
    const service=new StaffDutySpaceInstanceService(db,resolver,()=>new Date("2026-10-11T05:00:00.000Z"));
    await expect(service.materialize(context,{shiftAssignmentId:custom.assignmentId,definitionRef:"TA_SPACE_SETUP",actorUserId:f.userId}))
      .resolves.toHaveLength(1);
    const count=await db.prepare(`SELECT count(*) count FROM workforce_staff_duty_instances WHERE shift_assignment_id=?`).bind(custom.assignmentId).first<{count:number}>();
    expect(Number(count!.count)).toBe(1);
    const hours=await db.prepare("SELECT effective_start_local,effective_end_local FROM workforce_shift_assignments WHERE id=?").bind(custom.assignmentId).first();
    expect(hours).toMatchObject({effective_start_local:workDate+"T18:00",effective_end_local:workDate+"T20:00"});
  });

  it("rolls back when replacement lineage becomes ambiguous after resolution but before persistence",async()=>{
    const f=await setupFixture(false),context=createRequestContext("development");
    const sessions=new SessionService(db,undefined,()=>new Date("2026-10-11T04:50:00.000Z"));
    await sessions.cancel(context,f.sessionA,{expectedVersion:1,cancelledByUserId:f.userId,reason:"Activate replacement lineage"});
    await sessions.createStandalone(context,{centerId:f.centerId,pathProgramId:f.pathId,learningSpaceId:f.spaceA,localDate:workDate,windowStartsLocal:"18:00",windowEndsLocal:"19:00",replacementForSessionId:f.sessionA,createdByUserId:f.userId});
    const baseResolver=new WorkforceOperationalSpaceTargetResolver(db,new DeliveryOperationalResponsibilitySessionProvider(db));
    let injected=false;
    const resolver={
      resolve:async(responsibilityId:Parameters<WorkforceOperationalSpaceTargetResolver["resolve"]>[0])=>{
        const resolved=await baseResolver.resolve(responsibilityId);
        if(!injected&&resolved.runningClassId===f.classA){
          injected=true;
          await sessions.createStandalone(context,{centerId:f.centerId,pathProgramId:f.pathId,learningSpaceId:f.spaceA,localDate:workDate,windowStartsLocal:"18:10",windowEndsLocal:"19:10",replacementForSessionId:f.sessionA,createdByUserId:f.userId});
        }
        return resolved;
      },
    } as WorkforceOperationalSpaceTargetResolver;
    const service=new StaffDutySpaceInstanceService(db,resolver,()=>new Date("2026-10-11T05:00:00.000Z"));
    await expect(service.materialize(context,{shiftAssignmentId:f.assignmentId,definitionRef:"TA_SPACE_SETUP",actorUserId:f.userId}))
      .rejects.toThrow("WORKFORCE_STAFF_DUTY_SOURCE_LINEAGE_NOT_UNIQUE");
    const instanceCount=await db.prepare(`SELECT count(*) count FROM workforce_staff_duty_instances WHERE shift_assignment_id=?`).bind(f.assignmentId).first<{count:number}>();
    expect(Number(instanceCount!.count)).toBe(0);
  });

  it("rolls back when a wrong-date live replacement sibling appears after resolution",async()=>{
    const f=await setupFixture(false),context=createRequestContext("development");
    const sessions=new SessionService(db,undefined,()=>new Date("2026-10-11T04:52:00.000Z"));
    await sessions.cancel(context,f.sessionA,{expectedVersion:1,cancelledByUserId:f.userId,reason:"Activate replacement lineage"});
    await sessions.createStandalone(context,{centerId:f.centerId,pathProgramId:f.pathId,learningSpaceId:f.spaceA,localDate:workDate,windowStartsLocal:"18:00",windowEndsLocal:"19:00",replacementForSessionId:f.sessionA,createdByUserId:f.userId});
    const baseResolver=new WorkforceOperationalSpaceTargetResolver(db,new DeliveryOperationalResponsibilitySessionProvider(db));
    let injected=false;
    const resolver={
      resolve:async(responsibilityId:Parameters<WorkforceOperationalSpaceTargetResolver["resolve"]>[0])=>{
        const resolved=await baseResolver.resolve(responsibilityId);
        if(!injected&&resolved.runningClassId===f.classA){
          injected=true;
          await sessions.createStandalone(context,{centerId:f.centerId,pathProgramId:f.pathId,learningSpaceId:f.spaceA,localDate:"2026-10-14",windowStartsLocal:"18:10",windowEndsLocal:"19:10",replacementForSessionId:f.sessionA,createdByUserId:f.userId});
        }
        return resolved;
      },
    } as WorkforceOperationalSpaceTargetResolver;
    const service=new StaffDutySpaceInstanceService(db,resolver,()=>new Date("2026-10-11T05:00:00.000Z"));
    await expect(service.materialize(context,{shiftAssignmentId:f.assignmentId,definitionRef:"TA_SPACE_SETUP",actorUserId:f.userId}))
      .rejects.toThrow("WORKFORCE_STAFF_DUTY_SOURCE_LINEAGE_NOT_UNIQUE");
    const instanceCount=await db.prepare(`SELECT count(*) count FROM workforce_staff_duty_instances WHERE shift_assignment_id=?`).bind(f.assignmentId).first<{count:number}>();
    expect(Number(instanceCount!.count)).toBe(0);
  });

  it("rolls back when a wrong-Center live replacement sibling appears after resolution",async()=>{
    const f=await setupFixture(false),context=createRequestContext("development");
    const otherCenter=createCanonicalId<"center">(),otherSpace=createCanonicalId<"learning_space">();
    await db.batch([
      db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'PAP464 Other','Asia/Ho_Chi_Minh','active',?,?)`).bind(otherCenter,`pap464-other-${otherCenter.slice(-6)}`,at,at),
      db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,'PAP464 Other',6,8,'ACTIVE',1,?,?)`).bind(otherSpace,otherCenter,`other-${otherSpace.slice(-6)}`,at,at),
    ]);
    const sessions=new SessionService(db,undefined,()=>new Date("2026-10-11T04:53:00.000Z"));
    await sessions.cancel(context,f.sessionA,{expectedVersion:1,cancelledByUserId:f.userId,reason:"Activate replacement lineage"});
    await sessions.createStandalone(context,{centerId:f.centerId,pathProgramId:f.pathId,learningSpaceId:f.spaceA,localDate:workDate,windowStartsLocal:"18:00",windowEndsLocal:"19:00",replacementForSessionId:f.sessionA,createdByUserId:f.userId});
    const baseResolver=new WorkforceOperationalSpaceTargetResolver(db,new DeliveryOperationalResponsibilitySessionProvider(db));
    let injected=false;
    const resolver={
      resolve:async(responsibilityId:Parameters<WorkforceOperationalSpaceTargetResolver["resolve"]>[0])=>{
        const resolved=await baseResolver.resolve(responsibilityId);
        if(!injected&&resolved.runningClassId===f.classA){
          injected=true;
          await sessions.createStandalone(context,{centerId:otherCenter,pathProgramId:f.pathId,learningSpaceId:otherSpace,localDate:workDate,windowStartsLocal:"18:10",windowEndsLocal:"19:10",replacementForSessionId:f.sessionA,createdByUserId:f.userId});
        }
        return resolved;
      },
    } as WorkforceOperationalSpaceTargetResolver;
    const service=new StaffDutySpaceInstanceService(db,resolver,()=>new Date("2026-10-11T05:00:00.000Z"));
    await expect(service.materialize(context,{shiftAssignmentId:f.assignmentId,definitionRef:"TA_SPACE_SETUP",actorUserId:f.userId}))
      .rejects.toThrow("WORKFORCE_STAFF_DUTY_SOURCE_LINEAGE_NOT_UNIQUE");
    const instanceCount=await db.prepare(`SELECT count(*) count FROM workforce_staff_duty_instances WHERE shift_assignment_id=?`).bind(f.assignmentId).first<{count:number}>();
    expect(Number(instanceCount!.count)).toBe(0);
  });

  it("rolls back when persisted source lineage traverses an out-of-date intermediate after resolution",async()=>{
    const f=await setupFixture(false),context=createRequestContext("development");
    const baseResolver=new WorkforceOperationalSpaceTargetResolver(db,new DeliveryOperationalResponsibilitySessionProvider(db));
    const baseline=await baseResolver.resolve(f.responsibilityA);
    const baselineTarget=baseline.targets.find(target=>target.sessionId===f.sessionA)!;
    const sessions=new SessionService(db,undefined,()=>new Date("2026-10-11T04:55:00.000Z"));
    await sessions.cancel(context,f.sessionA,{expectedVersion:1,cancelledByUserId:f.userId,reason:"Activate out-of-date intermediate"});
    const intermediate=await sessions.createStandalone(context,{centerId:f.centerId,pathProgramId:f.pathId,learningSpaceId:f.spaceA,localDate:"2026-10-14",windowStartsLocal:"18:00",windowEndsLocal:"19:00",replacementForSessionId:f.sessionA,createdByUserId:f.userId});
    await sessions.cancel(context,intermediate.id,{expectedVersion:1,cancelledByUserId:f.userId,reason:"Return lineage to duty date"});
    const leaf=await new SessionService(db,undefined,()=>new Date("2026-10-11T04:56:00.000Z")).createStandalone(context,{centerId:f.centerId,pathProgramId:f.pathId,learningSpaceId:f.spaceA,localDate:workDate,windowStartsLocal:"18:00",windowEndsLocal:"19:00",replacementForSessionId:intermediate.id,createdByUserId:f.userId});
    const resolver={
      resolve:async(responsibilityId:Parameters<WorkforceOperationalSpaceTargetResolver["resolve"]>[0])=>{
        if(responsibilityId!==f.responsibilityA)return baseResolver.resolve(responsibilityId);
        return{...baseline,targets:[{...baselineTarget,sessionId:leaf.id,replacementForSessionId:intermediate.id,replacementDepth:2,learningSpaceId:f.spaceA,centerId:f.centerId,workDate,scheduledStartsLocal:workDate+"T18:00",scheduledEndsLocal:workDate+"T19:00"}],exclusions:[]};
      },
    } as WorkforceOperationalSpaceTargetResolver;
    const service=new StaffDutySpaceInstanceService(db,resolver,()=>new Date("2026-10-11T05:00:00.000Z"));
    await expect(service.materialize(context,{shiftAssignmentId:f.assignmentId,definitionRef:"TA_SPACE_SETUP",actorUserId:f.userId}))
      .rejects.toThrow("WORKFORCE_STAFF_DUTY_SOURCE_LINEAGE_NOT_UNIQUE");
    const instanceCount=await db.prepare("SELECT count(*) count FROM workforce_staff_duty_instances WHERE shift_assignment_id=?").bind(f.assignmentId).first<{count:number}>();
    expect(Number(instanceCount!.count)).toBe(0);
  });

  it("rolls back a new DutyInstance when the ShiftAssignment cancels after resolution but before persistence",async()=>{
    const f=await setupFixture(false);
    const baseResolver=new WorkforceOperationalSpaceTargetResolver(db,new DeliveryOperationalResponsibilitySessionProvider(db));
    let cancelled=false;
    const resolver={
      resolve:async(responsibilityId:Parameters<WorkforceOperationalSpaceTargetResolver["resolve"]>[0])=>{
        const resolved=await baseResolver.resolve(responsibilityId);
        if(!cancelled){
          cancelled=true;
          await db.prepare(`UPDATE workforce_shift_assignments SET status='CANCELLED',cancelled_by_user_id=?,cancelled_at=?,cancellation_reason=?,cancellation_mutation_id=?,updated_at=? WHERE id=? AND status='ACTIVE'`)
            .bind(f.userId,"2026-10-11T05:00:01.000Z","Concurrent cancellation",createCanonicalId(),"2026-10-11T05:00:01.000Z",f.assignmentId).run();
        }
        return resolved;
      },
    } as WorkforceOperationalSpaceTargetResolver;
    const service=new StaffDutySpaceInstanceService(db,resolver,()=>new Date("2026-10-11T05:00:02.000Z"));

    await expect(service.materialize(createRequestContext("development"),{shiftAssignmentId:f.assignmentId,definitionRef:"TA_SPACE_SETUP",actorUserId:f.userId}))
      .rejects.toThrow("WORKFORCE_STAFF_DUTY_SHIFT_CONTEXT_INVALID");
    const instanceCount=await db.prepare(`SELECT count(*) count FROM workforce_staff_duty_instances WHERE shift_assignment_id=?`).bind(f.assignmentId).first<{count:number}>();
    const sourceCount=await db.prepare(`SELECT count(*) count FROM workforce_staff_duty_instance_sources s JOIN workforce_staff_duty_instances d ON d.id=s.duty_instance_id WHERE d.shift_assignment_id=?`).bind(f.assignmentId).first<{count:number}>();
    expect(Number(instanceCount!.count)).toBe(0);
    expect(Number(sourceCount!.count)).toBe(0);
  });
});

function createService(){const resolver=new WorkforceOperationalSpaceTargetResolver(db,new DeliveryOperationalResponsibilitySessionProvider(db));return new StaffDutySpaceInstanceService(db,resolver,()=>new Date("2026-10-11T05:00:00.000Z"));}

async function createCustomCoverageAssignment(f:Fixture,effectiveStartLocal:string,effectiveEndLocal:string):Promise<{assignmentId:CanonicalId<"shift_assignment">;responsibilityId:CanonicalId<"running_class_responsibility">}>{
  const staffId=createCanonicalId<"staff_member">(),assignmentId=createCanonicalId<"shift_assignment">(),responsibilityId=createCanonicalId<"running_class_responsibility">();
  const row=await db.prepare(`SELECT shift_template_id FROM workforce_shift_assignments WHERE id=?`).bind(f.assignmentId).first<{shift_template_id:string}>();
  await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'PAP464 custom coverage','active',?,?)`).bind(staffId,at,at).run();
  await db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','CUSTOM_RANGE',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`)
    .bind(assignmentId,staffId,f.centerId,workDate,row!.shift_template_id,effectiveStartLocal,effectiveEndLocal,JSON.stringify({sourceType:'MANAGER_CUSTOM',sessionIds:[f.sessionA,f.sessionB],runningClassIds:[f.classA,f.classB]}),f.userId,at,f.userId,at,at,at).run();
  await db.prepare(`INSERT INTO workforce_running_class_responsibilities(id,shift_assignment_id,role_type,running_class_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at) VALUES(?,?,'TEACHING_ASSISTANT',?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)`)
    .bind(responsibilityId,assignmentId,f.classB,f.userId,at,at,at).run();
  return{assignmentId,responsibilityId};
}

async function setupFixture(secondClassDifferentSpace:boolean):Promise<Fixture>{
  const context=createRequestContext("development"),bootstrap=await ensureFounderBootstrap(db,context,`pap464-${createCanonicalId().slice(-8)}@pino.invalid`),centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
  const pathId=createCanonicalId<"path_program">(),spaceA=createCanonicalId<"learning_space">(),spaceB=createCanonicalId<"learning_space">(),classA=createCanonicalId<"running_class">(),classB=createCanonicalId<"running_class">(),sessionA=createCanonicalId<"session">(),sessionB=createCanonicalId<"session">(),staffId=createCanonicalId<"staff_member">(),templateId=createCanonicalId<"shift_template">(),assignmentId=createCanonicalId<"shift_assignment">(),responsibilityA=createCanonicalId<"running_class_responsibility">(),responsibilityB=createCanonicalId<"running_class_responsibility">(),code=createCanonicalId().slice(-8);
  await db.batch([
    db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(pathId,`pap464-${code}`,`PAP464 ${code}`,at,at),
    db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,'PAP464 A',6,8,'ACTIVE',1,?,?)`).bind(spaceA,centerId,`a-${code}`,at,at),
    db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,'PAP464 B',6,8,'ACTIVE',1,?,?)`).bind(spaceB,centerId,`b-${code}`,at,at),
    db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,2,'18:00','19:00','FIXED_COHORT',60,6,8,'ACTIVE',1,?,?)`).bind(classA,centerId,pathId,spaceA,`A ${code}`,at,at),
    db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,2,'19:00','20:00','FIXED_COHORT',60,6,8,'ACTIVE',1,?,?)`).bind(classB,centerId,pathId,secondClassDifferentSpace?spaceB:spaceA,`B ${code}`,at,at),
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffId,`PAP464 ${code}`,at,at),
    db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'PAP464 Shift','17:30','21:00','ACTIVE',?,?)`).bind(templateId,centerId,`shift-${code}`,at,at),
  ]);
  await db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,learning_space_optimal_concurrent_capacity,learning_space_hard_concurrent_capacity,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'2026-10-13T11:00:00.000Z','2026-10-13T12:00:00.000Z','Asia/Ho_Chi_Minh','FIXED_COHORT',1,'PAP464_V1','[]',6,8,6,8,'SCHEDULED',1,?,?,?)`).bind(sessionA,centerId,pathId,spaceA,classA,workDate,`${workDate}T18:00`,`${workDate}T19:00`,bootstrap.founderUserId,at,at).run();
  await db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,learning_space_optimal_concurrent_capacity,learning_space_hard_concurrent_capacity,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'2026-10-13T12:00:00.000Z','2026-10-13T13:00:00.000Z','Asia/Ho_Chi_Minh','FIXED_COHORT',1,'PAP464_V1','[]',6,8,6,8,'SCHEDULED',1,?,?,?)`).bind(sessionB,centerId,pathId,secondClassDifferentSpace?spaceB:spaceA,classB,workDate,`${workDate}T19:00`,`${workDate}T20:00`,bootstrap.founderUserId,at,at).run();
  await db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`).bind(assignmentId,staffId,centerId,workDate,templateId,`${workDate}T17:30`,`${workDate}T21:00`,JSON.stringify({sourceType:'SHIFT_TEMPLATE',shiftTemplateId:templateId}),bootstrap.founderUserId,at,bootstrap.founderUserId,at,at,at).run();
  await db.batch([
    db.prepare(`INSERT INTO workforce_running_class_responsibilities(id,shift_assignment_id,role_type,running_class_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at) VALUES(?,?,'TEACHING_ASSISTANT',?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)`).bind(responsibilityA,assignmentId,classA,bootstrap.founderUserId,at,at,at),
    db.prepare(`INSERT INTO workforce_running_class_responsibilities(id,shift_assignment_id,role_type,running_class_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at) VALUES(?,?,'TEACHING_ASSISTANT',?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)`).bind(responsibilityB,assignmentId,classB,bootstrap.founderUserId,at,at,at),
  ]);
  return{userId:bootstrap.founderUserId,centerId,pathId,assignmentId,spaceA,spaceB,classA,classB,sessionA,sessionB,responsibilityA,responsibilityB};
}
