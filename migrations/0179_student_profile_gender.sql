-- PAP-1790: optional canonical StudentProfile gender.
ALTER TABLE student_profiles
  ADD COLUMN gender TEXT CHECK (gender IS NULL OR gender IN ('MALE', 'FEMALE'));
