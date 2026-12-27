import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { AccessPrincipal, AccessResourceContext } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import type { StaffDutyBoardDeliveryContextProvider } from "../../delivery/application/staff-duty-board-context-provider";
import type { StaffDutyGateAction } from "../domain/staff-duty";
import type { TimekeepingSession } from "../domain/timekeeping";
import type {
  StaffDutyBoard,
  StaffDutyBriefingSource,
  StaffDutyCheckoutException,
  StaffDutyManagerApprovalAuthorizer,
  StaffDutyManagerApprovalProof,
} from "../domain/staff-duty-runtime";
import { D1StaffDutyRepository } from "../infrastructure/d1/staff-duty-repository";
import type { WorkforceStaffDutyGateService } from "./staff-duty-gate-service";
import { StaffDutySpaceBoardProjectionService } from "./staff-duty-space-board-projection";

export interface StaffDutySelfAuthorizer {
  authorize(principal:AccessPrincipal,permission:string,resource:AccessResourceContext):Promise<void>;
}

export interface StaffDutyCenterReader { getCenter(centerId:CenterId):Promise<{id:CenterId;displayName:string}|null>; }

export interface StaffDutyCheckoutExceptionReview {
  exception: StaffDutyCheckoutException;
  staff: { id: CanonicalId<"staff_member">; displayLabel: string };
  center: { id: CenterId; displayName: string };
  session: { id: CanonicalId<"timekeeping_session">; status: "OPEN" | "CLOSED"; workDate: string; checkInAt: string; checkOutAt: string | null };
  shift: { displayLabel: string; startLocalTime: string; endLocalTime: string } | null;
}

export class WorkforceStaffDutyService {
  private readonly repository:D1StaffDutyRepository;

  constructor(
    private readonly db:D1Database,
    private readonly authorizer:StaffDutySelfAuthorizer,
    private readonly briefings:StaffDutyBriefingSource,
    private readonly gate:WorkforceStaffDutyGateService,
    private readonly managerApproval:StaffDutyManagerApprovalAuthorizer,
    private readonly clock:()=>Date=()=>new Date(),
    private readonly centers?:StaffDutyCenterReader,
    private readonly spaceBoardDelivery?:StaffDutyBoardDeliveryContextProvider,
  ) { this.repository=new D1StaffDutyRepository(db); }

  async getSelfBoard(principal:AccessPrincipal,input:{centerId:CenterId;workDate:string;action?:StaffDutyGateAction;milestoneRef?:string|null}):Promise<StaffDutyBoard>{
    const staffMemberId=requireStaff(principal);
    await this.authorizeSelf(principal,staffMemberId,input.centerId,"staff.timekeeping.view_self");
    const current=await this.findOpenSession(staffMemberId);
    const action=input.action??(current?"TIMED_MILESTONE":"CHECK_IN");
    if(action!=="CHECK_IN"&&!current)conflict("An open TimekeepingSession is required for this duty phase");
    if(action==="CHECK_IN"&&current)conflict("CHECK_IN duty board is unavailable while a TimekeepingSession is open");
    if(action!=="CHECK_IN"&&current&&(current.centerId!==input.centerId||current.workDate!==input.workDate))conflict("Duty board context must match the current open TimekeepingSession");
    const now=this.clock().toISOString();
    const gate=await this.gate.evaluate({
      action,staffMemberId,centerId:input.centerId,workDate:input.workDate,now,mode:"ADVISORY",
      ...(current?{timekeepingSessionId:current.id}:{}),
      ...(input.milestoneRef?{milestoneRef:input.milestoneRef}:{}),
    });
    const briefing=await this.briefings.getBriefing({staffMemberId,centerId:input.centerId,workDate:input.workDate});
    const acknowledgement=briefing?await this.repository.find({staffMemberId,centerId:input.centerId,workDate:input.workDate,briefingRef:briefing.briefingRef,briefingRevision:briefing.revision}):null;
    const checkoutException=current?await this.repository.findLatestForSession(current.id):null;
    if(!this.spaceBoardDelivery)conflict("Space duty Delivery context provider is unavailable");
    const projector=new StaffDutySpaceBoardProjectionService(this.db,this.spaceBoardDelivery);
    const spaceDuties=action==="CHECK_IN"
      ?await projector.list({staffMemberId,centerId:input.centerId,workDate:input.workDate})
      :current?.assignmentId
        ?await projector.list({staffMemberId,centerId:input.centerId,workDate:input.workDate,shiftAssignmentId:current.assignmentId})
        :[];
    const timekeepingSession=current?{id:current.id,assignmentId:current.assignmentId,status:"OPEN" as const,workDate:current.workDate,checkInAt:current.checkInAt}:null;
    return {staffMemberId,centerId:input.centerId,workDate:input.workDate,phase:action,timekeepingSession,briefing,acknowledgement,gate,duties:gate.obligations,spaceDuties,checkoutException};
  }

  async leaderHandoff(principal:AccessPrincipal,input:{centerId:CenterId;workDate:string;sessionId:string},note?:string){
    const staff=requireStaff(principal);
    await this.authorizeSelf(principal,staff,input.centerId,"staff.timekeeping.view_self");
    const session=await this.findOpenSession(staff);
    if(!session||session.id!==input.sessionId||session.workDate!==input.workDate||session.centerId!==input.centerId)
      conflict("Shift changed");
    const scope=`FROM workforce_timekeeping_sessions s
      JOIN workforce_staff_members m ON m.id=s.staff_member_id AND m.status='active'
      JOIN workforce_shift_assignments a ON a.id=s.assignment_id AND a.status='ACTIVE' AND a.staff_member_id=m.id
        AND a.center_id=s.center_id AND a.work_date=s.work_date
      JOIN workforce_shift_leader_responsibilities l ON l.shift_assignment_id=a.id AND l.status='ACTIVE'
        AND l.center_id=a.center_id AND l.work_date=a.work_date
      WHERE s.id=? AND s.staff_member_id=? AND s.center_id=? AND s.work_date=? AND s.status='OPEN'`;
    const args=[session.id,staff,input.centerId,input.workDate];
    const leader=await this.db.prepare("SELECT l.id "+scope).bind(...args).first<{id:string}>();
    if(!leader){
      if(note!==undefined)forbidden("Active shift leader required");
      return {eligible:false,ready:false,receipt:null};
    }
    const at=this.clock().toISOString();
    const gate=await this.gate.evaluate({staffMemberId:staff,centerId:input.centerId,workDate:input.workDate,
      timekeepingSessionId:session.id,action:"CHECK_OUT",mode:"ENFORCED",now:at});
    const ready=gate.allowed&&!gate.blockers.length&&!gate.unavailableSources.length;
    if(note!==undefined){
      await this.authorizeSelf(principal,staff,input.centerId,"staff.timekeeping.record_self");
      if(note.trim().length<3||note.length>500)invalid("Handoff note must contain 3 to 500 characters");
      if(!ready)conflict("Unresolved checkout duties");
      await this.db.prepare(`INSERT INTO workforce_shift_leader_handoffs(session_id,responsibility_id,recorded_by,note,recorded_at)
        SELECT s.id,l.id,?,?,? ${scope} AND l.id=? ON CONFLICT(session_id) DO NOTHING`)
        .bind(principal.userId,note.trim(),at,...args,leader.id).run();
    }
    const receipt=await this.db.prepare("SELECT session_id AS sessionId,note,recorded_at AS recordedAt FROM workforce_shift_leader_handoffs WHERE session_id=? AND responsibility_id=? AND recorded_by=?")
      .bind(session.id,leader.id,principal.userId).first<{sessionId:string;note:string;recordedAt:string}>();
    if(note!==undefined&&receipt?.note!==note.trim())conflict("Refresh handoff");
    return {eligible:true,ready,receipt};
  }

  async acknowledgeSelf(context:RequestContext,principal:AccessPrincipal,input:{centerId:CenterId;workDate:string;briefingRef:string;briefingRevision:string}) {
    const staffMemberId=requireStaff(principal);
    await this.authorizeSelf(principal,staffMemberId,input.centerId,"staff.timekeeping.record_self");
    const current=await this.findOpenSession(staffMemberId);
    if(current)conflict("Briefing acknowledgement must occur before CHECK_IN");
    const briefing=await this.briefings.getBriefing({staffMemberId,centerId:input.centerId,workDate:input.workDate});
    if(!briefing||briefing.briefingRef!==input.briefingRef||briefing.revision!==input.briefingRevision)conflict("Briefing revision is stale");
    const at=this.clock().toISOString();
    const value={id:createCanonicalId<"staff_duty_acknowledgement">(),staffMemberId,centerId:input.centerId,workDate:input.workDate,briefingRef:briefing.briefingRef,briefingRevision:briefing.revision,acknowledgedAt:at,actorUserId:principal.userId};
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"WORKFORCE_STAFF_DUTY_BRIEFING_ACKNOWLEDGED","staff_duty_acknowledgement",value.id,{staffMemberId,centerId:input.centerId,workDate:input.workDate,briefingRef:value.briefingRef,briefingRevision:value.briefingRevision},{type:"user",id:principal.userId},at));
    return this.repository.createAcknowledgement(value,audit);
  }

  async requestCheckoutException(context:RequestContext,principal:AccessPrincipal,input:{reason:string}):Promise<StaffDutyCheckoutException>{
    const staffMemberId=requireStaff(principal),current=await this.findOpenSession(staffMemberId);
    if(!current)conflict("No open TimekeepingSession exists for checkout exception");
    await this.authorizeSelf(principal,staffMemberId,current.centerId,"staff.timekeeping.record_self");
    const gate=await this.gate.evaluate({action:"CHECK_OUT",staffMemberId,centerId:current.centerId,workDate:current.workDate,now:this.clock().toISOString(),timekeepingSessionId:current.id,mode:"ADVISORY"});
    const ambiguous=gate.blockers.filter(item=>item.code!=="UNRESOLVED_OBLIGATION");
    if(ambiguous.length)conflict("Checkout exception cannot bypass unavailable or ambiguous duty state");
    const obligationRefs=unresolvedRefs(gate.obligations);
    if(!obligationRefs.length)conflict("Checkout exception requires at least one unresolved duty");
    const reason=boundedReason(input.reason),at=this.clock().toISOString(),obligationSetHash=await hashRefs(obligationRefs);
    const value:StaffDutyCheckoutException={id:createCanonicalId<"staff_duty_checkout_exception">(),timekeepingSessionId:current.id,staffMemberId,centerId:current.centerId,reason,obligationRefs,obligationSetHash,status:"REQUESTED",requestedAt:at,requestedByUserId:principal.userId,approvedAt:null,approvedByUserId:null,approvalProofRef:null,version:1};
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"WORKFORCE_STAFF_DUTY_CHECKOUT_EXCEPTION_REQUESTED","staff_duty_checkout_exception",value.id,{timekeepingSessionId:current.id,staffMemberId,centerId:current.centerId,reason,obligationRefs,obligationSetHash},{type:"user",id:principal.userId},at));
    return this.repository.createException(value,audit);
  }

  async listCheckoutExceptionReviews(
    principal: AccessPrincipal,
    input: { centerId: CenterId; limit?: number; cursor?: string | null },
  ): Promise<{items:StaffDutyCheckoutExceptionReview[];nextCursor:string|null}> {
    await this.authorizer.authorize(principal, "workforce.duty_exception.view", { centerId: input.centerId });
    const page = await this.repository.listForCenter(input.centerId, { ...(input.limit===undefined?{}:{limit:input.limit}), cursor: decodeReviewCursor(input.cursor) });
    return { items: await Promise.all(page.items.map((exception) => this.review(exception))), nextCursor: page.nextCursor ? encodeReviewCursor(page.nextCursor) : null };
  }

  async approveCheckoutException(context:RequestContext,input:{exceptionId:CanonicalId<"staff_duty_checkout_exception">;expectedVersion:number;proof:StaffDutyManagerApprovalProof}):Promise<StaffDutyCheckoutException>{
    const exception=await this.repository.findById(input.exceptionId);
    if(!exception||exception.status!=="REQUESTED")conflict("Checkout exception is missing or already resolved");
    const now=this.clock(),verifiedAt=Date.parse(input.proof.verifiedAt);
    if(!Number.isFinite(verifiedAt)||verifiedAt>now.valueOf()+30_000||now.valueOf()-verifiedAt>5*60_000)forbidden("Manager approval proof is not fresh");
    await this.managerApproval.authorize({proof:input.proof,centerId:exception.centerId,targetStaffMemberId:exception.staffMemberId});
    const current=await this.findOpenSession(exception.staffMemberId);
    if(!current||current.id!==exception.timekeepingSessionId)conflict("Checkout exception no longer targets the current open session");
    const gate=await this.gate.evaluate({action:"CHECK_OUT",staffMemberId:exception.staffMemberId,centerId:exception.centerId,workDate:current.workDate,now:now.toISOString(),timekeepingSessionId:current.id,mode:"ADVISORY"});
    if(gate.blockers.some(item=>item.code!=="UNRESOLVED_OBLIGATION"))conflict("Checkout exception cannot approve ambiguous duty state");
    const currentHash=await hashRefs(unresolvedRefs(gate.obligations));
    if(currentHash!==exception.obligationSetHash)conflict("Outstanding duties changed after the exception request");
    const at=now.toISOString();
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"WORKFORCE_STAFF_DUTY_CHECKOUT_EXCEPTION_APPROVED","staff_duty_checkout_exception",exception.id,{timekeepingSessionId:exception.timekeepingSessionId,staffMemberId:exception.staffMemberId,centerId:exception.centerId,obligationRefs:exception.obligationRefs,obligationSetHash:exception.obligationSetHash,approvalProofRef:input.proof.proofRef},{type:"user",id:input.proof.managerUserId},at));
    return this.repository.approve({id:exception.id,expectedVersion:input.expectedVersion,approvedAt:at,approvedByUserId:input.proof.managerUserId,approvalProofRef:input.proof.proofRef,expectedObligationSetHash:exception.obligationSetHash},audit);
  }

  private async review(exception: StaffDutyCheckoutException): Promise<StaffDutyCheckoutExceptionReview> {
    const row = await this.db.prepare(`SELECT
      e.staff_member_id,s.display_label staff_display_label,e.center_id,
      t.id timekeeping_session_id,t.status session_status,t.work_date,t.check_in_at,t.check_out_at,
      st.display_label shift_display_label,st.start_local_time,st.end_local_time
      FROM workforce_staff_duty_checkout_exceptions e
      JOIN workforce_staff_members s ON s.id=e.staff_member_id
      JOIN workforce_timekeeping_sessions t ON t.id=e.timekeeping_session_id
      LEFT JOIN workforce_shift_assignments a ON a.id=t.assignment_id
      LEFT JOIN workforce_shift_templates st ON st.id=a.shift_template_id
      WHERE e.id=?`).bind(exception.id).first<{
        staff_member_id:string;staff_display_label:string;center_id:string;
        timekeeping_session_id:string;session_status:"OPEN"|"CLOSED";work_date:string;check_in_at:string;check_out_at:string|null;
        shift_display_label:string|null;start_local_time:string|null;end_local_time:string|null;
      }>();
    if(!row)conflict("Checkout exception review context is unavailable");
    if(!this.centers)conflict("Checkout exception Center reader is unavailable");
    const center=await this.centers.getCenter(parseCanonicalId<"center">(row.center_id));
    if(!center)conflict("Checkout exception Center context is unavailable");
    return {
      exception,
      staff:{id:parseCanonicalId<"staff_member">(row.staff_member_id),displayLabel:row.staff_display_label},
      center:{id:center.id,displayName:center.displayName},
      session:{id:parseCanonicalId<"timekeeping_session">(row.timekeeping_session_id),status:row.session_status,workDate:row.work_date,checkInAt:row.check_in_at,checkOutAt:row.check_out_at},
      shift:row.shift_display_label&&row.start_local_time&&row.end_local_time?{displayLabel:row.shift_display_label,startLocalTime:row.start_local_time,endLocalTime:row.end_local_time}:null,
    };
  }

  private async authorizeSelf(principal:AccessPrincipal,staffMemberId:CanonicalId<"staff_member">,centerId:CenterId,permission:string){
    await this.authorizer.authorize(principal,permission,{centerId,targetStaffMemberId:staffMemberId});
  }

  private async findOpenSession(staffMemberId:CanonicalId<"staff_member">):Promise<TimekeepingSession|null>{
    const row=await this.db.prepare(`SELECT id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,created_at,updated_at FROM workforce_timekeeping_sessions WHERE staff_member_id=? AND status='OPEN'`).bind(staffMemberId).first<{id:string;staff_member_id:string;center_id:string;assignment_id:string|null;work_date:string;status:"OPEN"|"CLOSED";check_in_at:string;check_out_at:string|null;created_at:string;updated_at:string}>();
    return row?{id:parseCanonicalId<"timekeeping_session">(row.id),staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),centerId:parseCanonicalId<"center">(row.center_id),assignmentId:row.assignment_id?parseCanonicalId<"shift_assignment">(row.assignment_id):null,workDate:row.work_date,status:row.status,checkInAt:row.check_in_at,checkOutAt:row.check_out_at,createdAt:row.created_at,updatedAt:row.updated_at}:null;
  }
}

function requireStaff(principal:AccessPrincipal):CanonicalId<"staff_member">{if(!principal.staffMemberId)forbidden("An active linked StaffMember is required");return principal.staffMemberId;}
function unresolvedRefs(obligations:ReadonlyArray<{status:string;sourceDomain:string;sourceRef:string;type:string}>):string[]{return obligations.filter(item=>item.status==="PENDING"||item.status==="BLOCKED").map(item=>`${item.sourceDomain}::${item.type}::${item.sourceRef}`).sort();}
async function hashRefs(refs:ReadonlyArray<string>):Promise<string>{const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([...refs].sort())));return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");}
function boundedReason(value:string):string{const result=value.trim();if(result.length<1||result.length>500)invalid("Checkout exception reason must be 1-500 characters");return result;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingConflict,message,category:"conflict",httpStatus:409});}
function forbidden(message:string):never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message,category:"forbidden",httpStatus:403});}

function encodeReviewCursor(value:{requestedAt:string;id:CanonicalId<"staff_duty_checkout_exception">}):string{return btoa(JSON.stringify([value.requestedAt,value.id])).replace(/=+$/,"").replace(/\+/g,"-").replace(/\//g,"_");}
function decodeReviewCursor(value:string|null|undefined):{requestedAt:string;id:CanonicalId<"staff_duty_checkout_exception">}|null{if(!value)return null;try{const raw=value.replace(/-/g,"+").replace(/_/g,"/");const padded=raw+"=".repeat((4-raw.length%4)%4);const parsed:unknown=JSON.parse(atob(padded));if(!Array.isArray(parsed)||parsed.length!==2||typeof parsed[0]!=="string"||typeof parsed[1]!=="string")invalid("Invalid checkout exception cursor");return{requestedAt:parsed[0],id:parseCanonicalId<"staff_duty_checkout_exception">(parsed[1])};}catch{invalid("Invalid checkout exception cursor");}}
