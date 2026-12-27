ALTER TABLE player_catalog_preferences
ADD COLUMN favorites_only INTEGER NOT NULL DEFAULT 0 CHECK (favorites_only IN (0, 1));
