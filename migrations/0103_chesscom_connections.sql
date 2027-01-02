CREATE TABLE chesscom_connections (
  player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  months TEXT NOT NULL DEFAULT '[]',
  archive_offset INTEGER NOT NULL DEFAULT 0,
  newest_month TEXT NOT NULL DEFAULT '',
  next_sync INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  last_synced INTEGER,
  error TEXT NOT NULL DEFAULT ''
);

CREATE INDEX mistake_games_chesscom_alias ON mistake_games (
  player_id, json_extract(metadata_json, '$.chesscomAlias')
) WHERE standalone = 0;
