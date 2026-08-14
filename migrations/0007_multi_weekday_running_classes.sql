PRAGMA foreign_keys = ON;

-- Canonical recurrence source. running_classes.recurrence_weekday remains populated
-- with the lowest selected weekday only for migration/trigger compatibility.
CREATE TABLE running_class_weekdays (
  running_class_id TEXT NOT NULL REFERENCES running_classes(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  PRIMARY KEY (running_class_id, weekday)
) WITHOUT ROWID;

INSERT INTO running_class_weekdays(running_class_id, weekday)
SELECT id, recurrence_weekday
FROM running_classes
WHERE recurrence_weekday IS NOT NULL;
