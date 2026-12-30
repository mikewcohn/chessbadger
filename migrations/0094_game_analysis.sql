CREATE TABLE analysis_settings (
  player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  paused INTEGER NOT NULL DEFAULT 0,
  pause_old INTEGER NOT NULL DEFAULT 0,
  coverage TEXT NOT NULL DEFAULT 'unknown'
);

-- One current snapshot and one replaceable checkpoint per owner/game.
-- Both arrays are bounded by the importer's 600-ply limit.
CREATE TABLE game_analysis (
  player_id TEXT NOT NULL,
  id TEXT NOT NULL,
  side TEXT NOT NULL,
  backfill INTEGER NOT NULL DEFAULT 0,
  coverage TEXT NOT NULL DEFAULT 'unknown',
  exclusion TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'discover',
  revision INTEGER NOT NULL DEFAULT 0,
  source TEXT,
  timing TEXT,
  current_run TEXT,
  draft TEXT NOT NULL DEFAULT '[]',
  totals TEXT,
  profile TEXT,
  lease TEXT,
  expires INTEGER,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  updated INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY(player_id,id),
  FOREIGN KEY(player_id,id) REFERENCES mistake_games(player_id,id) ON DELETE CASCADE
);
CREATE INDEX analysis_queue ON game_analysis(player_id,state,backfill,created);
CREATE UNIQUE INDEX analysis_worker ON game_analysis(player_id) WHERE lease IS NOT NULL;
INSERT INTO game_analysis(player_id,id,side,backfill) SELECT player_id,id,side,1 FROM mistake_games;

CREATE TRIGGER analysis_import AFTER INSERT ON mistake_games BEGIN
  INSERT INTO game_analysis(player_id,id,side,coverage) VALUES(NEW.player_id,NEW.id,NEW.side,
    COALESCE((SELECT coverage FROM analysis_settings WHERE player_id=NEW.player_id),'unknown'));
END;

CREATE TRIGGER analysis_change AFTER UPDATE OF pgn,side,standalone ON mistake_games BEGIN
  UPDATE game_analysis SET state='discover',revision=revision+1,lease=NULL,expires=NULL,
    side=iif(OLD.side<>NEW.side, NEW.side, side)
    WHERE player_id=NEW.player_id AND id=NEW.id;
END;
