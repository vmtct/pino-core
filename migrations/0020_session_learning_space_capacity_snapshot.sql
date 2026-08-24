PRAGMA foreign_keys = ON;

ALTER TABLE sessions ADD COLUMN learning_space_optimal_concurrent_capacity INTEGER
  CHECK (learning_space_optimal_concurrent_capacity IS NULL OR learning_space_optimal_concurrent_capacity>0);

ALTER TABLE sessions ADD COLUMN learning_space_hard_concurrent_capacity INTEGER
  CHECK (
    learning_space_hard_concurrent_capacity IS NULL
    OR learning_space_optimal_concurrent_capacity IS NOT NULL
      AND learning_space_hard_concurrent_capacity>=learning_space_optimal_concurrent_capacity
  );

UPDATE sessions
SET learning_space_optimal_concurrent_capacity=(
      SELECT optimal_concurrent_capacity FROM learning_spaces WHERE id=sessions.learning_space_id
    ),
    learning_space_hard_concurrent_capacity=(
      SELECT hard_concurrent_capacity FROM learning_spaces WHERE id=sessions.learning_space_id
    )
WHERE learning_space_id IS NOT NULL;

CREATE TRIGGER session_capacity_snapshot_shape_insert
BEFORE INSERT ON sessions
WHEN (
  NEW.learning_space_id IS NULL
  AND (NEW.learning_space_optimal_concurrent_capacity IS NOT NULL OR NEW.learning_space_hard_concurrent_capacity IS NOT NULL)
) OR (
  NEW.learning_space_id IS NOT NULL
  AND (
    NEW.learning_space_optimal_concurrent_capacity IS NULL
    OR NEW.learning_space_optimal_concurrent_capacity<=0
    OR NEW.learning_space_hard_concurrent_capacity IS NOT NULL
      AND NEW.learning_space_hard_concurrent_capacity<NEW.learning_space_optimal_concurrent_capacity
  )
) OR (
  NEW.running_class_id IS NULL
  AND (NEW.optimal_concurrent_capacity IS NOT NULL OR NEW.hard_concurrent_capacity IS NOT NULL)
) OR (
  NEW.running_class_id IS NOT NULL
  AND (
    NEW.learning_space_id IS NULL
    OR NEW.optimal_concurrent_capacity IS NULL
    OR NEW.optimal_concurrent_capacity<=0
    OR NEW.hard_concurrent_capacity IS NOT NULL AND NEW.hard_concurrent_capacity<NEW.optimal_concurrent_capacity
  )
)
BEGIN SELECT RAISE(ABORT,'SESSION_CAPACITY_SNAPSHOT_INVALID'); END;

CREATE TRIGGER session_capacity_snapshot_shape_update
BEFORE UPDATE ON sessions
WHEN (
  NEW.learning_space_id IS NULL
  AND (NEW.learning_space_optimal_concurrent_capacity IS NOT NULL OR NEW.learning_space_hard_concurrent_capacity IS NOT NULL)
) OR (
  NEW.learning_space_id IS NOT NULL
  AND (
    NEW.learning_space_optimal_concurrent_capacity IS NULL
    OR NEW.learning_space_optimal_concurrent_capacity<=0
    OR NEW.learning_space_hard_concurrent_capacity IS NOT NULL
      AND NEW.learning_space_hard_concurrent_capacity<NEW.learning_space_optimal_concurrent_capacity
  )
) OR (
  NEW.running_class_id IS NULL
  AND (NEW.optimal_concurrent_capacity IS NOT NULL OR NEW.hard_concurrent_capacity IS NOT NULL)
) OR (
  NEW.running_class_id IS NOT NULL
  AND (
    NEW.learning_space_id IS NULL
    OR NEW.optimal_concurrent_capacity IS NULL
    OR NEW.optimal_concurrent_capacity<=0
    OR NEW.hard_concurrent_capacity IS NOT NULL AND NEW.hard_concurrent_capacity<NEW.optimal_concurrent_capacity
  )
)
BEGIN SELECT RAISE(ABORT,'SESSION_CAPACITY_SNAPSHOT_INVALID'); END;

CREATE TRIGGER session_learning_space_capacity_snapshot_immutable
BEFORE UPDATE OF learning_space_optimal_concurrent_capacity,learning_space_hard_concurrent_capacity ON sessions
WHEN NEW.learning_space_optimal_concurrent_capacity IS NOT OLD.learning_space_optimal_concurrent_capacity
  OR NEW.learning_space_hard_concurrent_capacity IS NOT OLD.learning_space_hard_concurrent_capacity
BEGIN SELECT RAISE(ABORT,'SESSION_IDENTITY_IMMUTABLE'); END;
