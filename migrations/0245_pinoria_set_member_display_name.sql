-- PAP-2975: display labels are live CMS metadata. Preserve membership and visual guards.
DROP TRIGGER pinoria_item_set_published_member_guard;
CREATE TRIGGER pinoria_item_set_published_member_guard BEFORE UPDATE ON pinoria_items
WHEN NEW.item_key IS NOT OLD.item_key
 OR NEW.item_type IS NOT OLD.item_type OR NEW.status IS NOT OLD.status
 OR NEW.slot IS NOT OLD.slot OR NEW.asset_key IS NOT OLD.asset_key
 OR NEW.asset_mime_type IS NOT OLD.asset_mime_type
 OR NEW.asset_byte_size IS NOT OLD.asset_byte_size OR NEW.asset_sha256 IS NOT OLD.asset_sha256
 OR NEW.position_x IS NOT OLD.position_x OR NEW.position_y IS NOT OLD.position_y
 OR NEW.scale IS NOT OLD.scale OR NEW.rotation_degrees IS NOT OLD.rotation_degrees
 OR NEW.variant_of_item_id IS NOT OLD.variant_of_item_id BEGIN
 SELECT RAISE(ABORT,'PINORIA_SET_MEMBER_REFERENCED_PUBLISHED') WHERE EXISTS (
  SELECT 1 FROM pinoria_item_set_members m JOIN pinoria_items s ON s.id=m.set_item_id
   WHERE m.member_item_id=OLD.id AND s.item_type='SET' AND s.status='PUBLISHED'
    AND s.published_membership_revision=m.set_revision);
END;
