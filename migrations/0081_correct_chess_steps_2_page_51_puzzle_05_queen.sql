UPDATE puzzles
SET definition_json = json_set(
  definition_json,
  '$.fen', 'r3k2r/pp2npbp/1qn1p1p1/1Bpp4/6b1/3P1N1P/PP3PP1/RNBQR1K1 w - - 0 1'
)
WHERE id = 'chess-steps-2-page-51-puzzle-05'
  AND json_extract(definition_json, '$.fen') =
    'r3k2r/pp2npbp/1qn1p1p1/1Bpp4/6b1/3P1N1P/PP3PP1/RNBqR1K1 w - - 0 1';
