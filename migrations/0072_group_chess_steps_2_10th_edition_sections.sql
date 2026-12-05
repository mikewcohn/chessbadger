-- Keep the first worksheet's section slug and all puzzle IDs, including their
-- attempt history and notes. Use workbook order for the moved puzzles so that
-- repeated diagram numbers do not collide within a merged section.
WITH section_moves (source_slug, target_slug) AS (
  VALUES
    ('page-7', 'page-6'),
    ('page-9', 'page-6'),
    ('page-10', 'page-5'),
    ('page-11', 'page-6'),
    ('page-12', 'page-6'),
    ('page-16', 'page-14'),
    ('page-17', 'page-14'),
    ('page-21', 'page-19'),
    ('page-27', 'page-26'),
    ('page-30', 'page-29'),
    ('page-31', 'page-29'),
    ('page-32', 'page-29'),
    ('page-35', 'page-34'),
    ('page-37', 'page-36'),
    ('page-40', 'page-26'),
    ('page-41', 'page-26'),
    ('page-44', 'page-43'),
    ('page-45', 'page-43'),
    ('page-46', 'page-43'),
    ('page-49', 'page-48'),
    ('page-52', 'page-51'),
    ('page-53', 'page-51'),
    ('page-54', 'page-25'),
    ('page-55', 'page-26'),
    ('page-56', 'page-26')
)
UPDATE puzzles
SET section_slug = section_moves.target_slug,
    section_sort_order = puzzles.sort_order
FROM section_moves
WHERE puzzles.collection_slug = 'chess-steps-2'
  AND puzzles.section_slug = section_moves.source_slug;

DELETE FROM puzzle_sections
WHERE collection_slug = 'chess-steps-2'
  AND slug IN (
    'page-7', 'page-9', 'page-10', 'page-11', 'page-12', 'page-16', 'page-17', 'page-21',
    'page-27', 'page-30', 'page-31', 'page-32', 'page-35', 'page-37', 'page-40', 'page-41',
    'page-44', 'page-45', 'page-46', 'page-49', 'page-52', 'page-53', 'page-54', 'page-55',
    'page-56'
  );

WITH section_labels (slug, title, workbook_pages, description) AS (
  VALUES
    ('page-2', 'Activity of the Pieces', NULL, NULL),
    ('page-3', 'Test - Mix (1st Step)', NULL, NULL),
    ('page-5', 'Double Attack - Setting Up a Double Attack', 'Pages 5, 10', 'Set up double attacks by placing the queen.'),
    ('page-6', 'Double Attack - Queen', 'Pages 6–7, 9, 11–12', NULL),
    ('page-8', 'Double Attack: Queen', NULL, NULL),
    ('page-13', 'The Pin', NULL, NULL),
    ('page-14', 'The Pin - Pin', 'Pages 14, 16–17', NULL),
    ('page-15', 'The Pin - Setting Up a Pin', NULL, NULL),
    ('page-19', 'Elimination of the Defence - Capturing + Material', 'Pages 19, 21', NULL),
    ('page-20', 'Elimination of the Defence - Chasing Away + Material', NULL, NULL),
    ('page-22', 'Elimination of the Defence - Luring Away + Material', NULL, NULL),
    ('page-23', 'The Three Golden Rules of the Opening', NULL, NULL),
    ('page-24', 'Opening - Golden Rules', NULL, NULL),
    ('page-25', 'Test - Repetition', 'Pages 25, 54', 'Review pins, double attacks, and other tactics from earlier pages.'),
    ('page-26', 'Test - Mix', 'Pages 26–27, 40–41, 55–56', NULL),
    ('page-28', 'Mate - Composing Mate', NULL, NULL),
    ('page-29', 'Mate in 2', 'Pages 29–32', NULL),
    ('page-33', 'Double Attack: Rook, Bishop, Knight, Pawn, and King', NULL, NULL),
    ('page-34', 'Double Attack - Rook, Bishop, Knight, Pawn, and King', 'Pages 34–35', NULL),
    ('page-36', 'Double Attack', 'Pages 36–37', NULL),
    ('page-38', 'Double Attack - Cooperation of Two Pieces', NULL, NULL),
    ('page-39', 'Mate in 2 (Rook)', NULL, NULL),
    ('page-42', 'Discovered Attack', NULL, NULL),
    ('page-43', 'Double Attack - Discovered Attack', 'Pages 43–46', NULL),
    ('page-47', 'Defending Against Mate', NULL, NULL),
    ('page-48', 'Defending - Defending Against Mate', 'Pages 48–49', 'Decide whether the side to move can prevent mate and find the defence when there is one.'),
    ('page-50', 'The Intermediate Move', NULL, NULL),
    ('page-51', 'Winning Material - Intermediate Move', 'Pages 51–53', NULL)
)
UPDATE puzzle_sections
SET title = section_labels.title,
    workbook_pages = COALESCE(section_labels.workbook_pages, puzzle_sections.workbook_pages),
    description = COALESCE(section_labels.description, puzzle_sections.description)
FROM section_labels
WHERE puzzle_sections.collection_slug = 'chess-steps-2'
  AND puzzle_sections.slug = section_labels.slug;
