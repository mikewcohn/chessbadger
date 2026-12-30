ALTER TABLE player_mistakes ADD COLUMN due TEXT;
ALTER TABLE player_mistakes ADD COLUMN streak INTEGER NOT NULL DEFAULT 0;
ALTER TABLE player_mistakes ADD COLUMN rule INTEGER NOT NULL DEFAULT 0;
ALTER TABLE player_mistakes ADD COLUMN retired INTEGER NOT NULL DEFAULT 0;
ALTER TABLE player_mistakes ADD COLUMN schedule_revision INTEGER NOT NULL DEFAULT 0;
CREATE INDEX library_due ON player_mistakes(player_id,retired,due,rule);

CREATE TABLE library_preferences(
 player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
 zone TEXT NOT NULL, daily INTEGER NOT NULL DEFAULT 10
);
CREATE TABLE library_sets(
 player_id TEXT REFERENCES players(id) ON DELETE CASCADE,
 id TEXT NOT NULL, name TEXT NOT NULL, settings TEXT NOT NULL,
 PRIMARY KEY(player_id,id), UNIQUE(player_id,name)
);
CREATE TABLE library_sessions(
 player_id TEXT REFERENCES players(id) ON DELETE CASCADE,
 id TEXT NOT NULL, mode TEXT NOT NULL, started INTEGER NOT NULL, expires INTEGER NOT NULL, ended INTEGER,
 PRIMARY KEY(player_id,id)
);
CREATE TABLE library_encounters(
 player_id TEXT, id TEXT NOT NULL, session_id TEXT NOT NULL, mistake_id TEXT NOT NULL,
 number INTEGER NOT NULL, started INTEGER NOT NULL, activity INTEGER NOT NULL, day TEXT NOT NULL,
 context TEXT NOT NULL, outcome TEXT NOT NULL DEFAULT '', hints INTEGER NOT NULL DEFAULT 0,
 wrong INTEGER NOT NULL DEFAULT 0, elapsed INTEGER, schedule TEXT,
 PRIMARY KEY(player_id,id), UNIQUE(player_id,session_id,number),
 FOREIGN KEY(player_id,session_id) REFERENCES library_sessions(player_id,id) ON DELETE CASCADE,
 FOREIGN KEY(player_id,mistake_id) REFERENCES player_mistakes(player_id,id) ON DELETE CASCADE
);
CREATE INDEX library_past ON library_encounters(player_id,mistake_id,activity DESC);
CREATE TABLE library_events(
 player_id TEXT, id TEXT NOT NULL, encounter_id TEXT NOT NULL, seq INTEGER NOT NULL,
 at INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL,
 PRIMARY KEY(player_id,id), UNIQUE(player_id,encounter_id,seq),
 FOREIGN KEY(player_id,encounter_id) REFERENCES library_encounters(player_id,id) ON DELETE CASCADE
);
CREATE TABLE library_versions(
 player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
 version INTEGER NOT NULL DEFAULT 0, generated INTEGER, bytes INTEGER, safety TEXT, generation INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE library_uploads(
 player_id TEXT REFERENCES players(id) ON DELETE CASCADE, id TEXT, part INTEGER,
 payload TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(player_id,id,part)
);
CREATE INDEX library_expiry ON library_uploads(expires);
-- Insert a failing check inside a batch to abort stale writes atomically.
CREATE TABLE library_guard(ok INTEGER NOT NULL CHECK(ok=1));
CREATE TRIGGER revision_mistake_games_INSERT AFTER INSERT ON mistake_games BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_mistake_games_UPDATE AFTER UPDATE ON mistake_games BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_mistake_games_DELETE AFTER DELETE ON mistake_games BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_player_mistakes_INSERT AFTER INSERT ON player_mistakes BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_player_mistakes_UPDATE AFTER UPDATE ON player_mistakes BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_player_mistakes_DELETE AFTER DELETE ON player_mistakes BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_analysis_settings_INSERT AFTER INSERT ON analysis_settings BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_analysis_settings_UPDATE AFTER UPDATE ON analysis_settings BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_analysis_settings_DELETE AFTER DELETE ON analysis_settings BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_game_analysis_INSERT AFTER INSERT ON game_analysis BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_game_analysis_UPDATE AFTER UPDATE ON game_analysis BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_game_analysis_DELETE AFTER DELETE ON game_analysis BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_mistake_practice_sessions_INSERT AFTER INSERT ON mistake_practice_sessions BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_mistake_practice_sessions_UPDATE AFTER UPDATE ON mistake_practice_sessions BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_mistake_practice_sessions_DELETE AFTER DELETE ON mistake_practice_sessions BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_mistake_practice_order_INSERT AFTER INSERT ON mistake_practice_order BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_mistake_practice_order_UPDATE AFTER UPDATE ON mistake_practice_order BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_mistake_practice_order_DELETE AFTER DELETE ON mistake_practice_order BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_preferences_INSERT AFTER INSERT ON library_preferences BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_preferences_UPDATE AFTER UPDATE ON library_preferences BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_preferences_DELETE AFTER DELETE ON library_preferences BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_sets_INSERT AFTER INSERT ON library_sets BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_sets_UPDATE AFTER UPDATE ON library_sets BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_sets_DELETE AFTER DELETE ON library_sets BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_sessions_INSERT AFTER INSERT ON library_sessions BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_sessions_UPDATE AFTER UPDATE ON library_sessions BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_sessions_DELETE AFTER DELETE ON library_sessions BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_encounters_INSERT AFTER INSERT ON library_encounters BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_encounters_UPDATE AFTER UPDATE ON library_encounters BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_encounters_DELETE AFTER DELETE ON library_encounters BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_events_INSERT AFTER INSERT ON library_events BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_events_UPDATE AFTER UPDATE ON library_events BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_library_events_DELETE AFTER DELETE ON library_events BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
