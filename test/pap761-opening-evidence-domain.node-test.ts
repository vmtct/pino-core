/** PAP-761 · Epic PAP-759 · SCH-OPENING-EVIDENCE. Domain guard tests only; no D1/Worker/R2. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertClassOpeningEvidenceIdentity, type ClassFirstOpeningReceipt,
  type PrivateOpeningPhotoReceipt, type CoreStaffLegalName } from
  "../src/modules/delivery/domain/opening-evidence-contract";

const opening: ClassFirstOpeningReceipt = {
  kind: "CLASS_FIRST_OPENED", source: "DELIVERY_COMMITTED_OPEN",
  receiptId: "del_001", centerId: "ctr_cantho",
  runningClassId: "rc_01", localDate: "2026-11-14",
  occurrenceKey: "rc_01:2026-11-14",
  openedAt: "2026-11-14T10:00:00.000Z", openedByStaffId: "staff_02",
};
const photo: PrivateOpeningPhotoReceipt = {
  kind: "OPENING_PHOTO_CONFIRMED", source: "PRIVATE_MEDIA_REPOSITORY",
  receiptId: "media_001", firstOpeningReceiptId: "del_001",
  centerId: "ctr_cantho", submittedByStaffId: "staff_01",
  privateAssetId: "asset_private_01", submittedAt: "2026-11-14T10:01:00.000Z",
};
const submitter: CoreStaffLegalName = {
  staffId: "staff_01", centerId: "ctr_cantho",
  legalFullName: "Nguyễn Thị Trang", nameProvenance: "CCCD_VERIFIED_CORE_STAFF",
};
const check = (o: ClassFirstOpeningReceipt | null = opening,
  p: PrivateOpeningPhotoReceipt = photo,
  s: CoreStaffLegalName | null = submitter,
  center = "ctr_cantho") => assertClassOpeningEvidenceIdentity(o, p, s, center);
const deny = (fn: () => unknown, code: string) => assert.throws(fn,
  (err: unknown) => err instanceof Error && err.message === code);

void test("PAP-761 accepts only separate committed Delivery and private photo receipts", () => {
  const result = check();
  assert.deepEqual(result, {
    subjectType: "CLASS", occurrenceKey: "rc_01:2026-11-14",
    centerId: "ctr_cantho", firstOpeningReceiptId: "del_001",
    photoReceiptId: "media_001", privateAssetId: "asset_private_01",
    openingState: "OPENED", evidenceState: "PENDING",
    openedAt: "2026-11-14T10:00:00.000Z",
    submittedAt: "2026-11-14T10:01:00.000Z",
    createdBy: "Hệ thống", submittedByStaffId: "staff_01",
    submittedByLegalFullName: "Nguyễn Thị Trang",
  });
  assert.ok(Object.isFrozen(result));
  assert.equal(result.openingState, "OPENED");
  assert.equal(result.evidenceState, "PENDING"); // approval never reopens/reverses
  assert.notEqual(opening.openedByStaffId, submitter.staffId); // coworker submit allowed
});

void test("PAP-761 projected occurrence alone is never proof of opening", () => {
  deny(() => check(null), "DELIVERY_OPEN_RECEIPT_REQUIRED");
  deny(() => check({...opening, source: "PROJECTED_OCCURRENCE"} as unknown as ClassFirstOpeningReceipt),
    "DELIVERY_OPEN_RECEIPT_REQUIRED");
  deny(() => check({...opening, kind: "CLASS_PLANNED"} as unknown as ClassFirstOpeningReceipt),
    "DELIVERY_OPEN_RECEIPT_REQUIRED");
});

void test("PAP-761 never accepts wrong selected Center, occurrence key, date or missing opener", () => {
  deny(() => check(opening, photo, submitter, "ctr_other"), "CROSS_CENTER_DENIED");
  deny(() => check({...opening, occurrenceKey: "rc_other:2026-11-14"}),
    "INVALID_DELIVERY_RECEIPT");
  deny(() => check({...opening, localDate: "2026-02-30"}), "INVALID_DELIVERY_RECEIPT");
  deny(() => check({...opening, openedByStaffId: ""}), "INVALID_DELIVERY_RECEIPT");
});

void test("PAP-761 private media receipt and Center/opening subject must match", () => {
  deny(() => check(opening, {...photo, source: "PUBLIC_CDN"} as unknown as PrivateOpeningPhotoReceipt),
    "PRIVATE_PHOTO_RECEIPT_REQUIRED");
  deny(() => check(opening, {...photo, centerId: "ctr_other"}), "PHOTO_SUBJECT_CENTER_MISMATCH");
  deny(() => check(opening, {...photo, firstOpeningReceiptId: "del_other"}),
    "PHOTO_SUBJECT_CENTER_MISMATCH");
  deny(() => check(opening, {...photo, privateAssetId: "https://example.com/public.png"}),
    "INVALID_PRIVATE_PHOTO_RECEIPT");
  deny(() => check(opening, {...photo, submittedAt: "2026-11-14T09:59:00.000Z"}),
    "SUBMISSION_PRECEDES_OPEN");
});

void test("PAP-761 submitter is verified legal name from matching Staff, not teacher display alias", () => {
  deny(() => check(opening, photo, null), "VERIFIED_STAFF_LEGAL_NAME_REQUIRED");
  deny(() => check(opening, photo, {...submitter, nameProvenance: "TOS_DISPLAY_LABEL"} as unknown as CoreStaffLegalName),
    "VERIFIED_STAFF_LEGAL_NAME_REQUIRED");
  deny(() => check(opening, photo, {...submitter, staffId: "staff_wrong"}),
    "STAFF_SUBMITTER_CENTER_MISMATCH");
  deny(() => check(opening, photo, {...submitter, centerId: "ctr_other"}),
    "STAFF_SUBMITTER_CENTER_MISMATCH");
  deny(() => check(opening, photo, {...submitter, legalFullName: "Cô Trang"}),
    "STAFF_LEGAL_NAME_INVALID");
  deny(() => check(opening, photo, {...submitter, legalFullName: ""}),
    "STAFF_LEGAL_NAME_INVALID");
});

void test("PAP-761 first OPEN and proof review are separate: no review decision in domain identity", () => {
  const value = check();
  assert.equal("reviewStatus" in value, false);
  assert.equal("reviewedBy" in value, false);
  assert.equal("openedByStaffId" in value, false); // Delivery fact remains separate
  assert.equal("cccdNumber" in value, false); // never expose CCCD identifier
});
