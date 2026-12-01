import type {RequestContext} from "../../../app/request-context";
import type {CameraEvidencePhase} from "./timekeeping-photo-softgate-service";
import {WorkforcePhotoRetentionService,type PhotoRetentionCursor} from "./timekeeping-photo-retention-service";
import {WorkforcePhotoOrphanService} from "./timekeeping-photo-orphan-service";

export interface PhotoLifecycleCursor {
  pendingAfter: string | null;
  objectCursor: string | null;
  retentionAfter?: PhotoRetentionCursor | null;
}

/** Internal bounded page; caller owns durable cursor and scheduler admission. */
export async function runPhotoLifecyclePage(
  context: RequestContext,
  db: D1Database,
  bucket: R2Bucket,
  phase: CameraEvidencePhase,
  cursor: PhotoLifecycleCursor = {pendingAfter:null,objectCursor:null},
  limit = 20,
  clock = () => new Date(),
) {
  if (context.actor !== undefined || !["development","staging"].includes(context.environment)) throw new Error("Photo lifecycle requires internal nonproduction context");
  if (phase !== "CHECK_IN" && phase !== "CHECK_OUT") throw new Error("Invalid photo lifecycle phase");
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) throw new Error("Invalid photo lifecycle page limit");
  const prefix = phase === "CHECK_OUT" ? "timekeeping-checkout/" : "timekeeping-checkin/";
  if (cursor.pendingAfter !== null && (!cursor.pendingAfter.startsWith(prefix) || cursor.pendingAfter.length > 512)) throw new Error("Invalid pending claim cursor");
  if (cursor.objectCursor !== null && (!cursor.objectCursor || cursor.objectCursor.length > 4096)) throw new Error("Invalid object cursor");
  const at = clock();
  if (!Number.isFinite(at.getTime())) throw new Error("Invalid lifecycle clock");
  const fixedClock = () => at;
  const retentionPage = await new WorkforcePhotoRetentionService(db,bucket,fixedClock,phase).purgeDuePage(context,limit,cursor.retentionAfter??null);
  const retention = {deleted:retentionPage.deleted,retry:retentionPage.retry};
  const orphan = new WorkforcePhotoOrphanService(db,bucket,fixedClock,phase);
  // Recover permanently fenced claims even when a previous delete succeeded
  // but the audit/tombstone did not. Never depend on the R2 listing for these.
  const table = phase === "CHECK_OUT" ? "workforce_checkout_photo_orphan_claims" : "workforce_checkin_photo_orphan_claims";
  const pending = (await db.prepare(`SELECT object_key FROM ${table} WHERE deleted_at IS NULL AND object_key > ? ORDER BY object_key LIMIT ?`).bind(cursor.pendingAfter ?? "",limit).all<{object_key:string}>()).results;
  let deleted = 0, retry = 0, skipped = 0;
  const visit = async (key:string) => {
    const status = await orphan.reconcile(context,key);
    if (status === "DELETED") deleted++;
    else if (status === "RETRY") retry++;
    else skipped++;
  };
  for (const row of pending) await visit(row.object_key);
  const page = await bucket.list({prefix,limit,...(cursor.objectCursor === null ? {} : {cursor:cursor.objectCursor})});
  const visited = new Set(pending.map(row=>row.object_key));
  for (const object of page.objects) {
    if (!object.key.startsWith(prefix)) throw new Error("Photo lifecycle prefix mismatch");
    if (!visited.has(object.key)) await visit(object.key);
  }
  return {
    retention, orphan:{deleted,retry,skipped},
    next:{pendingAfter:pending.length === limit ? pending.at(-1)!.object_key : null,objectCursor:page.truncated ? page.cursor : null,retentionAfter:retentionPage.next},
  };
}
