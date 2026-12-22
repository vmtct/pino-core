import {installPersonActorFixtureViews} from "./helpers/person-actor-fixture-views";
import { applyD1Migrations,env } from "cloudflare:test";
import type {D1Migration} from "@cloudflare/vitest-pool-workers";
import { describe,expect,it } from "vitest";
import { createFounderRequestContext, createRequestContext } from "../src/app/request-context";
import { BookingService } from "../src/modules/participation/application/booking-service";
import { ExpectedRosterService } from "../src/modules/participation/application/expected-roster-service";
import { ParticipationSettlementService } from "../src/modules/participation/application/participation-settlement-service";
import { contractualRecurringSourceSql } from "../src/modules/participation/application/contractual-recurring-admission";
import { planParticipationRebuildRehearsal } from "../ops/pap2794-participation-rebuild-rehearsal";
import { FounderEnergySeedCorrectionService, type EnergySeedCorrectionResult } from "../src/modules/wish/application/founder-energy-seed-correction-service";
import { SubscriptionService } from "../src/modules/membership/application/subscription-service";
import { readDiaryConsumption, readDiarySources } from "../src/modules/membership/application/subscription-diary-consumption";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import type { SettlementInput } from "../src/modules/participation/domain/settlement";
import { executeFounderRequest } from "../src/transport/founder/founder-transport";

/** Preserve the pre-0223 legacy upgrade fixture; ordinary TOS/Sale suites use actual migrated DB. */
const rehearsal=env as typeof env&{TEST_MIGRATIONS:D1Migration[];MIGRATION_REHEARSAL_DB:D1Database};
const prior=rehearsal.TEST_MIGRATIONS.findIndex(m=>m.name==="0223_subscription_contractual_compatibility.sql");
if(prior<1||rehearsal.TEST_MIGRATIONS[prior-1]?.name!=="0222_pinoria_student_house_gift.sql")throw new Error("Missing exact 0222 rehearsal baseline");
await applyD1Migrations(rehearsal.MIGRATION_REHEARSAL_DB,rehearsal.TEST_MIGRATIONS.slice(0,prior));
await installPersonActorFixtureViews(rehearsal.MIGRATION_REHEARSAL_DB);
const localEnv={...env,DB:rehearsal.MIGRATION_REHEARSAL_DB};
const db=localEnv.DB,ctx=()=>createRequestContext("development"),founderCtx=()=>createFounderRequestContext("development",{actorType:"founder",subject:"jcs06-founder",email:"founder@pino.invalid"}),clock=()=>new Date("2026-08-23T09:00:00.000Z"),rawSettlements=new ParticipationSettlementService(db,clock),settlements={settle:async(context:ReturnType<typeof ctx>,input:SettlementInput)=>{if(input.attendanceStatus==="ABSENT")return rawSettlements.settle(context,input);const authority=await diaryAuthority(input.sessionId);return rawSettlements.settleWithDiary(context,{...input,attendanceStatus:"PRESENT",diary:{syllabusId:authority.syllabusId,learningOwnerStaffId:authority.staffId}});},correctAttendance:rawSettlements.correctAttendance.bind(rawSettlements),correctAttendanceOutcome:rawSettlements.correctAttendanceOutcome.bind(rawSettlements),settleOutstandingRenewalGrace:rawSettlements.settleOutstandingRenewalGrace.bind(rawSettlements)},bookings=new BookingService(db,clock),roster=new ExpectedRosterService(db),subscriptions=new SubscriptionService(db,clock);let sequence=1;

describe("PNR-WISH attendance Energy Seed bridge",()=>{
  it("JCS06-TC01 grants exactly one Seed the first time Attendance becomes PRESENT and never claws it back",async()=>{
    const present=await fixture("wish-seed-present",2),command={...replay(),studentProfileId:present.studentId,sessionId:present.sessionId,basis:"RECURRING" as const,attendanceStatus:"PRESENT" as const,recordedAt:present.recordedAt,recordedByUserId:present.userId,subscriptionId:present.subscriptionId,enrollmentId:present.enrollmentId},first=await settlements.settle(ctx(),command),again=await settlements.settle(ctx(),command);
    expect(again.attendance.id).toBe(first.attendance.id);expect(await energySeeds(present.studentId)).toBe(1);expect(await attendanceSeedGrants(first.attendance.id)).toBe(1);
    const absentCorrection=await settlements.correctAttendanceOutcome(ctx(),first.attendance.id,{...replay(),expectedAttendanceVersion:1,status:"ABSENT",expectedDiaryVersion:1,correctedByUserId:present.userId,reason:"Correct learner outcome"});
    expect(absentCorrection.attendance.status).toBe("ABSENT");expect(await energySeeds(present.studentId)).toBe(1);
    const authority=await diaryAuthority(present.sessionId);await settlements.correctAttendanceOutcome(ctx(),first.attendance.id,{...replay(),expectedAttendanceVersion:2,status:"PRESENT",expectedDiaryVersion:2,diary:{syllabusId:authority.syllabusId,learningOwnerStaffId:authority.staffId},correctedByUserId:present.userId,reason:"Restore learner outcome"});
    expect(await energySeeds(present.studentId)).toBe(1);expect(await attendanceSeedGrants(first.attendance.id)).toBe(1);
  });

  it("grants zero for ABSENT and one Seed on the first ABSENT to PRESENT correction",async()=>{
    const absent=await fixture("wish-seed-correction",2),first=await settlements.settle(ctx(),{...replay(),studentProfileId:absent.studentId,sessionId:absent.sessionId,basis:"RECURRING",attendanceStatus:"ABSENT",recordedAt:absent.recordedAt,recordedByUserId:absent.userId,subscriptionId:absent.subscriptionId,enrollmentId:absent.enrollmentId});
    expect(await energySeeds(absent.studentId)).toBe(0);
    const authority=await diaryAuthority(absent.sessionId),corrected=await settlements.correctAttendanceOutcome(ctx(),first.attendance.id,{...replay(),expectedAttendanceVersion:1,status:"PRESENT",diary:{syllabusId:authority.syllabusId,learningOwnerStaffId:authority.staffId},correctedByUserId:absent.userId,reason:"Attendance evidence received"});
    expect(corrected.attendance.status).toBe("PRESENT");expect(await energySeeds(absent.studentId)).toBe(1);expect(await attendanceSeedGrants(first.attendance.id)).toBe(1);
  });


  it("JCS06-TC02/03/04 appends one audited Founder correction, preserves Attendance, and replays without double debit",async()=>{
    const f=await fixture("jcs06-correction",2),settled=await settlements.settle(ctx(),{...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,basis:"RECURRING",attendanceStatus:"PRESENT",recordedAt:f.recordedAt,recordedByUserId:f.userId,subscriptionId:f.subscriptionId,enrollmentId:f.enrollmentId});
    expect(await energySeeds(f.studentId)).toBe(1);
    const earn=await db.prepare(`SELECT id FROM pinoria_resource_ledger WHERE student_profile_id=? AND resource_type='ENERGY_SEED' AND reason='ATTENDANCE' AND reference_type='ATTENDANCE' AND reference_id=?`).bind(f.studentId,settled.attendance.id).first<{id:string}>();
    expect(earn?.id).toBeTruthy();
    const service=new FounderEnergySeedCorrectionService(db,clock),command={...replay(),studentProfileId:f.studentId,earnLedgerId:earn!.id as CanonicalId<"pinoria_resource_ledger">,correctionReason:"Production Golden Journey cleanup"};
    await expect(service.correctAttendanceEarn(ctx(),command)).rejects.toMatchObject({code:"IDENTITY_UNAUTHORIZED"});
    const actor={actorType:"founder" as const,subject:"jcs06-founder",email:"founder@pino.invalid"};
    const learners=await executeFounderRequest(localEnv,{method:"GET",path:"pinoria/wish/resources/energy-seeds/learners"},actor);
    expect(learners.status).toBe(200);expect((learners.body as {data:{learners:Array<{studentProfileId:string}>}}).data.learners).toContainEqual(expect.objectContaining({studentProfileId:f.studentId}));
    const routeCommand={method:"POST",path:`pinoria/wish/resources/energy-seeds/learners/${f.studentId}/corrections`,idempotencyKey:"jcs06-route-replay",body:{earnLedgerId:earn!.id,correctionReason:"Production Golden Journey cleanup"}};
    const firstResponse=await executeFounderRequest(localEnv,routeCommand,actor),replayResponse=await executeFounderRequest(localEnv,routeCommand,actor);
    expect(firstResponse.status).toBe(200);expect(replayResponse.status).toBe(200);
    const first=(firstResponse.body as {data:EnergySeedCorrectionResult}).data,replayed=(replayResponse.body as {data:EnergySeedCorrectionResult}).data;
    expect(replayed).toEqual(first);expect(first.delta).toBe(-1);expect(first.energySeedBalanceAfter).toBe(0);expect(await energySeeds(f.studentId)).toBe(0);
    const secondKey=await service.correctAttendanceEarn(founderCtx(),{...replay(),studentProfileId:f.studentId,earnLedgerId:earn!.id as CanonicalId<"pinoria_resource_ledger">,correctionReason:"Production Golden Journey cleanup"});
    expect(secondKey.correctionEventId).toBe(first.correctionEventId);expect(await energySeeds(f.studentId)).toBe(0);
    const history=await service.history(f.studentId),attendance=await db.prepare(`SELECT status,version FROM attendance_records WHERE id=?`).bind(settled.attendance.id).first<{status:string;version:number}>();
    expect(attendance).toEqual({status:"PRESENT",version:1});
    expect(history.energySeedBalance).toBe(0);
    expect(history.events).toEqual(expect.arrayContaining([
      expect.objectContaining({id:earn!.id,eventType:"LEDGER",delta:1,reason:"ATTENDANCE",referenceId:settled.attendance.id,correctionEligible:false,correctionEventId:first.correctionEventId}),
      expect.objectContaining({id:first.correctionEventId,eventType:"FOUNDER_CORRECTION",delta:-1,reason:"FOUNDER_CORRECTION",referenceId:earn!.id,correctionReason:"Production Golden Journey cleanup"}),
    ]));
    const corrections=await db.prepare(`SELECT id FROM audit_events WHERE action='PINORIA_ENERGY_SEED_FOUNDER_CORRECTED' AND subject_type='pinoria_resource_ledger' AND subject_id=?`).bind(earn!.id).all<{id:string}>();
    expect(corrections.results.map(row=>row.id)).toEqual([first.correctionEventId]);
    await expect(db.prepare(`DELETE FROM audit_events WHERE id=?`).bind(first.correctionEventId).run()).rejects.toThrow(/append-only/i);
  });

  it("JCS06-TC04 converges distinct-key concurrent corrections without double debit",async()=>{
    const f=await fixture("jcs06-concurrent-correction",2),settled=await settlements.settle(ctx(),{...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,basis:"RECURRING",attendanceStatus:"PRESENT",recordedAt:f.recordedAt,recordedByUserId:f.userId,subscriptionId:f.subscriptionId,enrollmentId:f.enrollmentId});
    const earn=await db.prepare("SELECT id FROM pinoria_resource_ledger WHERE student_profile_id=? AND resource_type='ENERGY_SEED' AND reason='ATTENDANCE' AND reference_type='ATTENDANCE' AND reference_id=?").bind(f.studentId,settled.attendance.id).first<{id:string}>();
    expect(earn?.id).toBeTruthy();
    let injected=false,winnerEventId:string|undefined;
    const racingDb={
      prepare:db.prepare.bind(db),
      batch:async(statements:D1PreparedStatement[])=>{
        if(!injected){
          injected=true;
          const winner=await new FounderEnergySeedCorrectionService(db,clock).correctAttendanceEarn(founderCtx(),{...replay(),studentProfileId:f.studentId,earnLedgerId:earn!.id as CanonicalId<"pinoria_resource_ledger">,correctionReason:"Production Golden Journey cleanup"});
          winnerEventId=winner.correctionEventId;
        }
        return db.batch(statements);
      },
    } as unknown as D1Database;
    const raced=await new FounderEnergySeedCorrectionService(racingDb,clock).correctAttendanceEarn(founderCtx(),{...replay(),studentProfileId:f.studentId,earnLedgerId:earn!.id as CanonicalId<"pinoria_resource_ledger">,correctionReason:"Production Golden Journey cleanup"});
    expect(raced.correctionEventId).toBe(winnerEventId);
    expect(await energySeeds(f.studentId)).toBe(0);
    const corrections=await db.prepare("SELECT count(*) count FROM audit_events WHERE action='PINORIA_ENERGY_SEED_FOUNDER_CORRECTED' AND subject_id=?").bind(earn!.id).first<{count:number}>();
    expect(Number(corrections?.count??0)).toBe(1);
  });

  it("JCS06 safety refuses correction when the earned Seed is no longer available",async()=>{
    const f=await fixture("jcs06-insufficient-balance",2),settled=await settlements.settle(ctx(),{...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,basis:"RECURRING",attendanceStatus:"PRESENT",recordedAt:f.recordedAt,recordedByUserId:f.userId,subscriptionId:f.subscriptionId,enrollmentId:f.enrollmentId});
    const earn=await db.prepare("SELECT id FROM pinoria_resource_ledger WHERE student_profile_id=? AND resource_type='ENERGY_SEED' AND reason='ATTENDANCE' AND reference_type='ATTENDANCE' AND reference_id=?").bind(f.studentId,settled.attendance.id).first<{id:string}>();
    expect(earn?.id).toBeTruthy();
    await db.prepare("UPDATE pinoria_resource_wallets SET balance=0,version=version+1 WHERE student_profile_id=? AND resource_type='ENERGY_SEED'").bind(f.studentId).run();
    const service=new FounderEnergySeedCorrectionService(db,clock);
    await expect(service.correctAttendanceEarn(founderCtx(),{...replay(),studentProfileId:f.studentId,earnLedgerId:earn!.id as CanonicalId<"pinoria_resource_ledger">,correctionReason:"Golden Journey cleanup"})).rejects.toMatchObject({code:"PINORIA_WISH_STATE_CONFLICT"});
    expect(await energySeeds(f.studentId)).toBe(0);
    const corrections=await db.prepare("SELECT count(*) count FROM audit_events WHERE action='PINORIA_ENERGY_SEED_FOUNDER_CORRECTED' AND subject_id=?").bind(earn!.id).first<{count:number}>();
    expect(Number(corrections?.count??0)).toBe(0);
  });
});

describe("C1A recurring and Attendance authority",()=>{
  it("atomically settles PRESENT, consumes exactly one unit, replays, corrects without re-consuming, and blocks cancellation",async()=>{const f=await fixture("recurring",2),input={...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,basis:"RECURRING" as const,attendanceStatus:"PRESENT" as const,recordedAt:f.recordedAt,recordedByUserId:f.userId,subscriptionId:f.subscriptionId,enrollmentId:f.enrollmentId},first=await settlements.settle(ctx(),input),again=await settlements.settle(ctx(),input);expect(first.participation).toMatchObject({basis:"RECURRING",commercialConsequence:"CONSUME_SERVICE_UNIT"});expect(first.attendance.status).toBe("PRESENT");expect(again.attendance.id).toBe(first.attendance.id);expect(await consumes(f.subscriptionId)).toBe(1);const corrected=await settlements.correctAttendanceOutcome(ctx(),first.attendance.id,{...replay(),expectedAttendanceVersion:1,status:"ABSENT",expectedDiaryVersion:1,correctedByUserId:f.userId,reason:"Correct roster outcome"});expect(corrected).toMatchObject({attendance:{status:"ABSENT",version:2},diary:{recordState:"VOIDED"}});expect(await consumes(f.subscriptionId)).toBe(1);await expect(db.prepare(`UPDATE sessions SET status='CANCELLED',cancelled_at=?,cancelled_by_user_id=?,cancellation_reason='CANCEL',updated_at=?,version=2 WHERE id=?`).bind(f.recordedAt,f.userId,f.recordedAt,f.sessionId).run()).rejects.toThrow(/SESSION_INVALID_STATE/);});

  it("settles ABSENT as one unit, completes the final-unit Subscription, and rejects recurring settlement during Pause",async()=>{const final=await fixture("final-unit",1),settled=await settlements.settle(ctx(),{...replay(),studentProfileId:final.studentId,sessionId:final.sessionId,basis:"RECURRING",attendanceStatus:"ABSENT",recordedAt:final.recordedAt,recordedByUserId:final.userId,subscriptionId:final.subscriptionId,enrollmentId:final.enrollmentId});expect(settled.attendance.status).toBe("ABSENT");expect((await subscriptions.get(final.subscriptionId))?.lifecycle).toBe("COMPLETED");const paused=await fixture("paused",2),pause=createCanonicalId<"subscription_pause">();await db.prepare(`INSERT INTO subscription_pauses(id,subscription_id,starts_on_local_date,ends_before_local_date,reason_code,created_by_user_id,created_at,version) VALUES(?,?,'2026-09-02','2026-09-03','FAMILY',?,?,1)`).bind(pause,paused.subscriptionId,paused.userId,clock().toISOString()).run();await expect(settlements.settle(ctx(),{...replay(),studentProfileId:paused.studentId,sessionId:paused.sessionId,basis:"RECURRING",attendanceStatus:"PRESENT",recordedAt:paused.recordedAt,recordedByUserId:paused.userId,subscriptionId:paused.subscriptionId,enrollmentId:paused.enrollmentId})).rejects.toMatchObject({code:"PARTICIPATION_SOURCE_CONFLICT"});expect(await consumes(paused.subscriptionId)).toBe(0);});

  it("enforces duplicate Participation and Attendance directly in D1",async()=>{const f=await fixture("direct",2),settled=await settlements.settle(ctx(),{...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,basis:"RECURRING",attendanceStatus:"PRESENT",recordedAt:f.recordedAt,subscriptionId:f.subscriptionId,enrollmentId:f.enrollmentId});await expect(db.prepare(`INSERT INTO session_participations(id,student_profile_id,session_id,participation_basis,commercial_consequence,subscription_id,enrollment_id,settled_at,created_at) VALUES(?,?,?,'RECURRING','CONSUME_SERVICE_UNIT',?,?,?,?)`).bind(createCanonicalId<"session_participation">(),f.studentId,f.sessionId,f.subscriptionId,f.enrollmentId,f.recordedAt,f.recordedAt).run()).rejects.toThrow(/UNIQUE/);await expect(db.prepare(`INSERT INTO attendance_records(id,session_participation_id,status,recorded_at,created_at,updated_at,version) VALUES(?,?,'ABSENT',?,?,?,1)`).bind(createCanonicalId<"attendance">(),settled.participation.id,f.recordedAt,f.recordedAt,f.recordedAt).run()).rejects.toThrow(/UNIQUE/);});
});

describe("C1A discretionary bases",()=>{
  it("settles EXPLORE, PAID_EXTRA, and CAMPAIGN_EVENT PRESENT/ABSENT without Service Unit movement",async()=>{for(const [index,basis,status] of [[0,"EXPLORE","PRESENT"],[1,"EXPLORE","ABSENT"],[2,"PAID_EXTRA","PRESENT"],[3,"PAID_EXTRA","ABSENT"],[4,"CAMPAIGN_EVENT","PRESENT"],[5,"CAMPAIGN_EVENT","ABSENT"]] as const){const f=await fixture(`non-unit-${index}`,2),booking=await confirmedBooking(f,basis),before=await consumes(f.subscriptionId),result=await settlements.settle(ctx(),{...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,basis,attendanceStatus:status,recordedAt:f.recordedAt,recordedByUserId:f.userId,bookingId:booking});expect(result.participation.commercialConsequence).toBe("NO_SERVICE_UNIT");expect(await consumes(f.subscriptionId)).toBe(before);}});

  it("accepts one valid MAKE_UP from a consumed ABSENT source, creates no target unit, and prevents recursion/reuse",async()=>{const source=await fixture("makeup-source",3),sourceResult=await settlements.settle(ctx(),{...replay(),studentProfileId:source.studentId,sessionId:source.sessionId,basis:"RECURRING",attendanceStatus:"ABSENT",recordedAt:source.recordedAt,recordedByUserId:source.userId,subscriptionId:source.subscriptionId,enrollmentId:source.enrollmentId}),target=await additionalSession(source,"2026-09-09",2),booking=await confirmedBooking(target,"MAKE_UP"),before=await consumes(source.subscriptionId),makeup=await settlements.settle(ctx(),{...replay(),studentProfileId:source.studentId,sessionId:target.sessionId,basis:"MAKE_UP",attendanceStatus:"ABSENT",recordedAt:target.recordedAt,recordedByUserId:source.userId,bookingId:booking,sourceAttendanceId:sourceResult.attendance.id});expect(makeup.participation.commercialConsequence).toBe("NO_SERVICE_UNIT");expect(await consumes(source.subscriptionId)).toBe(before);const second=await additionalSession(source,"2026-09-16",3),secondBooking=await confirmedBooking(second,"MAKE_UP");await expect(settlements.settle(ctx(),{...replay(),studentProfileId:source.studentId,sessionId:second.sessionId,basis:"MAKE_UP",attendanceStatus:"PRESENT",recordedAt:second.recordedAt,bookingId:secondBooking,sourceAttendanceId:sourceResult.attendance.id})).rejects.toMatchObject({code:"MAKE_UP_SOURCE_INVALID"});const recursive=await additionalSession(source,"2026-09-23",4),recursiveBooking=await confirmedBooking(recursive,"MAKE_UP");await expect(settlements.settle(ctx(),{...replay(),studentProfileId:source.studentId,sessionId:recursive.sessionId,basis:"MAKE_UP",attendanceStatus:"PRESENT",recordedAt:recursive.recordedAt,bookingId:recursiveBooking,sourceAttendanceId:makeup.attendance.id})).rejects.toMatchObject({code:"PARTICIPATION_SOURCE_CONFLICT"});});

  it("rejects PRESENT Attendance as a MAKE_UP source",async()=>{const source=await fixture("makeup-present",2),sourceResult=await settlements.settle(ctx(),{...replay(),studentProfileId:source.studentId,sessionId:source.sessionId,basis:"RECURRING",attendanceStatus:"PRESENT",recordedAt:source.recordedAt,subscriptionId:source.subscriptionId,enrollmentId:source.enrollmentId}),target=await additionalSession(source,"2026-09-09",2),booking=await confirmedBooking(target,"MAKE_UP");await expect(settlements.settle(ctx(),{...replay(),studentProfileId:source.studentId,sessionId:target.sessionId,basis:"MAKE_UP",attendanceStatus:"PRESENT",recordedAt:target.recordedAt,bookingId:booking,sourceAttendanceId:sourceResult.attendance.id})).rejects.toMatchObject({code:"PARTICIPATION_SOURCE_CONFLICT"});});

  it("settles typed OCCURRENCE_SWAP and ADVANCE_UNIT, removes swap source roster, and consumes target units",async()=>{const source=await fixture("swap",4),target=await additionalSession(source,"2026-09-09",2),swapBooking=await confirmedBooking(target,"OCCURRENCE_SWAP",source.sessionId);expect((await roster.project(source.sessionId)).entries).toHaveLength(0);await expect(settlements.settle(ctx(),{...replay(),studentProfileId:source.studentId,sessionId:source.sessionId,basis:"RECURRING",attendanceStatus:"ABSENT",recordedAt:source.recordedAt,subscriptionId:source.subscriptionId,enrollmentId:source.enrollmentId})).rejects.toMatchObject({code:"PARTICIPATION_SOURCE_CONFLICT"});const swap=await settlements.settle(ctx(),{...replay(),studentProfileId:source.studentId,sessionId:target.sessionId,basis:"OCCURRENCE_SWAP",attendanceStatus:"PRESENT",recordedAt:target.recordedAt,recordedByUserId:source.userId,bookingId:swapBooking,sourceSessionId:source.sessionId,subscriptionId:source.subscriptionId});expect(swap.participation.commercialConsequence).toBe("CONSUME_SERVICE_UNIT");expect(await consumes(source.subscriptionId)).toBe(1);const advanceTarget=await additionalSession(source,"2026-09-16",3),advanceBooking=await confirmedBooking(advanceTarget,"ADVANCE_UNIT"),advance=await settlements.settle(ctx(),{...replay(),studentProfileId:source.studentId,sessionId:advanceTarget.sessionId,basis:"ADVANCE_UNIT",attendanceStatus:"ABSENT",recordedAt:advanceTarget.recordedAt,bookingId:advanceBooking,subscriptionId:source.subscriptionId});expect(advance.attendance.status).toBe("ABSENT");expect(await consumes(source.subscriptionId)).toBe(2);});

  it("rejects duplicate swap source authority and a target on a different Path",async()=>{const source=await fixture("swap-guards",4),target=await additionalSession(source,"2026-09-09",2);await confirmedBooking(target,"OCCURRENCE_SWAP",source.sessionId);const duplicateTarget=await additionalSession(source,"2026-09-16",3),duplicate=await bookings.create(ctx(),{...replay(),studentProfileId:source.studentId,sessionId:duplicateTarget.sessionId,bookingBasis:"OCCURRENCE_SWAP",sourceSessionId:source.sessionId});await expect(bookings.confirm(ctx(),duplicate.id,{...replay(),expectedVersion:1,actorUserId:source.userId})).rejects.toMatchObject({code:"OCCURRENCE_SWAP_CONFLICT"});const crossSource=await fixture("swap-cross-source",2),otherPath=await fixture("swap-other-path",2),crossPathTarget={...otherPath,studentId:crossSource.studentId,userId:crossSource.userId},booking=await confirmedBooking(crossPathTarget,"OCCURRENCE_SWAP",crossSource.sessionId);await expect(settlements.settle(ctx(),{...replay(),studentProfileId:crossSource.studentId,sessionId:otherPath.sessionId,basis:"OCCURRENCE_SWAP",attendanceStatus:"ABSENT",recordedAt:otherPath.recordedAt,bookingId:booking,sourceSessionId:crossSource.sessionId,subscriptionId:crossSource.subscriptionId})).rejects.toMatchObject({code:"PARTICIPATION_SOURCE_CONFLICT"});});

  it("requires explicit AUTHORIZED_EXCEPTION consequence and never bypasses cancelled Session",async()=>{const free=await fixture("exception-free",2),noUnit=await settlements.settle(ctx(),{...replay(),studentProfileId:free.studentId,sessionId:free.sessionId,basis:"AUTHORIZED_EXCEPTION",attendanceStatus:"PRESENT",recordedAt:free.recordedAt,authorizedByUserId:free.userId,authorizationReason:"Manager-approved recovery",authorizedConsequence:"NO_SERVICE_UNIT"});expect(noUnit.participation.commercialConsequence).toBe("NO_SERVICE_UNIT");const consuming=await fixture("exception-unit",2),withUnit=await settlements.settle(ctx(),{...replay(),studentProfileId:consuming.studentId,sessionId:consuming.sessionId,basis:"AUTHORIZED_EXCEPTION",attendanceStatus:"ABSENT",recordedAt:consuming.recordedAt,authorizedByUserId:consuming.userId,authorizationReason:"Manager-approved unit",authorizedConsequence:"CONSUME_SERVICE_UNIT",subscriptionId:consuming.subscriptionId});expect(withUnit.participation.commercialConsequence).toBe("CONSUME_SERVICE_UNIT");const cancelled=await fixture("exception-cancelled",2);await db.prepare(`UPDATE sessions SET status='CANCELLED',cancelled_at=?,cancelled_by_user_id=?,cancellation_reason='WEATHER',updated_at=?,version=2 WHERE id=?`).bind(cancelled.recordedAt,cancelled.userId,cancelled.recordedAt,cancelled.sessionId).run();await expect(settlements.settle(ctx(),{...replay(),studentProfileId:cancelled.studentId,sessionId:cancelled.sessionId,basis:"AUTHORIZED_EXCEPTION",attendanceStatus:"PRESENT",recordedAt:cancelled.recordedAt,authorizedByUserId:cancelled.userId,authorizationReason:"Cannot bypass",authorizedConsequence:"NO_SERVICE_UNIT"})).rejects.toMatchObject({code:"PARTICIPATION_SOURCE_CONFLICT"});});
});

describe("C1A Renewal Grace",()=>{
  it("corrects MAKE_UP, OCCURRENCE_SWAP, ADVANCE_UNIT, and RENEWAL_GRACE without re-settlement",async()=>{const makeUpSource=await fixture("correction-makeup-source",4),source=await settlements.settle(ctx(),{...replay(),studentProfileId:makeUpSource.studentId,sessionId:makeUpSource.sessionId,basis:"RECURRING",attendanceStatus:"ABSENT",recordedAt:makeUpSource.recordedAt,subscriptionId:makeUpSource.subscriptionId,enrollmentId:makeUpSource.enrollmentId}),makeUpTarget=await additionalSession(makeUpSource,"2026-09-09",2),makeUpBooking=await confirmedBooking(makeUpTarget,"MAKE_UP"),makeUp=await settlements.settle(ctx(),{...replay(),studentProfileId:makeUpSource.studentId,sessionId:makeUpTarget.sessionId,basis:"MAKE_UP",attendanceStatus:"ABSENT",recordedAt:makeUpTarget.recordedAt,bookingId:makeUpBooking,sourceAttendanceId:source.attendance.id}),makeUpAuthority=await diaryAuthority(makeUpTarget.sessionId),makeUpUnits=await consumes(makeUpSource.subscriptionId);await settlements.correctAttendanceOutcome(ctx(),makeUp.attendance.id,{...replay(),expectedAttendanceVersion:1,status:"PRESENT",correctedByUserId:makeUpSource.userId,reason:"Make-up evidence",diary:{syllabusId:makeUpAuthority.syllabusId,learningOwnerStaffId:makeUpAuthority.staffId}});expect(await consumes(makeUpSource.subscriptionId)).toBe(makeUpUnits);

    const swapSource=await fixture("correction-swap",4),swapTarget=await additionalSession(swapSource,"2026-09-09",2),swapBooking=await confirmedBooking(swapTarget,"OCCURRENCE_SWAP",swapSource.sessionId),swap=await settlements.settle(ctx(),{...replay(),studentProfileId:swapSource.studentId,sessionId:swapTarget.sessionId,basis:"OCCURRENCE_SWAP",attendanceStatus:"PRESENT",recordedAt:swapTarget.recordedAt,bookingId:swapBooking,sourceSessionId:swapSource.sessionId,subscriptionId:swapSource.subscriptionId}),swapUnits=await consumes(swapSource.subscriptionId);await settlements.correctAttendanceOutcome(ctx(),swap.attendance.id,{...replay(),expectedAttendanceVersion:1,status:"ABSENT",expectedDiaryVersion:1,correctedByUserId:swapSource.userId,reason:"Swap outcome"});expect(await consumes(swapSource.subscriptionId)).toBe(swapUnits);

    const advanceSource=await fixture("correction-advance",4),advanceTarget=await additionalSession(advanceSource,"2026-09-09",2),advanceBooking=await confirmedBooking(advanceTarget,"ADVANCE_UNIT"),advance=await settlements.settle(ctx(),{...replay(),studentProfileId:advanceSource.studentId,sessionId:advanceTarget.sessionId,basis:"ADVANCE_UNIT",attendanceStatus:"ABSENT",recordedAt:advanceTarget.recordedAt,bookingId:advanceBooking,subscriptionId:advanceSource.subscriptionId}),advanceAuthority=await diaryAuthority(advanceTarget.sessionId),advanceUnits=await consumes(advanceSource.subscriptionId);await settlements.correctAttendanceOutcome(ctx(),advance.attendance.id,{...replay(),expectedAttendanceVersion:1,status:"PRESENT",correctedByUserId:advanceSource.userId,reason:"Advance outcome",diary:{syllabusId:advanceAuthority.syllabusId,learningOwnerStaffId:advanceAuthority.staffId}});expect(await consumes(advanceSource.subscriptionId)).toBe(advanceUnits);

    const graceSource=await fixture("correction-grace",4),authorization=createCanonicalId<"renewal_grace_authorization">(),at=clock().toISOString();await db.prepare(`INSERT INTO renewal_grace_authorizations(id,student_profile_id,path_program_id,predecessor_subscription_id,valid_from_local_date,valid_until_exclusive_local_date,max_occurrences,reason,authorized_by_user_id,created_at) VALUES(?,?,?,?,'2026-09-01','2026-09-30',2,'Correction grace',?,?)`).bind(authorization,graceSource.studentId,graceSource.pathId,graceSource.subscriptionId,graceSource.userId,at).run();const grace=await settlements.settle(ctx(),{...replay(),studentProfileId:graceSource.studentId,sessionId:graceSource.sessionId,basis:"RENEWAL_GRACE",attendanceStatus:"ABSENT",recordedAt:graceSource.recordedAt,renewalGraceAuthorizationId:authorization}),graceAuthority=await diaryAuthority(graceSource.sessionId),graceUnits=await consumes(graceSource.subscriptionId);await settlements.correctAttendanceOutcome(ctx(),grace.attendance.id,{...replay(),expectedAttendanceVersion:1,status:"PRESENT",correctedByUserId:graceSource.userId,reason:"Grace outcome",diary:{syllabusId:graceAuthority.syllabusId,learningOwnerStaffId:graceAuthority.staffId}});expect(await consumes(graceSource.subscriptionId)).toBe(graceUnits);});

  it("counts PRESENT and ABSENT against DB max authority, defers units, and settles an active renewal all-or-nothing and exactly once",async()=>{const f=await fixture("grace",3),authorization=createCanonicalId<"renewal_grace_authorization">(),at=clock().toISOString();await db.prepare(`INSERT INTO renewal_grace_authorizations(id,student_profile_id,path_program_id,predecessor_subscription_id,valid_from_local_date,valid_until_exclusive_local_date,max_occurrences,reason,authorized_by_user_id,created_at) VALUES(?,?,?,?,'2026-09-01','2026-09-30',2,'Renewal pending',?,?)`).bind(authorization,f.studentId,f.pathId,f.subscriptionId,f.userId,at).run();const second=await additionalSession(f,"2026-09-09",2),third=await additionalSession(f,"2026-09-16",3);for(const [target,status] of [[f,"PRESENT"],[second,"ABSENT"]] as const){const result=await settlements.settle(ctx(),{...replay(),studentProfileId:f.studentId,sessionId:target.sessionId,basis:"RENEWAL_GRACE",attendanceStatus:status,recordedAt:target.recordedAt,recordedByUserId:f.userId,renewalGraceAuthorizationId:authorization});expect(result.participation.commercialConsequence).toBe("DEFERRED_RENEWAL_GRACE");}expect(await consumes(f.subscriptionId)).toBe(0);await expect(settlements.settle(ctx(),{...replay(),studentProfileId:f.studentId,sessionId:third.sessionId,basis:"RENEWAL_GRACE",attendanceStatus:"PRESENT",recordedAt:third.recordedAt,renewalGraceAuthorizationId:authorization})).rejects.toMatchObject({code:"MEMBERSHIP_RENEWAL_GRACE_EXHAUSTED"});const renewal=await subscriptions.createRenewal(ctx(),{...replay(),predecessorSubscriptionId:f.subscriptionId,weeklyCommitment:1,purchasedUnits:1,commercialReference:"Grace successor",createdByUserId:f.userId}),active=await subscriptions.activateDraft(ctx(),renewal.id,{serviceStartsOn:"2026-09-01",expectedVersion:1,activatedByUserId:f.userId});await expect(settlements.settleOutstandingRenewalGrace(ctx(),active.id,{...replay(),actorUserId:f.userId})).rejects.toMatchObject({code:"MEMBERSHIP_SUBSCRIPTION_UNITS_EXHAUSTED"});expect(await consumes(active.id)).toBe(0);await subscriptions.grantServiceUnits(ctx(),active.id,{quantity:1,reasonCode:"CUSTOMER_ACCOMMODATION",grantedByUserId:f.userId});const command={...replay(),actorUserId:f.userId},settled=await settlements.settleOutstandingRenewalGrace(ctx(),active.id,command),replayed=await settlements.settleOutstandingRenewalGrace(ctx(),active.id,command);expect(settled.settledSessionIds).toEqual([f.sessionId,second.sessionId]);expect(replayed).toEqual(settled);expect(await consumes(active.id)).toBe(2);const movementSessions=(await db.prepare(`SELECT session_id FROM service_unit_movements WHERE subscription_id=? AND movement_type='CONSUME' ORDER BY created_at,id`).bind(active.id).all<{session_id:string}>()).results.map(row=>row.session_id);expect(movementSessions).toEqual([f.sessionId,second.sessionId]);});

  it("rejects revoked and out-of-window Grace and enforces malformed unit-consuming shape directly",async()=>{const f=await fixture("grace-invalid",2),authorization=createCanonicalId<"renewal_grace_authorization">(),at=clock().toISOString();await db.prepare(`INSERT INTO renewal_grace_authorizations(id,student_profile_id,path_program_id,predecessor_subscription_id,valid_from_local_date,valid_until_exclusive_local_date,max_occurrences,reason,authorized_by_user_id,created_at,revoked_by_user_id,revoked_at,revoke_reason) VALUES(?,?,?,?,'2026-09-01','2026-09-03',1,'Short grace',?,?,?,?,'Revoked')`).bind(authorization,f.studentId,f.pathId,f.subscriptionId,f.userId,at,f.userId,at).run();await expect(settlements.settle(ctx(),{...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,basis:"RENEWAL_GRACE",attendanceStatus:"PRESENT",recordedAt:f.recordedAt,renewalGraceAuthorizationId:authorization})).rejects.toMatchObject({code:"PARTICIPATION_SOURCE_CONFLICT"});await expect(db.prepare(`INSERT INTO session_participations(id,student_profile_id,session_id,participation_basis,commercial_consequence,settled_at,created_at) VALUES(?,?,?,'RECURRING','CONSUME_SERVICE_UNIT',?,?)`).bind(createCanonicalId<"session_participation">(),f.studentId,f.sessionId,f.recordedAt,f.recordedAt).run()).rejects.toThrow(/PARTICIPATION_SOURCE_CONFLICT|CHECK constraint/);});
});

describe("C1A roster and purity",()=>{it("returns conflicts instead of basis precedence and materializes no participation on read",async()=>{const f=await fixture("roster-conflict",2),booking=await confirmedBooking(f,"EXPLORE"),before=await count("audit_events"),participationsBefore=await count("session_participations"),attendanceBefore=await count("attendance_records"),diariesBefore=await count("classroom_diaries"),visitsBefore=await count("student_visits"),projection=await roster.project(f.sessionId);expect(projection.entries).toHaveLength(1);const entry=projection.entries[0]!;expect(entry.status).toBe("CONFLICT");expect(entry.studentProfileId).toBe(f.studentId);expect(entry.sources.map(source=>source.basis).sort()).toEqual(["EXPLORE","RECURRING"]);expect(entry.sources.find(source=>source.basis==="EXPLORE")?.sourceId).toBe(booking);expect(await count("session_participations")).toBe(participationsBefore);expect(await count("attendance_records")).toBe(attendanceBefore);expect(await count("student_visits")).toBe(visitsBefore);expect(await count("classroom_diaries")).toBe(diariesBefore);expect(await count("open_studio_passes")).toBe(0);expect(await count("audit_events")).toBe(before);});});

describe("PAP-2794 recurring contractual settlement candidate",()=>{
  it("uses the same source predicate for read preflight and planned D1 trigger",()=>{
    const q=contractualRecurringSourceSql("QUERY"),g=contractualRecurringSourceSql("TRIGGER");
    expect(q.match(/\?/g)).toHaveLength(4);
    let i=0;const fields=["NEW.enrollment_id","NEW.subscription_id","NEW.session_id","NEW.student_profile_id"];
    expect(q.replace(/\?/g,()=>fields[i++]!)).toBe(g);
    expect(q).not.toMatch(/service_unit_movements|quantity_delta|historicalBalance/);
  });
  it("plans attendance and original receipt without reading or writing units, and fails closed against old D1 CHECK",async()=>{
    const f=await fixture("pap2794-contractual-plan",1,"2026-12-01"),queries:string[]=[];
    const guarded={prepare:(sql:string)=>{queries.push(sql);if(/service_unit_movements|UPDATE subscriptions/i.test(sql))throw new Error("Unit or lifecycle access is forbidden for candidate");return db.prepare(sql);},batch:()=>{throw new Error("Planning must not write");}} as unknown as D1Database;
    const service=new ParticipationSettlementService(guarded,clock),input: SettlementInput={...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,basis:"RECURRING",attendanceStatus:"ABSENT",recordedAt:f.recordedAt,recordedByUserId:f.userId,subscriptionId:f.subscriptionId,enrollmentId:f.enrollmentId};
    const tables=["session_participations","attendance_records","classroom_diaries","service_unit_movements","audit_events","command_receipts"];
    const snapshot=()=>Promise.all(tables.map(count)),before=await snapshot();
    const plan=await service.planContractualRecurringSettlement(ctx(),input);
    expect(plan.consequence).toBe("NO_SERVICE_UNIT");expect(plan.statements).toHaveLength(5);
    expect(queries.some(q=>q.includes("INSERT INTO attendance_records"))).toBe(true);
    expect(queries.some(q=>q.includes("INSERT INTO command_receipts"))).toBe(true);
    expect(await snapshot()).toEqual(before);
    await expect(db.batch(plan.statements)).rejects.toThrow(/CHECK constraint failed/i);
    expect(await snapshot()).toEqual(before);
    expect((await subscriptions.get(f.subscriptionId))?.lifecycle).toBe("ACTIVE");
  });
  it("rejects wrong student, missing or unrelated enrollment, and ambiguous basis without writes",async()=>{
    const f=await fixture("pap2794-contractual-negative",1,"2026-12-01");
    const service=new ParticipationSettlementService(db,clock),input:SettlementInput={...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,basis:"RECURRING",attendanceStatus:"ABSENT",recordedAt:f.recordedAt,recordedByUserId:f.userId,subscriptionId:f.subscriptionId,enrollmentId:f.enrollmentId};
    const before=await count("session_participations");
    await expect(service.planContractualRecurringSettlement(ctx(),{...input,studentProfileId:createCanonicalId<"student_profile">()})).rejects.toThrow("source is unavailable");
    await expect(service.planContractualRecurringSettlement(ctx(),{...input,enrollmentId:createCanonicalId<"enrollment">()})).rejects.toThrow("source is unavailable");
    await expect(service.planContractualRecurringSettlement(ctx(),{...input,enrollmentId:null})).rejects.toThrow("requires its exact Enrollment");
    await expect(service.planContractualRecurringSettlement(ctx(),{...input,basis:"ADVANCE_UNIT"})).rejects.toThrow("requires its exact Enrollment");
    expect(await count("session_participations")).toBe(before);
  });
  it("does not infer missing contract ownership or admit an expired contract",async()=>{
    const service=new ParticipationSettlementService(db,clock);
    for(const f of [await fixture("pap2794-contractual-expired",1,"2026-09-01"),await fixture("pap2794-contractual-unknown",1)]){
      const input:SettlementInput={...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,basis:"RECURRING",attendanceStatus:"ABSENT",recordedAt:f.recordedAt,recordedByUserId:f.userId,subscriptionId:f.subscriptionId,enrollmentId:f.enrollmentId};
      await expect(service.planContractualRecurringSettlement(ctx(),input)).rejects.toThrow("source is unavailable");
    }
  });
});

describe("PAP-2794 retired advance-unit booking admission",()=>{
  it("keeps exact legacy replay and cancellation but rejects new promises without writes",async()=>{
    const f=await fixture("pap2794-advance-admission",3,"2026-12-01"),second=await additionalSession(f,"2026-09-09",2),third=await additionalSession(f,"2026-09-16",3);
    const create={...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,bookingBasis:"ADVANCE_UNIT" as const};
    const requested=await bookings.create(ctx(),create);
    const confirmation={...replay(),expectedVersion:1,actorUserId:f.userId};
    const confirmed=await bookings.confirm(ctx(),requested.id,confirmation);
    const pending=await bookings.create(ctx(),{...replay(),studentProfileId:f.studentId,sessionId:second.sessionId,bookingBasis:"ADVANCE_UNIT"});
    const retired=new BookingService(db,clock,"RETIRED"),snapshot=()=>Promise.all(["bookings","audit_events","command_receipts","service_unit_movements"].map(async t=>(await db.prepare("SELECT * FROM "+t+" ORDER BY 1").all()).results));
    const before=await snapshot();
    expect(await retired.create(ctx(),create)).toEqual(confirmed.booking);
    expect(await retired.confirm(ctx(),requested.id,confirmation)).toEqual(confirmed);
    await expect(retired.create(ctx(),{...replay(),studentProfileId:f.studentId,sessionId:third.sessionId,bookingBasis:"ADVANCE_UNIT"})).rejects.toThrow("Legacy advance-unit booking is retired");
    await expect(retired.confirm(ctx(),pending.id,{...replay(),expectedVersion:1,actorUserId:f.userId})).rejects.toThrow("Legacy advance-unit booking is retired");
    expect(await snapshot()).toEqual(before);
    expect((await retired.cancel(ctx(),pending.id,{...replay(),expectedVersion:1,actorUserId:f.userId,reason:"Release historical pending reservation"})).status).toBe("CANCELLED");
    const independent=await retired.create(ctx(),{...replay(),studentProfileId:f.studentId,sessionId:third.sessionId,bookingBasis:"EXPLORE"});
    expect(independent.status).toBe("REQUESTED");
    expect((await retired.confirm(ctx(),independent.id,{...replay(),expectedVersion:1,actorUserId:f.userId})).booking.status).toBe("CONFIRMED");
    expect((await snapshot())[3]).toEqual(before[3]);
  });
});

describe("PAP-2794 local populated participation FK-closure rehearsal",()=>{
  it("preserves historical participation, linked attendance, Diary and make-up; admits only proved no-unit recurring",async()=>{
    const source=await fixture("pap2794-fk-legacy",4,"2026-12-01");
    const old=await settlements.settle(ctx(),{...replay(),studentProfileId:source.studentId,sessionId:source.sessionId,basis:"RECURRING",attendanceStatus:"ABSENT",recordedAt:source.recordedAt,recordedByUserId:source.userId,subscriptionId:source.subscriptionId,enrollmentId:source.enrollmentId});
    const target=await additionalSession(source,"2026-09-09",2),booking=await confirmedBooking(target,"MAKE_UP");
    const makeup=await settlements.settle(ctx(),{...replay(),studentProfileId:source.studentId,sessionId:target.sessionId,basis:"MAKE_UP",attendanceStatus:"PRESENT",recordedAt:target.recordedAt,recordedByUserId:source.userId,bookingId:booking,sourceAttendanceId:old.attendance.id});
    expect(makeup.participation.sourceAttendanceId).toBe(old.attendance.id);
    const f=await fixture("pap2794-fk-fresh",1,"2026-12-01");
    const plan=await planParticipationRebuildRehearsal(db);
    console.log("PAP2794_FK_CLOSURE",JSON.stringify({tables:plan.tables,views:plan.views,triggers:plan.triggers,indexes:plan.indexes,statements:plan.statements.length}));
    const tables=[...new Set([...plan.tables,"subscriptions","service_unit_movements","bills","bill_items","payment_transactions","audit_events","command_receipts","pinoria_resource_ledger"])];
    const snapshot=()=>Promise.all(tables.map(async t=>(await db.prepare("SELECT * FROM "+t+" ORDER BY 1").all()).results));
    const before=await snapshot();
    const schemaBefore=(await db.prepare("SELECT type,name,tbl_name FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type,name").all()).results;
    await db.batch(plan.statements.map(sql=>db.prepare(sql)));
    expect(await snapshot()).toEqual(before);
    expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
    const afterSchema=(await db.prepare("SELECT type,name,tbl_name FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type,name").all()).results;
    expect(afterSchema.filter(x=>x.name!=="participation_contractual_recurring_guard"&&x.name!=="participation_contractual_swap_guard")).toEqual(schemaBefore);
    expect(await rawSettlements.getAttendance(old.attendance.id)).toEqual(old.attendance);
    expect(await rawSettlements.getParticipation(makeup.participation.id)).toEqual(makeup.participation);
    const input:SettlementInput={...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,basis:"RECURRING",attendanceStatus:"ABSENT",recordedAt:f.recordedAt,recordedByUserId:f.userId,subscriptionId:f.subscriptionId,enrollmentId:f.enrollmentId};
    const unitsBefore=await count("service_unit_movements"),contractBefore=await subscriptions.get(f.subscriptionId);
    if(unitsBefore===null)throw new Error("Missing unit count");
    const freshResult=await rawSettlements.settleContractualRecurring(ctx(),input);
    const fresh={participationId:freshResult.participation.id,attendanceId:freshResult.attendance.id};
    expect(freshResult.participation.commercialConsequence).toBe("NO_SERVICE_UNIT");
    expect(freshResult.attendance.status).toBe("ABSENT");
    const afterFresh=await snapshot();
    expect(await rawSettlements.settleContractualRecurring(ctx(),input)).toEqual(freshResult);
    await expect(rawSettlements.settleContractualRecurring(ctx(),{...input,requestFingerprint:"f".repeat(64)})).rejects.toThrow("Idempotency key was reused");
    expect(await snapshot()).toEqual(afterFresh);
    const makeUpTarget=await additionalSession(f,"2026-09-09",2),makeUpBooking=await confirmedBooking(makeUpTarget,"MAKE_UP");
    const noUnitMakeUp=await settlements.settle(ctx(),{...replay(),studentProfileId:f.studentId,sessionId:makeUpTarget.sessionId,basis:"MAKE_UP",attendanceStatus:"ABSENT",recordedAt:makeUpTarget.recordedAt,recordedByUserId:f.userId,bookingId:makeUpBooking,sourceAttendanceId:fresh.attendanceId});
    expect(noUnitMakeUp.participation).toMatchObject({basis:"MAKE_UP",commercialConsequence:"NO_SERVICE_UNIT",sourceAttendanceId:fresh.attendanceId});
    const recursive=await additionalSession(f,"2026-09-16",3),recursiveBooking=await confirmedBooking(recursive,"MAKE_UP");
    await expect(settlements.settle(ctx(),{...replay(),studentProfileId:f.studentId,sessionId:recursive.sessionId,basis:"MAKE_UP",attendanceStatus:"ABSENT",recordedAt:recursive.recordedAt,recordedByUserId:f.userId,bookingId:recursiveBooking,sourceAttendanceId:noUnitMakeUp.attendance.id})).rejects.toBeDefined();
    const present=await fixture("pap2794-fk-present",1,"2026-12-01"),authority=await diaryAuthority(present.sessionId);
    const presentInput={...replay(),studentProfileId:present.studentId,sessionId:present.sessionId,basis:"RECURRING" as const,attendanceStatus:"PRESENT" as const,recordedAt:present.recordedAt,recordedByUserId:present.userId,subscriptionId:present.subscriptionId,enrollmentId:present.enrollmentId,diary:{syllabusId:authority.syllabusId,learningOwnerStaffId:authority.staffId}};
    const beforePresentUnits=await count("service_unit_movements");
    await expect(rawSettlements.settleContractualRecurring(ctx(),presentInput)).rejects.toThrow("requires a Classroom Diary");
    const done=await rawSettlements.settleContractualRecurringWithDiary(ctx(),presentInput);
    expect(done.participation.commercialConsequence).toBe("NO_SERVICE_UNIT");
    expect(done.attendance.status).toBe("PRESENT");
    expect(done.diary).toMatchObject({sessionParticipationId:done.participation.id,recordState:"ACTIVE"});
    expect(await energySeeds(present.studentId)).toBe(1);
    expect(await attendanceSeedGrants(done.attendance.id)).toBe(1);
    const afterPresent=await snapshot();
    expect(await rawSettlements.settleContractualRecurringWithDiary(ctx(),presentInput)).toEqual(done);
    expect(await snapshot()).toEqual(afterPresent);
    expect(await count("service_unit_movements")).toBe(beforePresentUnits);
    // One additional PURCHASED movement belongs solely to the new local fixture, not settlement.
    expect(await count("service_unit_movements")).toBe(unitsBefore+1);
    expect(await subscriptions.get(f.subscriptionId)).toEqual(contractBefore);
    const swapSource=await fixture("pap2794-contractual-swap",1,"2026-12-01"),swapTarget=await additionalSession(swapSource,"2026-09-09",2),swapBooking=await confirmedBooking(swapTarget,"OCCURRENCE_SWAP",swapSource.sessionId);
    const retired=new ParticipationSettlementService(db,clock,"RETIRED");
    const swapInput:SettlementInput={...replay(),studentProfileId:swapSource.studentId,sessionId:swapTarget.sessionId,basis:"OCCURRENCE_SWAP",attendanceStatus:"ABSENT",recordedAt:swapTarget.recordedAt,recordedByUserId:swapSource.userId,subscriptionId:swapSource.subscriptionId,bookingId:swapBooking,sourceSessionId:swapSource.sessionId};
    const beforeSwap=await snapshot();
    expect((await roster.project(swapSource.sessionId)).entries).toHaveLength(0);
    await expect(retired.settle(ctx(),{...swapInput,subscriptionId:f.subscriptionId})).rejects.toMatchObject({code:"PARTICIPATION_SOURCE_CONFLICT"});
    await expect(retired.settle(ctx(),{...swapInput,sourceSessionId:f.sessionId})).rejects.toMatchObject({code:"PARTICIPATION_SOURCE_CONFLICT"});
    await expect(retired.planSettlement(ctx(),{...swapInput,basis:"ADVANCE_UNIT"})).rejects.toThrow("Legacy unit-dependent participation command is retired");
    await expect(retired.planSettlement(ctx(),{...swapInput,basis:"RENEWAL_GRACE"})).rejects.toThrow("Legacy unit-dependent participation command is retired");
    await expect(retired.planSettlement(ctx(),{...swapInput,basis:"AUTHORIZED_EXCEPTION",authorizedConsequence:"CONSUME_SERVICE_UNIT"})).rejects.toThrow("Legacy unit-dependent participation command is retired");
    await expect(retired.settleOutstandingRenewalGrace(ctx(),swapSource.subscriptionId,{...replay(),actorUserId:swapSource.userId})).rejects.toThrow("Legacy unit-dependent participation command is retired");
    expect(await snapshot()).toEqual(beforeSwap);
    const swapped=await retired.settle(ctx(),swapInput);
    expect(swapped.participation).toMatchObject({basis:"OCCURRENCE_SWAP",commercialConsequence:"NO_SERVICE_UNIT",sourceSessionId:swapSource.sessionId});
    const afterSwap=await snapshot();
    expect(await retired.settle(ctx(),swapInput)).toEqual(swapped);
    expect(await snapshot()).toEqual(afterSwap);
    const swapMakeupTarget=await additionalSession(swapSource,"2026-09-16",3),swapMakeupBooking=await confirmedBooking(swapMakeupTarget,"MAKE_UP");
    const swapMakeup=await retired.settle(ctx(),{...replay(),studentProfileId:swapSource.studentId,sessionId:swapMakeupTarget.sessionId,basis:"MAKE_UP",attendanceStatus:"ABSENT",recordedAt:swapMakeupTarget.recordedAt,recordedByUserId:swapSource.userId,bookingId:swapMakeupBooking,sourceAttendanceId:swapped.attendance.id});
    expect(swapMakeup.participation).toMatchObject({basis:"MAKE_UP",commercialConsequence:"NO_SERVICE_UNIT",sourceAttendanceId:swapped.attendance.id});
    expect((await snapshot())[tables.indexOf("service_unit_movements")]).toEqual(beforeSwap[tables.indexOf("service_unit_movements")]);
    expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
    const sourceGuard=await db.prepare("SELECT sql FROM sqlite_schema WHERE name='participation_contractual_recurring_guard'").first<{sql:string}>();
    expect(sourceGuard?.sql).toContain("sub.center_id=s.center_id");
    await expect(db.prepare("DELETE FROM session_participations WHERE id=?").bind(fresh.participationId).run()).rejects.toThrow(/HISTORY_IMMUTABLE/);
    await expect(db.prepare("UPDATE session_participations SET commercial_consequence='CONSUME_SERVICE_UNIT' WHERE id=?").bind(fresh.participationId).run()).rejects.toThrow(/HISTORY_IMMUTABLE/);
  },120_000);
});

interface Fixture{centerId:CanonicalId<"center">;userId:CanonicalId<"access_user">;studentId:CanonicalId<"student_profile">;pathId:CanonicalId<"path_program">;spaceId:CanonicalId<"learning_space">;classId:CanonicalId<"running_class">;subscriptionId:CanonicalId<"subscription">;enrollmentId:CanonicalId<"enrollment">;sessionId:CanonicalId<"session">;recordedAt:string}
async function fixture(prefix:string,units:number,contractualEnd?:string):Promise<Fixture>{const centerId=createCanonicalId<"center">(),userId=createCanonicalId<"access_user">(),studentId=createCanonicalId<"student_profile">(),pathId=createCanonicalId<"path_program">(),spaceId=createCanonicalId<"learning_space">(),classId=createCanonicalId<"running_class">(),subscriptionId=createCanonicalId<"subscription">(),movement=createCanonicalId<"service_unit_movement">(),enrollmentId=createCanonicalId<"enrollment">(),continuity=createCanonicalId<"seat_continuity">(),sessionId=createCanonicalId<"session">(),at=clock().toISOString(),recordedAt="2026-09-02T04:00:00.000Z";await db.batch([db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId,`${prefix}-${centerId.slice(-6)}`,prefix,at,at),db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(userId,at,at),db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,6,'YEAR_MONTH','ACTIVE',?,?,1)`).bind(studentId,prefix,at,at),db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(pathId,`${prefix}-${pathId.slice(-6)}`,prefix,at,at),db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,20,NULL,'ACTIVE',1,?,?)`).bind(spaceId,centerId,`${prefix}-${spaceId.slice(-6)}`,prefix,at,at),db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,3,'09:00','11:00','FIXED_COHORT',20,NULL,'ACTIVE',1,?,?)`).bind(classId,centerId,pathId,spaceId,prefix,at,at),db.prepare(`INSERT INTO subscriptions(id,student_profile_id,path_program_id,center_id,lifecycle,service_starts_on,contractual_ends_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,?,'DRAFT','2026-09-01',?,1,?,?,1)`).bind(subscriptionId,studentId,pathId,contractualEnd?centerId:null,contractualEnd??null,at,at),db.prepare(`INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,actor_user_id,created_at) VALUES(?,?,'PURCHASED',?,?,?)`).bind(movement,subscriptionId,units,userId,at),db.prepare(`UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=2 WHERE id=?`).bind(at,at,subscriptionId),db.prepare(`INSERT INTO enrollments(id,subscription_id,running_class_id,effective_from_local_date,seat_continuity_key,created_at,updated_at,version) VALUES(?,?,?,'2026-09-01',?,?,?,1)`).bind(enrollmentId,subscriptionId,classId,continuity,at,at),sessionInsert(sessionId,centerId,pathId,spaceId,classId,"2026-09-02",userId,at)]);return{centerId,userId,studentId,pathId,spaceId,classId,subscriptionId,enrollmentId,sessionId,recordedAt};}
async function additionalSession(f:Fixture,date:string,index:number):Promise<Fixture>{void index;const sessionId=createCanonicalId<"session">(),at=clock().toISOString();await sessionInsert(sessionId,f.centerId,f.pathId,f.spaceId,f.classId,date,f.userId,at).run();return{...f,sessionId,recordedAt:`${date}T04:00:00.000Z`};}
function sessionInsert(id:CanonicalId<"session">,center:CanonicalId<"center">,path:CanonicalId<"path_program">,space:CanonicalId<"learning_space">,runningClass:CanonicalId<"running_class">,date:string,user:CanonicalId<"access_user">,at:string){return db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,learning_space_optimal_concurrent_capacity,learning_space_hard_concurrent_capacity,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?||'T09:00',?||'T11:00',?||'T02:00:00.000Z',?||'T04:00:00.000Z','Asia/Ho_Chi_Minh','FIXED_COHORT',1,'test','{}',20,NULL,20,NULL,'SCHEDULED',1,?,?,?)`).bind(id,center,path,space,runningClass,date,date,date,date,date,user,at,at);}
async function confirmedBooking(f:Fixture,basis:"EXPLORE"|"PAID_EXTRA"|"CAMPAIGN_EVENT"|"MAKE_UP"|"OCCURRENCE_SWAP"|"ADVANCE_UNIT",sourceSessionId?:CanonicalId<"session">){const booking=await bookings.create(ctx(),{...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,bookingBasis:basis,sourceSessionId:sourceSessionId??null});return (await bookings.confirm(ctx(),booking.id,{...replay(),expectedVersion:1,actorUserId:f.userId})).booking.id;}
function replay(){return{idempotencyKeyHash:(sequence++).toString(16).padStart(64,"0"),requestFingerprint:(sequence++).toString(16).padStart(64,"0")};}
async function consumes(id:CanonicalId<"subscription">){return Number((await db.prepare(`SELECT count(*) count FROM service_unit_movements WHERE subscription_id=? AND movement_type='CONSUME'`).bind(id).first<{count:number}>())?.count??0);}
async function energySeeds(studentId:CanonicalId<"student_profile">){return Number((await db.prepare(`SELECT balance FROM pinoria_resource_wallets WHERE student_profile_id=? AND resource_type='ENERGY_SEED'`).bind(studentId).first<{balance:number}>())?.balance??0);}
async function attendanceSeedGrants(attendanceId:CanonicalId<"attendance">){return Number((await db.prepare(`SELECT count(*) count FROM pinoria_resource_ledger WHERE resource_type='ENERGY_SEED' AND reason='ATTENDANCE' AND reference_type='ATTENDANCE' AND reference_id=?`).bind(attendanceId).first<{count:number}>())?.count??0);}
async function count(table:string):Promise<number|null>{if(!await db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).bind(table).first())return null;return Number((await db.prepare(`SELECT count(*) count FROM ${table}`).first<{count:number}>())?.count??0);}
async function diaryAuthority(sessionId:CanonicalId<"session">){const session=await db.prepare(`SELECT path_program_id,created_by_user_id FROM sessions WHERE id=?`).bind(sessionId).first<{path_program_id:string;created_by_user_id:string}>();if(!session)throw new Error("Session missing");const existingSyllabus=await db.prepare(`SELECT id FROM syllabi WHERE path_program_id=? ORDER BY id LIMIT 1`).bind(session.path_program_id).first<{id:string}>(),existingOwner=await db.prepare(`SELECT staff_member_id FROM session_learning_owners WHERE session_id=?`).bind(sessionId).first<{staff_member_id:string}>(),at=clock().toISOString();let syllabusId=existingSyllabus?.id as CanonicalId<"syllabus">|undefined,staffId=existingOwner?.staff_member_id as CanonicalId<"staff_member">|undefined;if(!syllabusId){syllabusId=createCanonicalId<"syllabus">();await db.prepare(`INSERT INTO syllabi(id,path_program_id,title,publication_status,sort_order,version,created_at,updated_at) VALUES(?,?,?,'PUBLISHED',0,1,?,?)`).bind(syllabusId,session.path_program_id,"C1B test syllabus",at,at).run();}if(!staffId){staffId=createCanonicalId<"staff_member">();await db.batch([db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffId,"C1B owner",at,at),db.prepare(`INSERT INTO session_learning_owners(session_id,staff_member_id,assigned_at,assigned_by_user_id,assignment_source,updated_at,version) VALUES(?,?,?,?,'OPERATOR',?,1)`).bind(sessionId,staffId,at,session.created_by_user_id,at)]);}return{syllabusId,staffId};}

describe("PAP-1351 direct Diary consumption",()=>{
  it("counts direct links across Centers through the inclusive end date, independent of enrollment and missions",async()=>{
    const f=await fixture("pap1351-diary",3,"2026-09-08"),at=clock().toISOString();
    const other=await fixture("pap1351-foreign",2,"2026-12-01");
    const nextClass=createCanonicalId<"running_class">();
    const moved=createCanonicalId<"enrollment">();
    await db.batch([
      db.prepare("INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,4,'09:00','11:00','FIXED_COHORT',20,NULL,'ACTIVE',1,?,?)").bind(nextClass,f.centerId,f.pathId,f.spaceId,"PAP1351 transfer target",at,at),
      db.prepare("UPDATE enrollments SET effective_until_exclusive_local_date='2026-09-08',updated_at=?,version=2 WHERE id=?").bind(at,f.enrollmentId),
      db.prepare("INSERT INTO enrollments(id,subscription_id,running_class_id,effective_from_local_date,predecessor_enrollment_id,seat_continuity_key,transition_kind,created_at,updated_at,version) VALUES(?,?,?,'2026-09-08',?,?,'SCHEDULE_TRANSFER',?,?,1)").bind(moved,f.subscriptionId,nextClass,f.enrollmentId,createCanonicalId<"seat_continuity">(),at,at)
    ]);
    const diary=(cls:string|null,key:string,student=f.studentId,center=f.centerId,path=f.pathId)=>{const id=createCanonicalId<"learning_path_diary">();return{id,statement:db.prepare("INSERT INTO learning_path_diaries(id,center_id,student_id,teaching_context_key,path_key,running_class_id,registered_at,registered_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(id,center,student,key,path,cls,at,f.userId,at,at)};};
    const start=diary(f.classId,f.classId+":2026-09-01");
    // This suite rehearses 0222. Apply the real additive migration only inside this isolated test.
    const consumption=rehearsal.TEST_MIGRATIONS.filter(m=>m.name==="0231_subscription_diary_consumption.sql");
    expect(consumption).toHaveLength(1);
    await applyD1Migrations(db,consumption);
    await db.prepare("UPDATE subscriptions SET purchased_sessions=5 WHERE id=?").bind(f.subscriptionId).run();
    const rows=[start,diary(f.classId,f.classId+":2026-09-07"),diary(nextClass,nextClass+":2026-09-08"),diary(nextClass,nextClass+":2026-09-20"),
      diary(f.classId,f.classId+":2026-08-31"),diary(f.classId,f.classId+":2026-09-08"),diary(nextClass,nextClass+":2026-09-07"),
      diary(nextClass,nextClass+":2026-09-31"),diary(nextClass,"legacy:2026-09-15"),diary(null,"no-class:2026-09-16"),
      diary(other.classId,other.classId+":2026-09-18"),
      diary(f.classId,f.classId+":2026-09-03",other.studentId),diary(f.classId,f.classId+":2026-09-04",f.studentId,other.centerId),diary(f.classId,f.classId+":2026-09-05",f.studentId,f.centerId,other.pathId)];
    await db.batch(rows.map(r=>r.statement));
    await db.prepare("INSERT INTO learning_path_diary_missions(id,diary_id,mission_code_snapshot,mission_name_snapshot,ordinal,assigned_at,assigned_by_user_id) VALUES(?,?,'M1','Mission one',1,?,?)").bind(createCanonicalId<"learning_path_diary_mission">(),start.id,at,f.userId).run();
    await db.prepare("UPDATE learning_path_diaries SET draft_saved_at=?,draft_saved_by_user_id=?,version=2 WHERE id=?").bind(at,f.userId,start.id).run();
    await db.prepare("UPDATE learning_path_diary_missions SET completed=1,outcome_saved_at=?,outcome_saved_by_user_id=? WHERE diary_id=?").bind(at,f.userId,start.id).run();
    await db.prepare("INSERT INTO learning_path_diary_missions(id,diary_id,mission_code_snapshot,mission_name_snapshot,ordinal,assigned_at,assigned_by_user_id) VALUES(?,?,'M2','Mission two',2,?,?)").bind(createCanonicalId<"learning_path_diary_mission">(),start.id,at,f.userId).run();
    const tables=["subscriptions","enrollments","learning_path_diaries","learning_path_diary_missions","service_unit_movements","audit_events","command_receipts","bills","bill_items"];
    const snapshot=()=>Promise.all(tables.map(async table=>(await db.prepare("SELECT * FROM "+table+" ORDER BY 1").all()).results));
    const readOnly={prepare:(sql:string)=>{if(!/^\s*SELECT/i.test(sql)||/\b(?:INSERT|UPDATE|DELETE|service_unit_movements)\b/i.test(sql))throw new Error("Unexpected non-Diary read");return db.prepare(sql);},batch:()=>{throw new Error("Projection cannot batch writes");}} as unknown as D1Database;
    const before=await snapshot(),projection=()=>readDiaryConsumption(readOnly,f.subscriptionId,f.centerId);
    expect(await projection()).toMatchObject({status:"AVAILABLE",purchasedSessions:5,consumedSessions:6,remainingSessions:-1,overage:true,provenance:"DIRECT_DIARY_LINK"});
    expect(await projection()).toEqual(await projection());
    await expect(readDiaryConsumption(readOnly,f.subscriptionId,other.centerId)).rejects.toMatchObject({httpStatus:404});
    expect(await snapshot()).toEqual(before);
    const second=createCanonicalId<"subscription">();
    await db.batch([db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,center_id,lifecycle,service_starts_on,contractual_ends_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,?,'DRAFT','2026-09-08','2026-12-01',1,?,?,1)").bind(second,f.studentId,f.pathId,f.centerId,at,at),
      db.prepare("INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,actor_user_id,created_at) VALUES(?,?,'PURCHASED',1,?,?)").bind(createCanonicalId<"service_unit_movement">(),second,f.userId,at),
      db.prepare("UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=2 WHERE id=?").bind(at,at,second),
      db.prepare("INSERT INTO enrollments(id,subscription_id,running_class_id,effective_from_local_date,seat_continuity_key,created_at,updated_at,version) VALUES(?,?,?,'2026-09-08',?,?,?,1)").bind(createCanonicalId<"enrollment">(),second,nextClass,createCanonicalId<"seat_continuity">(),at,at)
    ]);
    const sources=await readDiarySources(readOnly,f.subscriptionId,f.centerId,()=>Promise.resolve(true));
    expect(sources.map(s=>s.day)).toEqual(["2026-09-08","2026-09-08","2026-09-07","2026-09-07","2026-09-01"]);
    expect(sources.at(-1)?.id).toBe(start.id);
    const ambiguousBefore=await snapshot();
    expect(await projection()).toMatchObject({consumedSessions:6,remainingSessions:-1,overage:true});
    expect(await readDiaryConsumption(readOnly,second,f.centerId)).toMatchObject({consumedSessions:0,purchasedSessions:null,remainingSessions:null,overage:null});
    expect(await snapshot()).toEqual(ambiguousBefore);
  },120_000);
});
