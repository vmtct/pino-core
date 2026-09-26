import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import type { AuditEvent } from "../../../platform/audit/audit-event";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { SessionId } from "../../delivery/domain/session";

const MAX_ACTIVE_CLAIMS = 500;

type ClaimRow = { id: string; status: "RESERVED" | "RELEASED" | "CONSUMED" };
type ListingRow = { id: string; status: "DRAFT" | "PUBLISHED"; version: number };

export interface CalendarClosureOpenStudioSnapshot {
  consumedOpenStudio: boolean;
  openStudioClaimsToRelease: number;
  openStudioListingsToCancel: number;
}

export interface CalendarClosureOpenStudioPlan extends CalendarClosureOpenStudioSnapshot {
  statements: D1PreparedStatement[];
  guardAuditId: CanonicalId<"audit_event">;
}

export class CalendarClosureOpenStudioPlanner {
  constructor(private readonly db: D1Database) {}

  async inspect(sessionId: SessionId): Promise<CalendarClosureOpenStudioSnapshot> {
    const { claims, listings } = await this.rows(sessionId);
    return snapshot(claims, listings);
  }

  async plan(context: RequestContext, input: {
    sessionId: SessionId;
    actorUserId: CanonicalId<"access_user">;
    at: string;
    reason: string;
    calendarExclusionId: CanonicalId<"calendar_exclusion">;
  }): Promise<CalendarClosureOpenStudioPlan> {
    const { claims, listings } = await this.rows(input.sessionId);
    const state = snapshot(claims, listings);
    if (state.consumedOpenStudio) protectedTruth();
    const statements: D1PreparedStatement[] = [];
    let mutationAuditCount = 0;
    for (const claim of claims.filter((row) => row.status === "RESERVED")) {
      const id = parseCanonicalId<"open_studio_pass_claim">(claim.id);
      const event = createAuditEvent(context,"open_studio.pass_released","open_studio_pass_claim",id,{sessionId:input.sessionId,reason:input.reason,calendarExclusionId:input.calendarExclusionId},undefined,input.at);
      statements.push(
        this.db.prepare(`UPDATE open_studio_pass_claims SET status='RELEASED',released_at=?,released_actor_type='ACCESS_USER',released_actor_id=?,release_reason=? WHERE id=? AND status='RESERVED'`).bind(input.at,input.actorUserId,input.reason,id),
        conditionalOpenStudioAudit(this.db,event,`EXISTS(SELECT 1 FROM open_studio_pass_claims WHERE id=? AND status='RELEASED' AND released_actor_id=? AND release_reason=?)`,[id,input.actorUserId,input.reason]),
      );
      mutationAuditCount++;
    }
    for (const listing of listings) {
      const id = parseCanonicalId<"open_studio_listing">(listing.id);
      const event = createAuditEvent(context,"open_studio.listing_cancelled","open_studio_listing",id,{sessionId:input.sessionId,reason:input.reason,calendarExclusionId:input.calendarExclusionId},undefined,input.at);
      statements.push(
        this.db.prepare(`UPDATE open_studio_listings SET status='CANCELLED',cancelled_at=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND status IN ('DRAFT','PUBLISHED')`).bind(input.at,input.at,id,listing.version),
        conditionalOpenStudioAudit(this.db,event,`EXISTS(SELECT 1 FROM open_studio_listings WHERE id=? AND status='CANCELLED' AND version=?)`,[id,listing.version+1]),
      );
      mutationAuditCount++;
    }
    const guard = createAuditEvent(context,"open_studio.calendar_closure_reconciled","session",input.sessionId,{reason:input.reason,calendarExclusionId:input.calendarExclusionId,claimsReleased:state.openStudioClaimsToRelease,listingsCancelled:state.openStudioListingsToCancel},undefined,input.at);
    statements.push(guardedSummary(this.db,guard,input.sessionId,mutationAuditCount));
    return {...state,statements,guardAuditId:guard.id};
  }

  private async rows(sessionId: SessionId): Promise<{claims:ClaimRow[];listings:ListingRow[]}> {
    const [claimsResult,listingsResult] = await Promise.all([
      this.db.prepare(`SELECT c.id,c.status FROM open_studio_pass_claims c JOIN open_studio_listings l ON l.id=c.open_studio_listing_id WHERE l.session_id=? AND c.status IN ('RESERVED','CONSUMED') ORDER BY c.id LIMIT ?`).bind(sessionId,MAX_ACTIVE_CLAIMS+1).all<ClaimRow>(),
      this.db.prepare(`SELECT id,status,version FROM open_studio_listings WHERE session_id=? AND status IN ('DRAFT','PUBLISHED') ORDER BY id`).bind(sessionId).all<ListingRow>(),
    ]);
    if (claimsResult.results.length > MAX_ACTIVE_CLAIMS) tooMany();
    return {claims:claimsResult.results,listings:listingsResult.results};
  }
}

function snapshot(claims: ClaimRow[], listings: ListingRow[]): CalendarClosureOpenStudioSnapshot {
  return {consumedOpenStudio:claims.some((row)=>row.status==="CONSUMED"),openStudioClaimsToRelease:claims.filter((row)=>row.status==="RESERVED").length,openStudioListingsToCancel:listings.length};
}

function conditionalOpenStudioAudit(db:D1Database,event:AuditEvent,predicate:string,args:unknown[]):D1PreparedStatement {
  return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${predicate}`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...args);
}

function guardedSummary(db: D1Database,event: AuditEvent,sessionId: SessionId,mutationAuditCount:number): D1PreparedStatement {
  return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE
      NOT EXISTS(SELECT 1 FROM open_studio_pass_claims c JOIN open_studio_listings l ON l.id=c.open_studio_listing_id WHERE l.session_id=? AND c.status IN ('RESERVED','CONSUMED'))
      AND NOT EXISTS(SELECT 1 FROM open_studio_listings WHERE session_id=? AND status IN ('DRAFT','PUBLISHED'))
      AND (SELECT count(*) FROM audit_events WHERE request_id=? AND (
        (action='open_studio.pass_released' AND subject_type='open_studio_pass_claim' AND subject_id IN (SELECT c.id FROM open_studio_pass_claims c JOIN open_studio_listings l ON l.id=c.open_studio_listing_id WHERE l.session_id=? AND c.status='RELEASED'))
        OR (action='open_studio.listing_cancelled' AND subject_type='open_studio_listing' AND subject_id IN (SELECT id FROM open_studio_listings WHERE session_id=? AND status='CANCELLED'))
      ))=?`).bind(
    event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,
    sessionId,sessionId,event.requestId,sessionId,sessionId,mutationAuditCount,
  );
}
function tooMany(): never { throw new DomainError({code:ErrorCode.OpenStudioClaimSettlementConflict,message:"Calendar closure Open Studio reconciliation exceeds the bounded limit",category:"conflict",httpStatus:409}); }
function protectedTruth(): never { throw new DomainError({code:ErrorCode.OpenStudioClaimSettlementConflict,message:"Consumed Open Studio truth blocks Calendar closure reconciliation",category:"conflict",httpStatus:409}); }
