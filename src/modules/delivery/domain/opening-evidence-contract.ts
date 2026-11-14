/**
 * PAP-761 · Core Opening Evidence · Epic PAP-759 · SCH-OPENING-EVIDENCE.
 * Domain-only PREP contract. It does not issue a first-open receipt, authorize
 * requests, verify R2 signatures, read CCCD, or persist an evidence/review.
 *
 * Inputs MUST come from an authenticated, Center-scoped Core repository,
 * never directly from a browser/request body. Until an actual Delivery
 * first-OPEN producer exists this code cannot activate a runtime feature.
 */
export type ClassFirstOpeningReceipt = Readonly<{
  kind: "CLASS_FIRST_OPENED";
  source: "DELIVERY_COMMITTED_OPEN";
  receiptId: string;
  centerId: string;
  runningClassId: string;
  localDate: string;
  occurrenceKey: string;
  openedAt: string;
  openedByStaffId: string;
}>;

export type PrivateOpeningPhotoReceipt = Readonly<{
  kind: "OPENING_PHOTO_CONFIRMED";
  source: "PRIVATE_MEDIA_REPOSITORY";
  receiptId: string;
  firstOpeningReceiptId: string;
  centerId: string;
  submittedByStaffId: string;
  privateAssetId: string;
  submittedAt: string;
}>;

export type CoreStaffLegalName = Readonly<{
  staffId: string;
  centerId: string;
  legalFullName: string;
  nameProvenance: "CCCD_VERIFIED_CORE_STAFF";
}>;

export type OpeningEvidenceIdentity = Readonly<{
  subjectType: "CLASS";
  occurrenceKey: string;
  centerId: string;
  firstOpeningReceiptId: string;
  photoReceiptId: string;
  privateAssetId: string;
  openingState: "OPENED";
  evidenceState: "PENDING";
  openedAt: string;
  submittedAt: string;
  createdBy: "Hệ thống";
  submittedByStaffId: string;
  submittedByLegalFullName: string;
}>;

export class OpeningEvidenceContractError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "OpeningEvidenceContractError";
  }
}

const validId = (value: string): boolean =>
  typeof value === "string" && value.trim() === value && value.length > 0 &&
  !/\s/.test(value) && !value.startsWith("http:") && !value.startsWith("https:");

const validLocalDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
};
const validInstant = (value: string): boolean =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) &&
  !Number.isNaN(new Date(value).valueOf());

function requireCondition(condition: boolean, code: string): void {
  if (!condition) throw new OpeningEvidenceContractError(code);
}

/**
 * Validates consistency of *already server-verified* Delivery, media and Staff
 * source records. It is intentionally not authorization or an opening command.
 * Review decisions/CAS have a separate source of truth and MUST NOT alter
 * the underlying OPEN state.
 */
export function assertClassOpeningEvidenceIdentity(
  opening: ClassFirstOpeningReceipt | null,
  photo: PrivateOpeningPhotoReceipt,
  submitter: CoreStaffLegalName | null,
  selectedAuthorizedCenterId: string,
): OpeningEvidenceIdentity {
  requireCondition(validId(selectedAuthorizedCenterId), "SELECTED_CENTER_REQUIRED");
  requireCondition(Boolean(opening) && opening?.kind === "CLASS_FIRST_OPENED" &&
    opening?.source === "DELIVERY_COMMITTED_OPEN", "DELIVERY_OPEN_RECEIPT_REQUIRED");
  // No projected occurrence or locally synthesized 'openedAt' counts as OPEN.
  const fact = opening!;
  requireCondition([fact.receiptId, fact.centerId, fact.runningClassId, fact.openedByStaffId].every(validId) &&
    validLocalDate(fact.localDate) && validInstant(fact.openedAt) &&
    fact.occurrenceKey === `${fact.runningClassId}:${fact.localDate}`, "INVALID_DELIVERY_RECEIPT");
  requireCondition(fact.centerId === selectedAuthorizedCenterId, "CROSS_CENTER_DENIED");
  requireCondition(photo?.kind === "OPENING_PHOTO_CONFIRMED" &&
    photo?.source === "PRIVATE_MEDIA_REPOSITORY", "PRIVATE_PHOTO_RECEIPT_REQUIRED");
  requireCondition([photo.receiptId, photo.firstOpeningReceiptId, photo.centerId,
    photo.submittedByStaffId, photo.privateAssetId].every(validId) &&
    validInstant(photo.submittedAt), "INVALID_PRIVATE_PHOTO_RECEIPT");
  requireCondition(photo.firstOpeningReceiptId === fact.receiptId &&
    photo.centerId === fact.centerId, "PHOTO_SUBJECT_CENTER_MISMATCH");
  requireCondition(Boolean(submitter) &&
    submitter?.nameProvenance === "CCCD_VERIFIED_CORE_STAFF", "VERIFIED_STAFF_LEGAL_NAME_REQUIRED");
  const staff = submitter!;
  requireCondition(validId(staff.staffId) && staff.staffId === photo.submittedByStaffId &&
    staff.centerId === fact.centerId, "STAFF_SUBMITTER_CENTER_MISMATCH");
  const legalName = staff.legalFullName?.trim();
  requireCondition(Boolean(legalName) && legalName.length >= 4 &&
    !/^(?:thầy|cô|quản lý)\s/iu.test(legalName) &&
    !/[<>]/.test(legalName), "STAFF_LEGAL_NAME_INVALID");
  requireCondition(new Date(photo.submittedAt).getTime() >= new Date(fact.openedAt).getTime(),
    "SUBMISSION_PRECEDES_OPEN");

  return Object.freeze({
    subjectType: "CLASS",
    occurrenceKey: fact.occurrenceKey,
    centerId: fact.centerId,
    firstOpeningReceiptId: fact.receiptId,
    photoReceiptId: photo.receiptId,
    privateAssetId: photo.privateAssetId,
    openingState: "OPENED",
    evidenceState: "PENDING",
    openedAt: fact.openedAt,
    submittedAt: photo.submittedAt,
    createdBy: "Hệ thống",
    submittedByStaffId: staff.staffId,
    submittedByLegalFullName: legalName,
  });
}
