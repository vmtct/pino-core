-- PAP-549 / PNR-WORLD: relax definition-only editor completeness without touching WorldInstance physics.
-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
--
-- IMPORTANT: D1 applies migrations inside a transaction, so PRAGMA foreign_keys=OFF cannot be
-- relied on to make a parent-table rebuild safe. Change only the display_name columns in place;
-- never DROP/replace pinoria_worlds or pinoria_world_scenes while runtime FACT rows reference them.

-- World display name is editable presentation metadata, not canonical identity.
-- Preserve every existing value while replacing only the editor-completeness constraint.
ALTER TABLE pinoria_worlds ADD COLUMN display_name_v0110 TEXT NOT NULL DEFAULT '' CHECK(length(trim(display_name_v0110))<=140);
UPDATE pinoria_worlds SET display_name_v0110=display_name;
ALTER TABLE pinoria_worlds DROP COLUMN display_name;
ALTER TABLE pinoria_worlds RENAME COLUMN display_name_v0110 TO display_name;

-- Scene display name is also presentation metadata. Renderer-bound structural fields remain strict:
-- canvas dimensions, base PNG identity and the required Character render slot are unchanged.
ALTER TABLE pinoria_world_scenes ADD COLUMN display_name_v0110 TEXT NOT NULL DEFAULT '' CHECK(length(trim(display_name_v0110))<=140);
UPDATE pinoria_world_scenes SET display_name_v0110=display_name;
ALTER TABLE pinoria_world_scenes DROP COLUMN display_name;
ALTER TABLE pinoria_world_scenes RENAME COLUMN display_name_v0110 TO display_name;
