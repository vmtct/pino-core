-- PAP-2947 Sky Garden (Founder decision 28/12/2026 · Cách 2):
-- Allow authorized Trạm TOS PA actions without requiring an open BO activity window (window_id IS NULL),
-- while keeping the exact window guard whenever a window_id IS supplied.
DROP TRIGGER IF EXISTS garden_current_activity;
CREATE TRIGGER garden_current_activity BEFORE INSERT ON pinoria_garden_actions
BEGIN
 SELECT RAISE(ABORT,'GARDEN_ACTIVITY_DENIED') WHERE NEW.action_kind IS NULL OR
 (NEW.action_kind NOT IN ('lock','arrival') AND NEW.window_id IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM pinoria_garden_windows w JOIN pinoria_garden_root_versions r ON r.root_id=w.root_id AND r.version=w.revision
 JOIN json_each(r.config,'$.actions') a ON a.value=NEW.action_kind
 WHERE w.id=NEW.window_id AND w.center_id=NEW.center_id AND w.enabled=1 AND w.start_ms<=NEW.at_ms
 AND (w.end_ms IS NULL OR NEW.at_ms<w.end_ms)
 AND EXISTS(SELECT 1 FROM pinoria_garden_published_roots p WHERE p.root_id=w.root_id)
 AND NOT EXISTS(SELECT 1 FROM pinoria_garden_windows n WHERE n.center_id=w.center_id AND n.root_id=w.root_id AND n.version>w.version)));
END;