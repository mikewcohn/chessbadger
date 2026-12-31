-- A practice position keeps its original classification, notes and history.
-- Additional observations on that move have independent categories and comments.
ALTER TABLE player_mistakes ADD COLUMN identified_by TEXT NOT NULL DEFAULT 'self'
  CHECK (identified_by IN ('self','coach','engine','practice'));
ALTER TABLE player_mistakes ADD COLUMN observations_json TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(observations_json) AND json_type(observations_json) = 'array');

UPDATE player_mistakes AS m SET identified_by='practice'
WHERE EXISTS (
  SELECT 1 FROM mistake_games g WHERE g.player_id=m.player_id AND g.id=m.game_id
    AND g.pgn GLOB '*[[]GRDecision[A-Z]*"' || m.ply || ' practice *'
);

CREATE VIEW mistake_log AS
SELECT player_id, id, game_id, ply, revision, 0 AS observation,
       mistake_type, thinking_error, notes, identified_by
FROM player_mistakes WHERE identified_by <> 'practice'
UNION ALL
SELECT m.player_id, m.id, m.game_id, m.ply, m.revision, j.key + 1,
       json_extract(j.value,'$.type'), json_extract(j.value,'$.thinking'),
       json_extract(j.value,'$.notes'), json_extract(j.value,'$.source')
FROM player_mistakes m JOIN json_each(m.observations_json) j;
