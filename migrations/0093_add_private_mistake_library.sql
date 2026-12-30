CREATE TABLE mistake_games (
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  identity TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  source_key TEXT,
  context_key TEXT,
  standalone INTEGER NOT NULL CHECK (standalone IN (0, 1)),
  side TEXT NOT NULL CHECK (side IN ('w', 'b')),
  played_date TEXT,
  metadata_json TEXT NOT NULL,
  pgn TEXT NOT NULL,
  PRIMARY KEY (player_id, id),
  UNIQUE (player_id, identity)
);

CREATE INDEX mistake_games_source ON mistake_games (player_id, source_key);
CREATE INDEX mistake_games_context ON mistake_games (player_id, context_key);
CREATE INDEX mistake_games_date ON mistake_games (player_id, played_date);

CREATE TABLE player_mistakes (
  player_id TEXT NOT NULL,
  id TEXT NOT NULL,
  game_id TEXT NOT NULL,
  source_game_id TEXT NOT NULL,
  ply INTEGER NOT NULL CHECK (ply > 0),
  fen TEXT NOT NULL,
  played TEXT,
  played_san TEXT,
  prompt TEXT NOT NULL,
  hints_json TEXT NOT NULL,
  answers_json TEXT NOT NULL,
  mistake_type TEXT NOT NULL DEFAULT '',
  thinking_error TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, id),
  UNIQUE (player_id, game_id, ply),
  FOREIGN KEY (player_id, game_id) REFERENCES mistake_games (player_id, id) ON DELETE CASCADE,
  FOREIGN KEY (player_id, source_game_id) REFERENCES mistake_games (player_id, id) ON DELETE CASCADE
);

CREATE INDEX player_mistakes_type ON player_mistakes (player_id, mistake_type);
CREATE INDEX player_mistakes_thinking ON player_mistakes (player_id, thinking_error);
CREATE INDEX mistake_games_side_date ON mistake_games (player_id, side, played_date);
CREATE INDEX player_mistakes_source ON player_mistakes (player_id, source_game_id);

CREATE TABLE mistake_practice_sessions (
  player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  state_json TEXT NOT NULL
);

CREATE TABLE mistake_practice_order (
  player_id TEXT NOT NULL REFERENCES mistake_practice_sessions(player_id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  mistake_id TEXT NOT NULL,
  PRIMARY KEY (player_id, number)
);
