CREATE TABLE coach_flags(
 player_id TEXT NOT NULL, mistake_id TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('open','discussed')), question TEXT NOT NULL,
 PRIMARY KEY(player_id,mistake_id),
 FOREIGN KEY(player_id,mistake_id) REFERENCES player_mistakes(player_id,id) ON DELETE CASCADE
);
CREATE TABLE coach_settings(
 player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
 lesson TEXT NOT NULL, layout TEXT NOT NULL
);
CREATE TRIGGER revision_coach_flags_INSERT AFTER INSERT ON coach_flags BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_coach_flags_UPDATE AFTER UPDATE ON coach_flags BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_coach_flags_DELETE AFTER DELETE ON coach_flags BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_coach_settings_INSERT AFTER INSERT ON coach_settings BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_coach_settings_UPDATE AFTER UPDATE ON coach_settings BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER revision_coach_settings_DELETE AFTER DELETE ON coach_settings BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
END;
