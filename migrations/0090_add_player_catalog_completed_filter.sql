ALTER TABLE player_catalog_preferences
ADD COLUMN completed_only INTEGER NOT NULL DEFAULT 0
CHECK (completed_only IN (0, 1) AND (completed_only = 0 OR in_progress_only = 0));
