-- Restore a separate section for each consecutive run of matching worksheets.
INSERT INTO puzzle_sections (collection_slug, slug, title, description, workbook_pages, sort_order)
VALUES
  ('chess-steps-2', 'page-9', 'Double Attack - Queen', 'Find a queen move that attacks two targets.', 'Page 9', 9),
  ('chess-steps-2', 'page-10', 'Double Attack - Setting Up a Double Attack', 'Set the queen on a square that attacks two targets.', 'Page 10', 10),
  ('chess-steps-2', 'page-11', 'Double Attack - Queen', 'Find a queen move that attacks two targets.', 'Pages 11–12', 11),
  ('chess-steps-2', 'page-16', 'The Pin - Pin', 'Find the move that pins an opposing piece.', 'Pages 16–17', 16),
  ('chess-steps-2', 'page-21', 'Elimination of the Defence - Capturing + Material', 'Capture the defender, then play the move that wins material.', 'Page 21', 21),
  ('chess-steps-2', 'page-40', 'Test - Mix', 'Find the best move in each position.', 'Pages 40–41', 40),
  ('chess-steps-2', 'page-54', 'Test - Repetition', 'Review tactics from earlier pages.', 'Page 54', 54),
  ('chess-steps-2', 'page-55', 'Test - Mix', 'Find the best move in each position.', 'Pages 55–56', 55);

WITH section_moves (source_slug, target_slug, first_page, last_page) AS (
  VALUES
    ('page-6', 'page-9', 9, 9),
    ('page-5', 'page-10', 10, 10),
    ('page-6', 'page-11', 11, 12),
    ('page-14', 'page-16', 16, 17),
    ('page-19', 'page-21', 21, 21),
    ('page-26', 'page-40', 40, 41),
    ('page-25', 'page-54', 54, 54),
    ('page-26', 'page-55', 55, 56)
)
UPDATE puzzles
SET section_slug = section_moves.target_slug
FROM section_moves
WHERE puzzles.collection_slug = 'chess-steps-2'
  AND puzzles.section_slug = section_moves.source_slug
  AND json_extract(puzzles.definition_json, '$.sourcePage') BETWEEN section_moves.first_page AND section_moves.last_page;

WITH section_labels (slug, workbook_pages, description) AS (
  VALUES
    ('page-5', 'Page 5', 'Place the queen on every square that gives a double attack.'),
    ('page-6', 'Pages 6–7', NULL),
    ('page-14', 'Page 14', NULL),
    ('page-19', 'Page 19', NULL),
    ('page-25', 'Page 25', 'Review pins, double attacks, and ways to remove a defender.'),
    ('page-26', 'Pages 26–27', NULL)
)
UPDATE puzzle_sections
SET workbook_pages = section_labels.workbook_pages,
    description = COALESCE(section_labels.description, puzzle_sections.description)
FROM section_labels
WHERE puzzle_sections.collection_slug = 'chess-steps-2'
  AND puzzle_sections.slug = section_labels.slug;
