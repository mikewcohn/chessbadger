-- Deploy the updated Functions before applying this migration.
DROP TABLE coach_flags;
DROP TABLE coach_settings;

-- Preserve classifications, comments and practice data on manually logged moves.
ALTER TABLE player_mistakes ADD COLUMN origin TEXT NOT NULL DEFAULT 'self'
  CHECK (origin IN ('self','engine','practice'));
UPDATE player_mistakes SET origin=identified_by WHERE identified_by IN ('engine','practice');
ALTER TABLE player_mistakes DROP COLUMN identified_by;
ALTER TABLE player_mistakes RENAME COLUMN origin TO identified_by;
