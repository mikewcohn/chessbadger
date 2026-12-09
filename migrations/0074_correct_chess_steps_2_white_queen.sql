-- The mate-in-two diagram appears on pages 32 and 54.
UPDATE puzzles
SET definition_json = json_set(
  definition_json,
  '$.fen', '8/6k1/1B4p1/P1ppb3/6PQ/1P1P3P/2PK4/5q2 b - - 0 1'
)
WHERE id IN ('chess-steps-2-page-32-puzzle-11', 'chess-steps-2-page-54-puzzle-04');
