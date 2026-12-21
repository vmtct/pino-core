/**
 * PAP-763 · Reception Operational Ready / Epic PAP-759 · Class Opening Evidence.
 * Internal persistence primitive; NOT an API, authorization service or migration.
 * A future Core command must independently authorize READY (not schedule read),
 * validate Access principal and required private media. Time eligibility is rechecked here.
 * The store atomically rechecks Workforce facts; it never grants those rights.
 * No runtime caller until the schema and the write-policy contract are admitted.
 */
import { verifyPrivateOpeningPhoto, type OpeningPhotoStorageRecord } from "../../delivery/application/private-opening-photo";
import { isCanonicalId } from "../../../platform/ids/canonical-id";
import { validateIsoDate } from "../../operating-cycle/domain/operating-cycle";
import type { ReceptionScheduledSlot } from "../application/reception-scheduled-slot-reader";

export interface ReceptionReadyPersistenceInput {
  readonly slot: ReceptionScheduledSlot;
  readonly receiptId: string;
  readonly staffId: string;
  readonly assignmentId: string;
  readonly confirmedAt: string; // trusted Core clock, not request input
  readonly firstPhoto?: OpeningPhotoStorageRecord | undefined; // trusted repository record, not request body
}

export interface ReceptionReadyRow {
  readonly receipt_id: string;
  readonly center_id: string;
  readonly work_date: string;
  readonly shift_template_id: string;
  readonly opened_by_staff_id: string;
  readonly opened_at: string;
  readonly start_local_time: string;
  readonly end_local_time: string;
  readonly first_photo_receipt_id: string;
  readonly first_photo_asset_id: string;
}

// This proposed table holds only the operational fact; media/review belongs to
// PAP-761/PAP-765. The schema must enforce UNIQUE(center_id,work_date,shift_template_id).
const currentSlot = `
  SELECT a.center_id,a.work_date,a.shift_template_id,a.staff_member_id,
    CASE WHEN a.coverage_mode='CUSTOM_RANGE' THEN substr(a.effective_start_local,12,5) ELSE t.start_local_time END AS start_local_time,
    CASE WHEN a.coverage_mode='CUSTOM_RANGE' THEN substr(a.effective_end_local,12,5) ELSE t.end_local_time END AS end_local_time
  FROM workforce_shift_assignments a
  JOIN workforce_shift_templates t ON t.id=a.shift_template_id AND t.status='ACTIVE'
  JOIN workforce_staff_members s ON s.id=a.staff_member_id AND s.status='active'
  JOIN centers c ON c.id=a.center_id AND c.status='active'
  WHERE a.id=? AND a.staff_member_id=? AND a.center_id=? AND a.work_date=?
    AND a.shift_template_id=? AND a.status='ACTIVE'
    AND (CASE WHEN a.coverage_mode='CUSTOM_RANGE' THEN substr(a.effective_start_local,12,5) ELSE t.start_local_time END)=?
    AND (CASE WHEN a.coverage_mode='CUSTOM_RANGE' THEN substr(a.effective_end_local,12,5) ELSE t.end_local_time END)=?
    AND t.scope_type=? AND c.time_zone=?
    AND ((a.coverage_mode='FULL_SHIFT'
          AND ? >= a.work_date||'T'||t.start_local_time
          AND ? < a.work_date||'T'||t.end_local_time)
      OR (a.coverage_mode='CUSTOM_RANGE'
          AND a.effective_start_local=a.work_date||'T'||substr(a.effective_start_local,12,5)
          AND a.effective_end_local=a.work_date||'T'||substr(a.effective_end_local,12,5)))
    AND a.effective_start_local IS NOT NULL AND a.effective_end_local IS NOT NULL
    AND ? >= a.effective_start_local AND ? < a.effective_end_local
    AND ((t.scope_type='GLOBAL' AND t.center_id IS NULL)
      OR (t.scope_type='CENTER' AND t.center_id=a.center_id))
    AND EXISTS (
      SELECT 1 FROM workforce_shift_role_assignments r
      WHERE r.shift_assignment_id=a.id AND r.status='ACTIVE'
        AND r.role_type='FRONT_DESK' AND r.target_type='CENTER'
        AND r.target_id=a.center_id
    )
`;

export class ReceptionReadyReceiptStore {
  constructor(private readonly db: D1Database, private readonly bucket: Pick<R2Bucket,"head"> | null,
    private readonly bucketIdentity: string | null) {}

  /** Only after the separate read permission and current own slot resolution. */
  async readAdmitted(slot: ReceptionScheduledSlot,assignmentId:string,staffId:string): Promise<ReceptionReadyRow|null> {
    const {centerId,workDate,shiftTemplateId}=slot.key;
    const row=await this.db.prepare(`
      SELECT receipt_id,center_id,work_date,shift_template_id,opened_by_staff_id,
        opened_at,start_local_time,end_local_time,first_photo_receipt_id,first_photo_asset_id
      FROM workforce_reception_ready_receipts rr
      WHERE rr.center_id=? AND rr.work_date=? AND rr.shift_template_id=?
        AND EXISTS (SELECT 1 FROM workforce_shift_assignments a
          JOIN workforce_shift_templates t ON t.id=a.shift_template_id AND t.status='ACTIVE'
          JOIN workforce_staff_members s ON s.id=a.staff_member_id AND s.status='active'
          JOIN centers c ON c.id=a.center_id AND c.status='active'
          JOIN workforce_shift_role_assignments r ON r.shift_assignment_id=a.id AND r.status='ACTIVE'
          WHERE a.id=? AND a.staff_member_id=? AND a.status='ACTIVE' AND a.center_id=rr.center_id
            AND a.work_date=rr.work_date AND a.shift_template_id=rr.shift_template_id
            AND r.role_type='FRONT_DESK' AND r.target_type='CENTER' AND r.target_id=a.center_id
            AND (t.scope_type='GLOBAL' OR (t.scope_type='CENTER' AND t.center_id=a.center_id)))
    `).bind(centerId,workDate,shiftTemplateId,assignmentId,staffId).first<ReceptionReadyRow>();
    return row?Object.freeze(row):null;
  }

  /** Read-only eligibility before media upload; repeat the same predicates at commit. */
  async canPersistAdmitted(input: ReceptionReadyPersistenceInput): Promise<boolean> {
    const args = await this.admittedSlotArgs(input);
    if (!args) return false;
    return Boolean(await this.db.prepare("SELECT 1 eligible FROM ("+currentSlot+")").bind(...args).first());
  }

  private async admittedSlotArgs(input: ReceptionReadyPersistenceInput): Promise<string[] | null> {
    const {slot, receiptId, staffId, assignmentId, confirmedAt} = input;
    const {centerId, workDate, shiftTemplateId} = slot.key;
    validateIsoDate(workDate,"workDate");
    if (slot.kind !== "WFM_SCHEDULED_RECEPTION_SLOT" ||
      ![receiptId,staffId,assignmentId,centerId,shiftTemplateId].every(isCanonicalId) ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(confirmedAt) ||
      !Number.isFinite(Date.parse(confirmedAt)) || new Date(confirmedAt).toISOString() !== confirmedAt)
      throw new TypeError("Invalid trusted Reception READY persistence input");
    const center = await this.db.prepare(
      "SELECT time_zone FROM centers WHERE id=? AND status='active'",
    ).bind(centerId).first<{time_zone:string}>();
    if (!center?.time_zone) return null;
    let local: string;
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: center.time_zone, year:"numeric", month:"2-digit", day:"2-digit",
        hour:"2-digit", minute:"2-digit", hourCycle:"h23",
      }).formatToParts(new Date(confirmedAt));
      const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(p=>p.type===type)?.value ?? "";
      local=part("year")+"-"+part("month")+"-"+part("day")+"T"+part("hour")+":"+part("minute");
    } catch { return null; }
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) || local.slice(0,10)!==workDate) return null;
    return [assignmentId,staffId,centerId,workDate,shiftTemplateId,slot.startLocalTime,slot.endLocalTime,
      slot.templateScope,center.time_zone,local,local,local,local];
  }

  /** Called only after separate server-side READY write admission. */
  async persistAdmitted(input: ReceptionReadyPersistenceInput): Promise<Readonly<{
    outcome: "CREATED" | "REPLAYED";
    receipt: ReceptionReadyRow;
  }> | null> {
    const {slot,receiptId,staffId,confirmedAt}=input;
    const {centerId}=slot.key;
    const args=await this.admittedSlotArgs(input);
    if(!args) return null;
    const photo = input.firstPhoto;
    const verified = photo && Date.parse(photo.receipt.submittedAt) <= Date.parse(confirmedAt)
      ? await verifyPrivateOpeningPhoto(photo, {centerId, openingReceiptId: receiptId, staffId},
        this.bucket, this.bucketIdentity) : null;
    // A retry may read the existing receipt without uploading again. New READY
    // requires verified first evidence; persist its immutable storage binding
    // in the same SQL row so no READY can commit without that evidence.
    const evidence = verified && photo ? [verified.receiptId, verified.privateAssetId,
      photo.bucketIdentity, photo.objectKey, photo.mimeType, photo.byteSize,
      photo.etag, photo.version, photo.checksumSha256, verified.submittedAt] : Array<null>(10).fill(null);
    // D1 batch is transactional. A stale assignment/role cannot create OR replay.
    // Conflict handling targets ONLY the logical slot constraint; receipt-ID
    // collisions for a different slot must fail rather than be ignored.
    const write = this.db.prepare(`
      INSERT INTO workforce_reception_ready_receipts
        (receipt_id,center_id,work_date,shift_template_id,opened_by_staff_id,
         opened_at,start_local_time,end_local_time,first_photo_receipt_id,first_photo_asset_id,
         first_photo_bucket,first_photo_key,first_photo_mime,first_photo_bytes,first_photo_etag,
         first_photo_version,first_photo_sha256,first_photo_submitted_at)
      SELECT ?,a.center_id,a.work_date,a.shift_template_id,a.staff_member_id,
        ?,a.start_local_time,a.end_local_time,?,?,?,?,?,?,?,?,?,?
      FROM (${currentSlot}) a WHERE ?=1
      ON CONFLICT(center_id,work_date,shift_template_id) DO NOTHING
    `).bind(receiptId,confirmedAt,...evidence,...args,verified ? 1 : 0);
    const read = this.db.prepare(`
      SELECT rr.receipt_id,rr.center_id,rr.work_date,rr.shift_template_id,
        rr.opened_by_staff_id,rr.opened_at,rr.start_local_time,rr.end_local_time,rr.first_photo_receipt_id,rr.first_photo_asset_id
      FROM workforce_reception_ready_receipts rr
      JOIN (${currentSlot}) a ON a.center_id=rr.center_id
        AND a.work_date=rr.work_date AND a.shift_template_id=rr.shift_template_id
    `).bind(...args);
    const [written,readback] = await this.db.batch<ReceptionReadyRow>([write,read]);
    if (!written?.success || !readback?.success) throw new Error("READY_PERSISTENCE_FAILED");
    const rows = readback.results;
    if (rows.length === 0 && written.meta.changes === 0) return null;
    if (rows.length !== 1 || ![0,1].includes(written.meta.changes)) {
      throw new Error("READY_RECEIPT_INVARIANT");
    }
    const receipt = rows[0]!;
    return Object.freeze({outcome: written.meta.changes === 1 ? "CREATED" : "REPLAYED",
      receipt: Object.freeze(receipt)});
  }
}
