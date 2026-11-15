import type { RequestContext } from "../../../app/request-context";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { AccessService } from "../../access-control/application/access-service";
import type { CenterId } from "../../center/domain/center";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { PayrollPeriodService } from "./payroll-period-service";
import { resolvePayrollVerifiedNames } from "./payroll-verified-name";
import { PayrollSettlementService, type SettlementPreview } from "./payroll-settlement-service";

type PeriodId = CanonicalId<"payroll_period">;
type StaffId = CanonicalId<"staff_member">;
type Guard = Pick<AccessService, "authorizeSurface" | "authorize">;
export type PeriodStaffStatus = "DRAFT" | "PENDING" | "FINALIZED" | "PAID" | "ARCHIVED_UNAVAILABLE";
export interface PeriodStaffRow {
 staffMemberId: StaffId; staffName?:string|null; status: PeriodStaffStatus; amountMinor: number | null;
 /** A real Timekeeping session exists, including OPEN without checkout; shift-only is not clock evidence. */
 hasTimekeepingEvidence: boolean;
 provisionalAmountMinor: number | null; warnings: string[];
 preview: SettlementPreview | null; settlementId: string | null;
}
export interface PeriodAmountBuckets {
 draftMinor: number; finalizedMinor: number; paidMinor: number; pendingProvisionalMinor: number;
 draftCount: number; pendingCount: number; finalizedCount: number;
 paidCount: number; archivedUnavailableCount: number;
}
export interface PeriodStaffPage {
 period: {id: PeriodId; name: string; startDate: string; endDate: string; status: "ACTIVE" | "ARCHIVED"};
 rows: PeriodStaffRow[]; totalStaffCount: number; staffWithWorkEvidenceCount:number; limit: number; offset: number; nextOffset: number | null;
 totalsScope: "FULL_PERIOD";
 pageTotals: PeriodAmountBuckets;
 periodTotals: PeriodAmountBuckets & {knownMinor: number; hasPending: boolean; hasUnavailable: boolean};
 // Live Draft and Pending are read-time estimates, not immutable financial snapshots.
 asOf: string;
}
const union = [
 "SELECT staff_member_id FROM ("+
 "SELECT staff_member_id FROM workforce_shift_assignments WHERE center_id=? AND work_date BETWEEN ? AND ?"+
 " UNION ALL SELECT staff_member_id FROM workforce_timekeeping_sessions WHERE center_id=? AND work_date BETWEEN ? AND ?)",
 "SELECT staff_member_id FROM payroll_daily_override_events WHERE center_id=? AND work_date BETWEEN ? AND ?",
 "SELECT staff_member_id FROM payroll_period_staff_adjustments WHERE center_id=? AND period_id=?",
 "SELECT staff_member_id FROM payroll_extra_time_decisions WHERE center_id=? AND work_date BETWEEN ? AND ?",
 "SELECT staff_member_id FROM payroll_staff_settlements WHERE center_id=? AND period_id=?",
].join(" UNION ALL ");
const MAX_STAFF = 1000;
function buckets(): PeriodAmountBuckets {
 return {draftMinor: 0, finalizedMinor: 0, paidMinor: 0, pendingProvisionalMinor: 0,
  draftCount: 0, pendingCount: 0, finalizedCount: 0, paidCount: 0, archivedUnavailableCount: 0};
}
function addSafe(a: number, b: number): number {
 const sum = a + b;
 if (!Number.isSafeInteger(sum) || Math.abs(sum) > 1_000_000_000_000) conflict("PAYROLL_PERIOD_TOTAL_OVERFLOW");
 return sum;
}
function accumulate(target: PeriodAmountBuckets, row: PeriodStaffRow): void {
 if (row.status === "PAID") {target.paidCount++; target.paidMinor = addSafe(target.paidMinor, row.amountMinor ?? 0);}
 if (row.status === "FINALIZED") {target.finalizedCount++; target.finalizedMinor = addSafe(target.finalizedMinor, row.amountMinor ?? 0);}
 if (row.status === "DRAFT") {target.draftCount++; target.draftMinor = addSafe(target.draftMinor, row.amountMinor ?? 0);}
 if (row.status === "PENDING") {target.pendingCount++;
  target.pendingProvisionalMinor = addSafe(target.pendingProvisionalMinor, row.provisionalAmountMinor ?? 0);}
 if (row.status === "ARCHIVED_UNAVAILABLE") target.archivedUnavailableCount++;
}
export class PayrollPeriodRollupService {
 constructor(private readonly db: D1Database, private readonly access: Guard,
  private readonly clock: () => Date = () => new Date()) {}
 async page(ctx: RequestContext, principal: AccessPrincipal, centerId: CenterId, periodId: PeriodId,
  limit = 25, offset = 0): Promise<PeriodStaffPage> {
  const scope = {centerId};
  await this.access.authorizeSurface(principal, "BO", scope);
  for (const permission of ["payroll.period.view", "payroll.daily.view", "payroll.settlement.view"])
   await this.access.authorize(principal, permission, scope);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 ||
   !Number.isSafeInteger(offset) || offset < 0 || offset > 10000) invalid();
  const period = await new PayrollPeriodService(this.db, this.access, this.clock).get(principal, centerId, periodId);
  // Timekeeping can have assignment_id NULL. Keep only five top-level union terms for D1.
  const args = [centerId, period.startDate, period.endDate,
   centerId, period.startDate, period.endDate,
   centerId, period.startDate, period.endDate, centerId, periodId,
   centerId, period.startDate, period.endDate, centerId, periodId];
  // Deduplicate before pagination. A hard bound prevents silently truncated D1 .all() results.
  const candidates = await this.db.prepare("SELECT c.staff_member_id, EXISTS ("+
   "SELECT 1 FROM workforce_timekeeping_sessions t WHERE t.center_id=? AND t.staff_member_id=c.staff_member_id "+
   "AND t.work_date BETWEEN ? AND ?) AS has_timekeeping_evidence FROM ("+
   "SELECT DISTINCT staff_member_id FROM (" + union + ")) c ORDER BY c.staff_member_id LIMIT ?")
   .bind(centerId, period.startDate, period.endDate, ...args, MAX_STAFF + 1)
   .all<{staff_member_id: string;has_timekeeping_evidence: number}>();
  if (candidates.results.length > MAX_STAFF) conflict("PAYROLL_PERIOD_STAFF_LIMIT");
  const settlementService = new PayrollSettlementService(this.db, this.access, this.clock);
  const rows: PeriodStaffRow[] = [];
  const pageTotals = buckets(), fullTotals = buckets(); let staffWithWorkEvidenceCount=0;
  for (let i = 0; i < candidates.results.length; i++) {
   const staffId = candidates.results[i]!.staff_member_id as StaffId;
   const hasTimekeepingEvidence = candidates.results[i]!.has_timekeeping_evidence === 1;
   const inPage = i >= offset && i < offset + limit;
   const stored = await this.db.prepare("SELECT id FROM payroll_staff_settlements WHERE center_id=? AND period_id=? AND staff_member_id=?")
    .bind(centerId, periodId, staffId).first<{id: string}>();
   let result: PeriodStaffRow;
   if (stored) {
    const settlement = await settlementService.get(principal, centerId, stored.id as CanonicalId<"payroll_staff_settlement">);
    result = {staffMemberId: staffId, status: settlement.status, amountMinor: settlement.amountMinor, hasTimekeepingEvidence,
     provisionalAmountMinor: null, warnings: settlement.snapshot.warnings ?? [],
     preview: inPage ? settlement.snapshot : null, settlementId: settlement.id};
   } else if (period.status === "ARCHIVED") {
    result = {staffMemberId: staffId, status: "ARCHIVED_UNAVAILABLE", amountMinor: null, hasTimekeepingEvidence,
     provisionalAmountMinor: null, warnings: [], preview: null, settlementId: null};
   } else {
    const draft = await settlementService.preview(ctx, principal, centerId, periodId, staffId);
    const pending = draft.warnings.length > 0;
    result = {staffMemberId: staffId, status: pending ? "PENDING" : "DRAFT", hasTimekeepingEvidence,
     amountMinor: pending ? null : draft.amountMinor,
     provisionalAmountMinor: pending ? draft.amountMinor : null,
     warnings: draft.warnings, preview: inPage ? draft : null, settlementId: null};
   }
   if(result.hasTimekeepingEvidence||result.status==="FINALIZED"||result.status==="PAID")staffWithWorkEvidenceCount++;
   accumulate(fullTotals, result);
   if (inPage) {rows.push(result); accumulate(pageTotals, result);}
  }
  const totalStaffCount = candidates.results.length;
  const {staff}=await resolvePayrollVerifiedNames(this.db,rows.map(r=>r.staffMemberId),[]);
  return {period: {id: period.id, name: period.name, startDate: period.startDate, endDate: period.endDate,
   status: period.status}, rows:rows.map(r=>({...r,staffName:staff.get(r.staffMemberId)??null})), totalStaffCount, staffWithWorkEvidenceCount, limit, offset,
   nextOffset: offset + limit < totalStaffCount ? offset + limit : null,
   totalsScope: "FULL_PERIOD", pageTotals,
   periodTotals: {...fullTotals, knownMinor: addSafe(addSafe(fullTotals.draftMinor, fullTotals.finalizedMinor),
    fullTotals.paidMinor), hasPending: fullTotals.pendingCount > 0,
    hasUnavailable: fullTotals.archivedUnavailableCount > 0},
   asOf: this.clock().toISOString()};
 }
}
function invalid(): never {throw new DomainError({code: ErrorCode.InvalidInput,
 message: "Invalid payroll page", category: "validation", httpStatus: 400});}
function conflict(message: string): never {throw new DomainError({code: ErrorCode.Conflict,
 message, category: "conflict", httpStatus: 409});}
