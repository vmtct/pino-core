// PAP-1538 / PAP-1362 / PLT-BILL-HO — canonical Bill code formatting only.
// This pure helper does NOT authorize a Center code, allocate a sequence,
// write D1, or change the atomic Issue path. Those remain separate gates.
export interface BillNumberParts {
  /** Explicit business code from an independently verified canonical Center mapping. */
  centerCode: string;
  /** Exact timestamp of the audited Issue, never the viewer's wall clock. */
  issuedAt: Date;
  /** IANA time zone from the authoritative Center. */
  centerTimeZone: string;
  /** Positive sequence allocated atomically by the billing writer. */
  sequence: number;
}

export function formatIssuedBillNumber(parts: BillNumberParts): string {
  const {centerCode, issuedAt, centerTimeZone, sequence} = parts;
  if (typeof centerCode !== "string" || centerCode.length > 32 ||
    !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(centerCode)) {
    throw new Error("BILL_NUMBER_CENTER_CODE_UNVERIFIED");
  }
  if (!(issuedAt instanceof Date) || !Number.isFinite(issuedAt.getTime())) {
    throw new Error("BILL_NUMBER_ISSUED_AT_INVALID");
  }
  if (typeof centerTimeZone !== "string" || !centerTimeZone ||
    centerTimeZone !== centerTimeZone.trim()) {
    throw new Error("BILL_NUMBER_TIME_ZONE_INVALID");
  }
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new Error("BILL_NUMBER_SEQUENCE_INVALID");
  }

  let partsLocal: Intl.DateTimeFormatPart[];
  try {
    partsLocal = new Intl.DateTimeFormat("en-US", {
      timeZone:centerTimeZone, year:"2-digit", month:"2-digit",
    }).formatToParts(issuedAt);
  } catch {
    throw new Error("BILL_NUMBER_TIME_ZONE_INVALID");
  }
  const year = partsLocal.find(part=>part.type==="year")?.value;
  const month = partsLocal.find(part=>part.type==="month")?.value;
  if (!year || !month || !/^\d{2}$/.test(year) || !/^(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error("BILL_NUMBER_LOCAL_PERIOD_INVALID");
  }
  return `BILL-${centerCode}-${year}${month}-${String(sequence).padStart(4, "0")}`;
}
