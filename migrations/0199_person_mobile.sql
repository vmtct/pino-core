-- PAP-2227 / PAP-2168: canonical Person phone username.
-- Existing Person rows remain NULL; no demographic match or backfill enables login.
ALTER TABLE persons ADD COLUMN mobile TEXT
 CHECK(
  mobile IS NULL OR (
   length(mobile) BETWEEN 8 AND 16
   AND substr(mobile,1,1)='+'
   AND substr(mobile,2,1) BETWEEN '1' AND '9'
   AND mobile NOT GLOB '*[^+0-9]*'
   AND length(mobile)-length(replace(mobile,'+',''))=1
  )
 );

CREATE UNIQUE INDEX idx_persons_mobile_unique
 ON persons(mobile) WHERE mobile IS NOT NULL;

-- Adult Guest intake remains tied to an explicit Person record. The guest phone
-- column remains a compatibility mirror; Person.mobile is canonical.
CREATE TRIGGER guest_person_mobile_insert_guard
 BEFORE INSERT ON mytime_guest_profiles
 WHEN NEW.category='ADULT'
  AND NOT EXISTS(SELECT 1 FROM persons p WHERE p.id=NEW.person_id AND p.mobile IS NOT NULL)
 BEGIN SELECT RAISE(ABORT,'GUEST_PERSON_MOBILE_REQUIRED'); END;

CREATE TRIGGER guest_person_mobile_update_guard
 BEFORE UPDATE ON mytime_guest_profiles
 WHEN NEW.category='ADULT'
  AND NOT EXISTS(SELECT 1 FROM persons p WHERE p.id=NEW.person_id AND p.mobile IS NOT NULL)
 BEGIN SELECT RAISE(ABORT,'GUEST_PERSON_MOBILE_REQUIRED'); END;
