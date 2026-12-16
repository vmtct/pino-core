import {activeGlobalFounder} from "../../access-control/application/global-founder-record-guard";
import type {TagRecordAdapter} from "../../global-tags/application/tag-association-kernel";

/** Native HO Item identity, including SET; a deleted Starter Draft is not an
 * UNPUBLISHED record. The current native revision is authoritative. */
export const pinoriaItemTagAuthority: Pick<TagRecordAdapter,"kind"|"authorizedRecord"|"commitFence"> = {
  kind:"pinoria_item",
  authorizedRecord(db,ctx,ref) {
    return db.prepare(`SELECT i.revision AS version FROM pinoria_items i
      WHERE i.id=? AND NOT EXISTS(SELECT 1 FROM pinoria_item_revisions r
        WHERE r.item_id=i.id AND r.revision=i.revision AND json_extract(r.snapshot_json,'$.deletedDraft')=1)
      AND ${activeGlobalFounder}`).bind(ref.id,ctx.actorId);
  },
  commitFence(db,ctx,ref) {
    return db.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM pinoria_items i
      WHERE i.id=? AND NOT EXISTS(SELECT 1 FROM pinoria_item_revisions r
        WHERE r.item_id=i.id AND r.revision=i.revision AND json_extract(r.snapshot_json,'$.deletedDraft')=1)
      AND ${activeGlobalFounder}) THEN 1 ELSE abs(-9223372036854775808) END AS pinoria_item_tag_guard`).bind(ref.id,ctx.actorId);
  },
};
