// PAP-3068. Only explicitly versioned sales may use this projection.
// All date strings are Center-local civil dates, never timestamps.
export const sessionOptions = [24, 36, 48, 60, 72, 96] as const;
export const monthOptions = [3, 6, 9, 12] as const;

type Terms = {
  purchasedSessions: typeof sessionOptions[number];
  validityMonths: typeof monthOptions[number];
};
type Sale = Terms & { version: 2; startsOn: string; approvedExtensionDays: number };
type Charge = { occurrenceId: string; on: string; kind: 'TAUGHT' | 'POLICY_CHARGE' };
const dayMs = 86400000;
function civil(day: string) {
  const value = Date.parse(day);
  if (!Number.isFinite(value) || new Date(value).toISOString().slice(0,10) !== day || value < 0)
    throw new RangeError('INVALID_LOCAL_DATE');
  return value;
}
function date(value: number) {
  const result = new Date(value).toISOString().slice(0,10);
  civil(result);
  return result;
}
function check(t: Terms) {
  if (!sessionOptions.includes(t.purchasedSessions) || !monthOptions.includes(t.validityMonths))
    throw new RangeError('INVALID_PLAN');
}
export function quoteV2(plan: Terms & { enabled: boolean; priceVnd: number }) {
  check(plan);
  if (plan.enabled !== true || !Number.isSafeInteger(plan.priceVnd) || plan.priceVnd <= 0)
    throw new RangeError('UNAVAILABLE_PLAN');
  return { label: `${plan.purchasedSessions} buổi học trong ${plan.validityMonths} tháng`, priceVnd: plan.priceVnd };
}
export function lastServiceDay(sale: Sale) {
  if (sale.version !== 2) throw new RangeError('NOT_V2');
  check(sale);
  const start = new Date(civil(sale.startsOn));
  const extension = sale.approvedExtensionDays;
  if (!Number.isSafeInteger(extension) || extension < 0) throw new RangeError('INVALID_EXTENSION');
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth() + sale.validityMonths;
  // Last day before anniversary. If no anniversary exists, include the shorter month's final day.
  const last = Math.min(Date.UTC(year,month,start.getUTCDate()-1),Date.UTC(year,month+1,0));
  return date(last + extension * dayMs);
}

// Callers supply only effective attendance and approved policy debits for this contract.
// An excused absence or reversed debit contributes no charge. A makeup uses the
// same occurrence identity as the original entitlement when already charged.
export function evaluateV2(sale: Sale, asOf: string, charges: readonly Charge[]) {
  const endsOn = lastServiceDay(sale);
  civil(asOf);
  const events = new Map<string,string>();
  for (const charge of charges) {
    const { occurrenceId, on, kind } = charge;
    civil(on);
    if (!occurrenceId.trim() || (kind !== 'TAUGHT' && kind !== 'POLICY_CHARGE'))
      throw new RangeError('INVALID_CHARGE');
    if (on < sale.startsOn || on > endsOn || on > asOf) continue;
    const previous = events.get(occurrenceId);
    if (!previous || on < previous) events.set(occurrenceId,on);
  }
  const dates = [...events.values()].sort();
  const exhaustedOn = dates[sale.purchasedSessions-1];
  const status = asOf < sale.startsOn ? 'UPCOMING'
    : exhaustedOn ? 'SESSIONS_EXHAUSTED' : asOf > endsOn ? 'EXPIRED' : 'ACTIVE';
  const unused = Math.max(0,sale.purchasedSessions-dates.length);
  return {
    endsOn, status, mayAttend:status==='ACTIVE',
    completedOn: exhaustedOn ?? (status==='EXPIRED' ? endsOn : null),
    used: Math.min(sale.purchasedSessions,dates.length),
    available: status==='ACTIVE' ? unused : 0,
    expiredUnused: status==='EXPIRED' ? unused : 0,
    excess: Math.max(0,dates.length-sale.purchasedSessions),
  };
}
