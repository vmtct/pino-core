-- PAP-2873 source-only rehearsal. The numbered migration and writer cutover
-- require independent admission. A record with no entry has tag-set version 0.
CREATE TABLE IF NOT EXISTS global_tag_association_versions (
  record_kind TEXT NOT NULL CHECK(length(record_kind) BETWEEN 1 AND 64 AND record_kind NOT GLOB '*[^a-z0-9_]*'),
  record_id TEXT NOT NULL CHECK(length(record_id)=36 AND lower(record_id)=record_id
    AND substr(record_id,9,1)='-' AND substr(record_id,14,1)='-' AND substr(record_id,19,1)='-' AND substr(record_id,24,1)='-'
    AND substr(record_id,15,1)='7' AND substr(record_id,20,1) IN ('8','9','a','b')
    AND length(replace(record_id,'-',''))=32 AND replace(record_id,'-','') NOT GLOB '*[^a-f0-9]*'),
  version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version BETWEEN 1 AND 9007199254740991),
  PRIMARY KEY (record_kind, record_id)
);
