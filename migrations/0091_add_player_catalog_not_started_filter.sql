ALTER TABLE player_catalog_preferences
ADD COLUMN not_started_only INTEGER NOT NULL DEFAULT 0
CHECK (not_started_only IN (0, 1) AND (not_started_only = 0 OR (in_progress_only = 0 AND completed_only = 0)));
