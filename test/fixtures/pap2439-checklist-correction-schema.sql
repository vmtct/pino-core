-- PAP-2439 / PAP-761: unnumbered LOCAL rehearsal; apply after checklist opening candidate.
-- Preserve the canonical single evidence timeline; mapping is part of the immutable event.
ALTER TABLE delivery_opening_evidence_events ADD COLUMN checklist_correction_json TEXT NOT NULL DEFAULT '[]'
 CHECK(CASE WHEN json_valid(checklist_correction_json) THEN json_type(checklist_correction_json)='array' AND json_array_length(checklist_correction_json)<=10 ELSE 0 END);

CREATE TRIGGER delivery_checklist_correction_scope_guard
 BEFORE INSERT ON delivery_opening_evidence_events
 WHEN json_array_length(NEW.checklist_correction_json)>0
 AND NOT (NEW.subject_type='CLASS' AND NEW.kind='SUBMISSION' AND NEW.version>1
  AND EXISTS(SELECT 1 FROM delivery_class_checklist_snapshots s WHERE s.opening_receipt_id=NEW.class_receipt_id AND s.center_id=NEW.center_id))
BEGIN SELECT RAISE(ABORT,'CHECKLIST_CORRECTION_SCOPE_INVALID'); END;

CREATE TRIGGER delivery_checklist_correction_mapping_guard
 BEFORE INSERT ON delivery_opening_evidence_events
 WHEN NEW.subject_type='CLASS' AND NEW.kind='SUBMISSION' AND NEW.version>1
 AND EXISTS(SELECT 1 FROM delivery_class_checklist_snapshots s WHERE s.opening_receipt_id=NEW.class_receipt_id)
BEGIN
 SELECT RAISE(ABORT,'CHECKLIST_CORRECTION_MAPPING_REQUIRED')
 WHERE json_array_length(NEW.checklist_correction_json)=0 OR NEW.photo_receipt_id IS NULL
  OR json_array_length(NEW.checklist_correction_json)<>1+json_array_length(NEW.additional_photos_json);
 -- Each entry is a typed, exact item binding from the original opening snapshot.
 SELECT RAISE(ABORT,'CHECKLIST_CORRECTION_ITEM_INVALID') WHERE EXISTS(
  SELECT 1 FROM json_each(NEW.checklist_correction_json) m WHERE
    m.type<>'object' OR (SELECT COUNT(*) FROM json_each(m.value))<>4
    OR json_type(m.value,'$.itemId') IS NOT 'text'
    OR json_type(m.value,'$.itemVersion') IS NOT 'integer'
    OR json_type(m.value,'$.photoReceiptId') IS NOT 'text'
    OR json_type(m.value,'$.privateAssetId') IS NOT 'text'
    OR NOT EXISTS(SELECT 1 FROM delivery_class_checklist_snapshots s,json_each(s.items_json) j
       WHERE s.opening_receipt_id=NEW.class_receipt_id AND s.center_id=NEW.center_id
       AND json_extract(j.value,'$.mode')='CHECK_PHOTO'
       AND json_extract(j.value,'$.itemId')=json_extract(m.value,'$.itemId')
       AND json_extract(j.value,'$.itemVersion')=json_extract(m.value,'$.itemVersion')));
 SELECT RAISE(ABORT,'CHECKLIST_CORRECTION_MEDIA_INVALID') WHERE EXISTS(
  SELECT 1 FROM json_each(NEW.checklist_correction_json) m WHERE
    json_extract(m.value,'$.photoReceiptId') IS NOT
      CASE WHEN m.key=0 THEN NEW.photo_receipt_id ELSE json_extract(NEW.additional_photos_json,'$['||(m.key-1)||'].photo_receipt_id') END
    OR json_extract(m.value,'$.privateAssetId') IS NOT
      CASE WHEN m.key=0 THEN NEW.private_asset_id ELSE json_extract(NEW.additional_photos_json,'$['||(m.key-1)||'].private_asset_id') END);
 SELECT RAISE(ABORT,'CHECKLIST_CORRECTION_ORDER_INVALID') WHERE EXISTS(
  SELECT 1 FROM delivery_class_checklist_snapshots s,json_each(NEW.checklist_correction_json) a,json_each(NEW.checklist_correction_json) b,
   json_each(s.items_json) ia,json_each(s.items_json) ib
  WHERE s.opening_receipt_id=NEW.class_receipt_id AND a.key<b.key
   AND json_extract(ia.value,'$.itemId')=json_extract(a.value,'$.itemId')
   AND json_extract(ib.value,'$.itemId')=json_extract(b.value,'$.itemId')
   AND ia.key>=ib.key);
END;
