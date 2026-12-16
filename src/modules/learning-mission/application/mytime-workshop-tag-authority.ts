import {activeGlobalFounder} from "../../access-control/application/global-founder-record-guard";
import type {TagRecordAdapter} from "../../global-tags/application/tag-association-kernel";

/** PAP-2887: native Workshop events have an immutable logical cancellation and
 * a no-delete trigger. Tags remain separate metadata in either state. The
 * protected global system Founder has the registered native HO permissions;
 * the private transport checks them and this fence rechecks live role/existence. */
export const mytimeWorkshopTagAuthority: Pick<TagRecordAdapter, "kind" | "authorizedRecord" | "commitFence"> = {
  kind: "mytime_workshop_event",
  authorizedRecord(db, context, record) {
    return db.prepare("SELECT version FROM mytime_workshop_events WHERE id = ? AND " + activeGlobalFounder)
      .bind(record.id, context.actorId);
  },
  commitFence(db, context, record) {
    return db.prepare("SELECT CASE WHEN EXISTS (SELECT 1 FROM mytime_workshop_events WHERE id = ? AND " +
      activeGlobalFounder + ") THEN 1 ELSE abs(-9223372036854775808) END AS workshop_tag_commit_guard")
      .bind(record.id, context.actorId);
  },
};
