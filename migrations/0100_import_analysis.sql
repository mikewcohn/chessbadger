-- Only new full PGN imports opt in. NULL also marks a completed first pass.
-- The JSON array holds plies already handled in the import preview.
ALTER TABLE game_analysis ADD COLUMN import_skips TEXT;
