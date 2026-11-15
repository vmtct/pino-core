-- PAP-2007 / PAP-2004 / PAP-220. MIG-0184. Apply only through guarded Staging CD.
-- Existing nullable routing preserves all historical and in-flight legacy requests.
ALTER TABLE workforce_staff_registration_requests ADD COLUMN selected_center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT;
ALTER TABLE workforce_staff_registration_upload_reservations ADD COLUMN selected_center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT;
CREATE INDEX idx_staff_registration_selected_center_pending ON workforce_staff_registration_requests(selected_center_id,status,submitted_at,id);
CREATE TRIGGER staff_registration_center_insert_guard BEFORE INSERT ON workforce_staff_registration_requests
WHEN NEW.selected_center_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM centers WHERE id=NEW.selected_center_id AND status='active')
BEGIN SELECT RAISE(ABORT,'STAFF_REGISTRATION_CENTER_INACTIVE_OR_UNKNOWN'); END;
CREATE TRIGGER staff_registration_reservation_center_insert_guard BEFORE INSERT ON workforce_staff_registration_upload_reservations
WHEN NEW.selected_center_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM centers WHERE id=NEW.selected_center_id AND status='active')
BEGIN SELECT RAISE(ABORT,'STAFF_REGISTRATION_CENTER_INACTIVE_OR_UNKNOWN'); END;
CREATE TRIGGER staff_registration_center_immutable BEFORE UPDATE OF selected_center_id ON workforce_staff_registration_requests
WHEN OLD.selected_center_id IS NOT NEW.selected_center_id
BEGIN SELECT RAISE(ABORT,'STAFF_REGISTRATION_CENTER_IMMUTABLE'); END;
CREATE TRIGGER staff_registration_reservation_center_immutable BEFORE UPDATE OF selected_center_id ON workforce_staff_registration_upload_reservations
WHEN OLD.selected_center_id IS NOT NEW.selected_center_id
BEGIN SELECT RAISE(ABORT,'STAFF_REGISTRATION_RESERVATION_CENTER_IMMUTABLE'); END;
CREATE TRIGGER staff_registration_reservation_center_match BEFORE INSERT ON workforce_staff_registration_requests
WHEN EXISTS(SELECT 1 FROM workforce_staff_registration_upload_reservations r WHERE r.registration_request_id=NEW.id AND r.selected_center_id IS NOT NEW.selected_center_id)
BEGIN SELECT RAISE(ABORT,'STAFF_REGISTRATION_RESERVATION_CENTER_MISMATCH'); END;