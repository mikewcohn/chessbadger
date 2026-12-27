ALTER TABLE player_catalog_preferences
ADD COLUMN in_progress_only INTEGER NOT NULL DEFAULT 0 CHECK (in_progress_only IN (0, 1));
