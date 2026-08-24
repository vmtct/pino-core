-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

ALTER TABLE media_assets ADD COLUMN delivery_class TEXT NOT NULL DEFAULT 'PUBLIC'
  CHECK(delivery_class IN ('PUBLIC','PROTECTED_MEMBER'));

ALTER TABLE syllabus_practice_pages ADD COLUMN right_hand_worksheet_media_asset_id TEXT
  REFERENCES media_assets(id) ON DELETE RESTRICT;

CREATE TRIGGER practice_page_media_class_insert BEFORE INSERT ON syllabus_practice_pages WHEN
  NOT EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.sheet_media_asset_id AND status='ready' AND delivery_class='PROTECTED_MEMBER')
  OR (NEW.worksheet_media_asset_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.worksheet_media_asset_id AND status='ready' AND delivery_class='PROTECTED_MEMBER'))
  OR (NEW.right_hand_worksheet_media_asset_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.right_hand_worksheet_media_asset_id AND status='ready' AND delivery_class='PROTECTED_MEMBER'))
BEGIN SELECT RAISE(ABORT,'CATALOG_MEDIA_DELIVERY_CLASS_MISMATCH'); END;

CREATE TRIGGER practice_page_media_class_update BEFORE UPDATE OF sheet_media_asset_id,worksheet_media_asset_id,right_hand_worksheet_media_asset_id ON syllabus_practice_pages WHEN
  (NEW.sheet_media_asset_id<>OLD.sheet_media_asset_id
    OR NEW.worksheet_media_asset_id IS NOT OLD.worksheet_media_asset_id
    OR NEW.right_hand_worksheet_media_asset_id IS NOT OLD.right_hand_worksheet_media_asset_id)
  AND (
    NOT EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.sheet_media_asset_id AND status='ready' AND delivery_class='PROTECTED_MEMBER')
    OR (NEW.worksheet_media_asset_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.worksheet_media_asset_id AND status='ready' AND delivery_class='PROTECTED_MEMBER'))
    OR (NEW.right_hand_worksheet_media_asset_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.right_hand_worksheet_media_asset_id AND status='ready' AND delivery_class='PROTECTED_MEMBER'))
  )
BEGIN SELECT RAISE(ABORT,'CATALOG_MEDIA_DELIVERY_CLASS_MISMATCH'); END;

CREATE TRIGGER piano_repertoire_public_media_insert BEFORE INSERT ON piano_repertoire_items WHEN
  EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.thumbnail_media_asset_id AND delivery_class<>'PUBLIC')
  OR EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.cover_media_asset_id AND delivery_class<>'PUBLIC')
BEGIN SELECT RAISE(ABORT,'CATALOG_MEDIA_DELIVERY_CLASS_MISMATCH'); END;

CREATE TRIGGER piano_repertoire_public_media_update BEFORE UPDATE OF thumbnail_media_asset_id,cover_media_asset_id ON piano_repertoire_items WHEN
  (NEW.thumbnail_media_asset_id IS NOT OLD.thumbnail_media_asset_id OR NEW.cover_media_asset_id IS NOT OLD.cover_media_asset_id)
  AND (
    EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.thumbnail_media_asset_id AND delivery_class<>'PUBLIC')
    OR EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.cover_media_asset_id AND delivery_class<>'PUBLIC')
  )
BEGIN SELECT RAISE(ABORT,'CATALOG_MEDIA_DELIVERY_CLASS_MISMATCH'); END;

CREATE TRIGGER syllabus_public_media_insert BEFORE INSERT ON syllabi WHEN
  EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.thumbnail_media_asset_id AND delivery_class<>'PUBLIC')
  OR EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.cover_media_asset_id AND delivery_class<>'PUBLIC')
BEGIN SELECT RAISE(ABORT,'CATALOG_MEDIA_DELIVERY_CLASS_MISMATCH'); END;

CREATE TRIGGER syllabus_public_media_update BEFORE UPDATE OF thumbnail_media_asset_id,cover_media_asset_id ON syllabi WHEN
  (NEW.thumbnail_media_asset_id IS NOT OLD.thumbnail_media_asset_id OR NEW.cover_media_asset_id IS NOT OLD.cover_media_asset_id)
  AND (
    EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.thumbnail_media_asset_id AND delivery_class<>'PUBLIC')
    OR EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.cover_media_asset_id AND delivery_class<>'PUBLIC')
  )
BEGIN SELECT RAISE(ABORT,'CATALOG_MEDIA_DELIVERY_CLASS_MISMATCH'); END;

CREATE TRIGGER media_asset_practice_reference_update BEFORE UPDATE OF status,delivery_class ON media_assets WHEN
  (NEW.status<>'ready' OR NEW.delivery_class<>'PROTECTED_MEMBER')
  AND EXISTS(
    SELECT 1 FROM syllabus_practice_pages
    WHERE sheet_media_asset_id=OLD.id OR worksheet_media_asset_id=OLD.id OR right_hand_worksheet_media_asset_id=OLD.id
  )
BEGIN SELECT RAISE(ABORT,'CATALOG_MEDIA_DELIVERY_CLASS_MISMATCH'); END;

CREATE TRIGGER media_asset_public_reference_update BEFORE UPDATE OF delivery_class ON media_assets WHEN
  NEW.delivery_class<>'PUBLIC'
  AND (
    EXISTS(SELECT 1 FROM piano_repertoire_items WHERE thumbnail_media_asset_id=OLD.id OR cover_media_asset_id=OLD.id)
    OR EXISTS(SELECT 1 FROM syllabi WHERE thumbnail_media_asset_id=OLD.id OR cover_media_asset_id=OLD.id)
  )
BEGIN SELECT RAISE(ABORT,'CATALOG_MEDIA_DELIVERY_CLASS_MISMATCH'); END;
