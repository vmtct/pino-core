-- PAP-2029 isolated reversal idempotency proof.
CREATE TABLE candidate_person_wish_native_reverse_requests (
 request_key_hash TEXT PRIMARY KEY NOT NULL CHECK(length(request_key_hash)=64 AND request_key_hash NOT GLOB '*[^0-9a-f]*'),
 request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND request_fingerprint NOT GLOB '*[^0-9a-f]*'),
 draw_id TEXT UNIQUE NOT NULL REFERENCES candidate_person_wish_native_reversal_commits(draw_id)
);
CREATE TRIGGER candidate_person_wish_native_reverse_request_admit BEFORE INSERT ON candidate_person_wish_native_reverse_requests BEGIN
 SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_REQUEST_COLLISION') WHERE EXISTS(SELECT 1 FROM candidate_person_wish_native_reverse_requests WHERE request_key_hash=NEW.request_key_hash OR draw_id=NEW.draw_id);
 SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_REQUEST_AUDIT') WHERE NOT EXISTS(
 SELECT 1 FROM candidate_person_wish_native_reversal_commits c JOIN audit_events a ON a.id=c.audit_id
 WHERE c.draw_id=NEW.draw_id AND json_extract(a.payload_json,'$.requestKeyHash')=NEW.request_key_hash AND json_extract(a.payload_json,'$.requestFingerprint')=NEW.request_fingerprint);
END;
CREATE TRIGGER candidate_person_wish_native_reverse_request_no_update BEFORE UPDATE ON candidate_person_wish_native_reverse_requests BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_REQUEST_IMMUTABLE'); END;
CREATE TRIGGER candidate_person_wish_native_reverse_request_no_delete BEFORE DELETE ON candidate_person_wish_native_reverse_requests BEGIN SELECT RAISE(ABORT,'WISH_NATIVE_REVERSE_REQUEST_IMMUTABLE'); END;