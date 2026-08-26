-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

-- Founder-approved canonical Path catalog for learner/commercial cutover.
-- Plain INSERT is intentional: any pre-existing conflicting code/id must fail closed.
INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES
  ('01a03c6e-cc58-7d81-ac8e-aa15cdc52a9c','little-piner-art','Little Piner Art','ACTIVE','2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z',1),
  ('01a03c6e-cc58-7175-bec5-b518313a1584','little-piner-piano','Little Piner Piano','ACTIVE','2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z',1),
  ('01a03c6e-cc58-78f3-aa4f-3e9b3ac2afe2','artchitect','Artchitect','ACTIVE','2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z',1),
  ('01a03c6e-cc59-725c-a74b-efd1712cd555','pianohouse','PianoHouse','ACTIVE','2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z',1);
