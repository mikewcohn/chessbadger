CREATE TABLE player_catalog_preferences (
  player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  sort_mode TEXT NOT NULL DEFAULT 'title' CHECK (sort_mode IN ('title', 'last-practiced', 'newest')),
  favorites_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(favorites_json) AND json_type(favorites_json) = 'array')
);
