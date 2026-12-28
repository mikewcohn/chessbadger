UPDATE puzzles
SET definition_json = json_set(
  definition_json,
  '$.fen', 'k1b1r3/pp3pp1/2pq2np/8/2NPp2Q/1P5P/P3BPP1/2R2K2 b - - 0 1'
)
WHERE id = 'chess-steps-2-page-53-puzzle-02'
  AND json_extract(definition_json, '$.fen') =
    'k1b1r3/pp3pp1/2pq2np/8/2NPp2q/1P5P/P3BPP1/2R2K2 b - - 0 1';
