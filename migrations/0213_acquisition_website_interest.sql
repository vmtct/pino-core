-- PAP-2427 / PAP-2424 / PLT-LEAD: bounded historical website interest metadata.
ALTER TABLE acquisition_intents ADD COLUMN website_interest_json TEXT
CHECK (
  website_interest_json IS NULL OR CASE WHEN json_valid(website_interest_json) THEN COALESCE(
    length(CAST(website_interest_json AS BLOB)) <= 2048
    AND source_brand = 'PINO_HOUSE' AND source_surface = 'PINO_HOUSE_WEB'
    AND intent_kind = 'PROGRAM_INTEREST' AND child_age IS NULL
    AND json_extract(provenance_json, '$.centerId') IS NULL
    AND json_type(website_interest_json) = 'object'
    AND json_remove(website_interest_json, '$.schemaVersion', '$.contactName', '$.consent', '$.interest') = '{}'
    AND json_remove(json_extract(website_interest_json, '$.consent'), '$.version', '$.acceptedAt') = '{}'
    AND json_type(website_interest_json, '$.schemaVersion') = 'integer'
    AND json_extract(website_interest_json, '$.schemaVersion') = 1
    AND json_type(website_interest_json, '$.contactName') = 'text'
    AND length(trim(json_extract(website_interest_json, '$.contactName'))) BETWEEN 1 AND 100
    AND json_type(website_interest_json, '$.consent') = 'object'
    AND json_type(website_interest_json, '$.consent.version') = 'text'
    AND length(trim(json_extract(website_interest_json, '$.consent.version'))) BETWEEN 1 AND 80
    AND json_type(website_interest_json, '$.consent.acceptedAt') = 'text'
    AND length(json_extract(website_interest_json, '$.consent.acceptedAt')) = 24
    AND julianday(json_extract(website_interest_json, '$.consent.acceptedAt')) IS NOT NULL
    AND json_type(website_interest_json, '$.interest') = 'object'
    AND (
      (json_extract(website_interest_json, '$.interest.program') = 'AFTERSCHOOL'
        AND json_extract(website_interest_json, '$.interest.path') IN ('little-piner','artchitect','pianohouse','advice')
        AND (json_type(website_interest_json, '$.interest.planSessions') = 'null'
          OR (json_type(website_interest_json, '$.interest.planSessions') = 'integer'
            AND json_extract(website_interest_json, '$.interest.planSessions') IN (24,36)))
        AND json_remove(json_extract(website_interest_json, '$.interest'), '$.program', '$.path', '$.planSessions') = '{}'
        AND json_type(website_interest_json, '$.interest.activity') IS NULL
        AND json_type(website_interest_json, '$.interest.favoriteRef') IS NULL)
      OR
      (json_extract(website_interest_json, '$.interest.program') = 'MYTIME'
        AND json_extract(website_interest_json, '$.interest.activity') IN ('acrylic','piano','advice')
        AND (json_type(website_interest_json, '$.interest.favoriteRef') = 'null'
          OR (json_extract(website_interest_json, '$.interest.activity') IN ('acrylic','piano')
            AND json_type(website_interest_json, '$.interest.favoriteRef') = 'text'
            AND length(trim(json_extract(website_interest_json, '$.interest.favoriteRef'))) BETWEEN 1 AND 160))
        AND json_remove(json_extract(website_interest_json, '$.interest'), '$.program', '$.activity', '$.favoriteRef') = '{}'
        AND json_type(website_interest_json, '$.interest.path') IS NULL
        AND json_type(website_interest_json, '$.interest.planSessions') IS NULL)
    ), 0) ELSE 0 END
);

CREATE TRIGGER acquisition_intents_website_interest_immutable
BEFORE UPDATE OF website_interest_json ON acquisition_intents
WHEN NEW.website_interest_json IS NOT OLD.website_interest_json
BEGIN
  SELECT RAISE(ABORT, 'website interest metadata is immutable');
END;
