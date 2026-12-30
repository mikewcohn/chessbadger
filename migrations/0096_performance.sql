CREATE TABLE performance_views(
 player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 id TEXT NOT NULL, dashboard TEXT NOT NULL, name TEXT NOT NULL, settings TEXT NOT NULL,
 PRIMARY KEY(player_id,id), UNIQUE(player_id,dashboard,name)
);
CREATE TABLE performance_history(
 player_id TEXT NOT NULL,id TEXT NOT NULL,mistake_id TEXT NOT NULL,at INTEGER NOT NULL,
 kind TEXT NOT NULL,category TEXT NOT NULL,thinking TEXT NOT NULL,level TEXT NOT NULL,
 PRIMARY KEY(player_id,id),
 FOREIGN KEY(player_id,mistake_id) REFERENCES player_mistakes(player_id,id) ON DELETE CASCADE
);
CREATE INDEX performance_snapshot ON performance_history(player_id,at,mistake_id);
CREATE INDEX performance_activity ON library_encounters(player_id,activity);
CREATE INDEX performance_game_date ON mistake_games(player_id,played_date,id);
-- Preserve historical observations exactly during portable restores.
CREATE VIEW performance_inventory AS SELECT player_id,id,mistake_type,thinking_error,
 CASE WHEN retired THEN 'Retired' WHEN rule=0 THEN 'New' WHEN streak<2 THEN 'Learning'
 WHEN streak<4 THEN 'Reinforcing' ELSE 'Mastered' END AS level FROM player_mistakes;
INSERT INTO performance_history SELECT player_id,id,id,unixepoch()*1000,'baseline',mistake_type,thinking_error,level FROM performance_inventory;
CREATE TRIGGER performance_added AFTER INSERT ON player_mistakes
 WHEN NOT EXISTS(SELECT 1 FROM library_guard)
 BEGIN
 INSERT INTO performance_history SELECT player_id,lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-'||hex(randomblob(2))||'-'||hex(randomblob(2))||'-'||hex(randomblob(6))),id,
 max(CAST((julianday('now')-2440587.5)*86400000 AS INTEGER),coalesce((SELECT max(at)+1 FROM performance_history WHERE player_id=NEW.player_id AND mistake_id=NEW.id),0)),
 'added',mistake_type,thinking_error,level FROM performance_inventory WHERE player_id=NEW.player_id AND id=NEW.id;
 END;
CREATE TRIGGER performance_change AFTER UPDATE OF rule,streak,retired,mistake_type,thinking_error ON player_mistakes
 WHEN NOT EXISTS(SELECT 1 FROM library_guard)
 BEGIN
 INSERT INTO performance_history SELECT player_id,lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-'||hex(randomblob(2))||'-'||hex(randomblob(2))||'-'||hex(randomblob(6))),id,
 max(CAST((julianday('now')-2440587.5)*86400000 AS INTEGER),coalesce((SELECT max(at)+1 FROM performance_history WHERE player_id=NEW.player_id AND mistake_id=NEW.id),0)),
 'change',mistake_type,thinking_error,level FROM performance_inventory WHERE player_id=NEW.player_id AND id=NEW.id;
 END;
CREATE TRIGGER revision_performance_views_INSERT AFTER INSERT ON performance_views BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
 END;
CREATE TRIGGER revision_performance_views_UPDATE AFTER UPDATE ON performance_views BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
 END;
CREATE TRIGGER revision_performance_views_DELETE AFTER DELETE ON performance_views BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
 END;
CREATE TRIGGER revision_performance_history_INSERT AFTER INSERT ON performance_history BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
 END;
CREATE TRIGGER revision_performance_history_UPDATE AFTER UPDATE ON performance_history BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(NEW.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
 END;
CREATE TRIGGER revision_performance_history_DELETE AFTER DELETE ON performance_history BEGIN
 INSERT INTO library_versions(player_id,version) VALUES(OLD.player_id,1)
 ON CONFLICT(player_id) DO UPDATE SET version=version+1;
 END;
