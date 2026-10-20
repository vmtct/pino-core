import type { RequestContext } from "../../../app/request-context";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { AccessService } from "../../access-control/application/access-service";
import type { CenterId } from "../../center/domain/center";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { PayrollPeriodService } from "./payroll-period-service";
import { PayrollSettlementService, type SettlementPreview } from "./payroll-settlement-service";

type PeriodId = CanonicalId<"payroll_period">;
type StaffId = CanonicalId<"staff_member">;
type Guard = Pick<AccessService, "authorizeSurface" | "authorize">;
export type PeriodStaffStatus = "DRAFT" | "PENDING" | "FINALIZED" | "PAID" | "ARCHIVED_UNAVAILABLE";
export interface PeriodStaffRow {
 staffMemberId: StaffId; status: PeriodStaffStatus; amountMinor: number | null;
 provisionalAmountMinor: number | null; warnings: string[];
 preview: SettlementPreview | null; settlementId: string | null;
}
export interface PeriodStaffPage {
 period: {id: PeriodId; name: string; startDate: string; endDate: string; status: "ACTIVE" | "ARCHIVED"};
 rows: PeriodStaffRow[]; totalStaffCount: number; limit: number; offset: number; nextOffset: number | null;
 totalsScope: "PAGE_ONLY";
 pageTotals: {draftMinor: number; finalizedMinor: number; paidMinor: number; pendingProvisionalMinor: number;
 draftCount: number; pendingCount: number; finalizedCount: number; paidCount: number; archivedUnavailableCount: number};
}
const union = [
 "SELECT staff_member_id FROM workforce_shift_assignments WHERE center_id=? AND work_date BETWEEN ? AND ?",
 "SELECT staff_member_id FROM workforce_timekeeping_sessions WHERE center_id=? AND work_date BETWEEN ? AND ?",
 "SELECT staff_member_id FROM payroll_daily_override_events WHERE center_id=? AND work_date BETWEEN ? AND ?",
 "SELECT staff_member_id FROM payroll_period_staff_adjustments WHERE center_id=? AND period_id=?",
 "SELECT staff_member_id FROM payroll_staff_settlements WHERE center_id=? AND period_id=?",
].join(" UNION ");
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
  const args = [centerId, period.startDate, period.endDate, centerId, period.startDate, period.endDate,
   centerId, period.startDate, period.endDate, centerId, periodId, centerId, periodId];
  const [count, list] = await Promise.all([
   this.db.prepare("SELECT count(*) total FROM (" + union + ")").bind(...args).first<{total: number}>(),
   this.db.prepare("SELECT staff_member_id FROM (" + union + ") ORDER BY staff_member_id LIMIT ? OFFSET ?")
    .bind(...args, limit, offset).all<{staff_member_id: string}>(),
  ]);
  const settlementService = new PayrollSettlementService(this.db, this.access, this.clock);
  const rows: PeriodStaffRow[] = [];
  const totals = {draftMinor: 0, finalizedMinor: 0, paidMinor: 0, pendingProvisionalMinor: 0,
   draftCount: 0, pendingCount: 0, finalizedCount: 0, paidCount: 0, archivedUnavailableCount: 0};
  for (const row of list.results) {
   const staffId = row.staff_member_id as StaffId;
   const saved = await this.db.prepare("SELECT id FROM payroll_staff_settlements WHERE center_id=? AND period_id=? AND staff_member_id=?")
    .bind(centerId, periodId, staffId).first<{id: string}>();
   if (saved) {
    const settlement = await settlementService.get(principal, centerId, saved.id as CanonicalId<"payroll_staff_settlement">);
    if (settlement.status === "PAID") { totals.paidMinor += settlement.amountMinor; totals.paidCount++; }
    else { totals.finalizedMinor += settlement.amountMinor; totals.finalizedCount++; }
    rows.push({staffMemberId: staffId, status: settlement.status, amountMinor: settlement.amountMinor,
     provisionalAmountMinor: null, warnings: settlement.snapshot.warnings ?? [],
     preview: settlement.snapshot, settlementId: settlement.id});
    continue;
   }
   if (period.status === "ARCHIVED") {
    totals.archivedUnavailableCount++;
    rows.push({staffMemberId: staffId, status: "ARCHIVED_UNAVAILABLE", amountMinor: null,
     provisionalAmountMinor: null, warnings: [], preview: null, settlementId: null});
    continue;
   }
   const draft = await settlementService.preview(ctx, principal, centerId, periodId, staffId);
   if (draft.warnings.length) { totals.pendingCount++; totals.pendingProvisionalMinor += draft.amountMinor; }
   else { totals.draftCount++; totals.draftMinor += draft.amountMinor; }
   rows.push({staffMemberId: staffId, status: draft.warnings.length ? "PENDING" : "DRAFT",
    amountMinor: draft.warnings.length ? null : draft.amountMinor,
    provisionalAmountMinor: draft.warnings.length ? draft.amountMinor : null,
    warnings: draft.warnings, preview: draft, settlementId: null});
  }
  if (Object.values(totals).some(x => !Number.isSafeInteger(x) || Math.abs(x) > 1_000_000_000_000))
   conflict("PAYROLL_PERIOD_TOTAL_OVERFLOW");
  const totalStaffCount = count?.total ?? 0;
  return {period: {id: period.id, name: period.name, startDate: period.startDate, endDate: period.endDate,
   status: period.status}, rows, totalStaffCount, limit, offset,
   nextOffset: offset + limit < totalStaffCount ? offset + limit : null,
   totalsScope: "PAGE_ONLY", pageTotals: totals};
 }
}
function invalid(): never { throw new DomainError({code: ErrorCode.InvalidInput, message: "Invalid payroll page",
 category: "validation", httpStatus: 400}); }
function conflict(message: string): never { throw new DomainError({code: ErrorCode.Conflict, message,
 category: "conflict", httpStatus: 409}); }
