/** PAP-2890: trusted, exact native Starter Draft tombstone cleanup only. */
import type {RequestContext} from "../../../app/request-context";
import {createCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {centralTagWriterInstalled} from "./association-cutover";
import {prepareTagRecordCasFence} from "./tag-association-kernel";

/**
 * Called only by PinoriaSetService.deleteDraft. Must run after native CAS
 * and revision insertion in that same atomic D1 batch. The native delete
 * receipt remains the idempotency authority; association receipts/history
 * are retained. No client-selected kind, no separate endpoint.
 */
export async function preparePinoriaItemTombstoneCleanup(db:D1Database,context:RequestContext,
  actor:CanonicalId<"access_user">,id:CanonicalId<"pinoria_item">,revision:number,at:string):Promise<D1PreparedStatement[]> {
  if(!await centralTagWriterInstalled(db)) {
    const exists=await db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='table' AND name='global_tag_associations'").first<{n:number}>();
    if(exists?.n) {
      const links=await db.prepare("SELECT count(*) AS n FROM global_tag_associations WHERE record_kind='pinoria_item' AND record_id=?").bind(id).first<{n:number}>();
      if(links?.n)throw new Error("PINORIA_ITEM_TAG_CLEANUP_NOT_ADMITTED");
    }
    return [];
  }
  const predicate="record_kind='pinoria_item' AND record_id=?1";
  const hasLinks=`EXISTS(SELECT 1 FROM global_tag_associations WHERE ${predicate})`;
  const previous="COALESCE((SELECT version FROM global_tag_association_versions WHERE record_kind='pinoria_item' AND record_id=?1),0)";
  return [
    db.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM pinoria_items i JOIN pinoria_item_revisions r
      ON r.item_id=i.id AND r.revision=i.revision WHERE i.id=?1 AND i.revision=?2
      AND i.item_type='SET' AND i.status='UNPUBLISHED' AND json_extract(r.snapshot_json,'$.deletedDraft')=1)
      AND NOT EXISTS(SELECT 1 FROM global_tag_write_permits WHERE record_kind='pinoria_item' AND record_id=?1)
      THEN 1 ELSE abs(-9223372036854775808) END AS pinoria_tombstone_tag_guard`).bind(id,revision),
    db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
      SELECT ?2,?3,?4,'user',?5,'global_tag.associations_changed','pinoria_item',?1,'succeeded',?6,
      json_object('previousVersion',${previous},'resultingVersion',${previous}+1,
        'before',json((SELECT json_group_array(tag_id) FROM (SELECT tag_id FROM global_tag_associations WHERE ${predicate} ORDER BY tag_id))),
        'after',json('[]'),'versionKind','association-set','reason','native_starter_draft_tombstone'),1
      WHERE ${hasLinks}`).bind(id,createCanonicalId<"audit_event">(),at,context.requestId,actor,context.environment),
    db.prepare(`INSERT INTO global_tag_association_versions(record_kind,record_id,version)
      SELECT 'pinoria_item',?1,1 WHERE ${hasLinks}
      ON CONFLICT(record_kind,record_id) DO UPDATE SET version=version+1`).bind(id),
    db.prepare(`INSERT INTO global_tag_write_permits(record_kind,record_id)
      SELECT 'pinoria_item',?1 WHERE ${hasLinks}`).bind(id),
    db.prepare("DELETE FROM global_tag_associations WHERE record_kind='pinoria_item' AND record_id=?").bind(id),
    db.prepare("DELETE FROM global_tag_write_permits WHERE record_kind='pinoria_item' AND record_id=?").bind(id),
  ];
}
export {prepareTagRecordCasFence};
