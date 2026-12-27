ALTER TABLE puzzle_collections ADD COLUMN added_at TEXT NOT NULL DEFAULT '';

UPDATE puzzle_collections
SET added_at = CASE slug
  WHEN 'steps-2-workbook' THEN '2026-09-18T04:29:57.000Z'
  WHEN 'polgar-5334' THEN '2026-09-20T02:58:47.000Z'
  WHEN 'chess-steps-2-mix' THEN '2026-10-08T21:50:33.000Z'
  WHEN 'checkmate-patterns' THEN '2026-10-19T15:59:15.000Z'
  WHEN 'chess-steps-2' THEN '2026-12-02T23:41:03.000Z'
  WHEN 'mastering-defensive-technique' THEN '2026-12-25T01:16:04.000Z'
  WHEN 'must-know-checkmates' THEN '2026-12-27T04:35:15.000Z'
  ELSE added_at
END;

CREATE TRIGGER set_puzzle_collection_added_at
AFTER INSERT ON puzzle_collections
WHEN NEW.added_at = ''
BEGIN
  UPDATE puzzle_collections
  SET added_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE slug = NEW.slug;
END;
