/** PAP-804 manual pay-period rules. Server must enforce authorization separately. */
export type PayrollPeriod = {
  id: string; centerId: string; name: string; startDate: string; endDate: string;
  status: "ACTIVE" | "ARCHIVED";
};
export type PayrollPeriodInput = Pick<PayrollPeriod, "name" | "startDate" | "endDate">;
const dateFormat = /^\d{4}-\d{2}-\d{2}$/;
export function isCalendarDate(value: string): boolean {
  if (!dateFormat.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}
export function validatePayrollPeriod(input: PayrollPeriodInput): PayrollPeriodInput {
  const name = input.name.trim();
  if (!name || name.length > 120) throw new Error("PAYROLL_PERIOD_NAME_INVALID");
  if (!isCalendarDate(input.startDate) || !isCalendarDate(input.endDate) || input.startDate > input.endDate)
    throw new Error("PAYROLL_PERIOD_DATE_INVALID");
  return {name, startDate:input.startDate, endDate:input.endDate};
}
export function overlapsPayrollPeriod(
  candidate: Pick<PayrollPeriod,"startDate"|"endDate"|"centerId">,
  existing: readonly PayrollPeriod[],
  excludeId?: string
): boolean {
  return existing.some(p => p.status === "ACTIVE" && p.centerId === candidate.centerId &&
    p.id !== excludeId && p.startDate <= candidate.endDate && p.endDate >= candidate.startDate);
}
export function assertPeriodDateEditable(finalizedStaffCount: number): void {
  if (!Number.isSafeInteger(finalizedStaffCount) || finalizedStaffCount < 0) throw new Error("PAYROLL_SETTLEMENT_COUNT_INVALID");
  if (finalizedStaffCount > 0) throw new Error("PAYROLL_PERIOD_DATES_LOCKED");
}
