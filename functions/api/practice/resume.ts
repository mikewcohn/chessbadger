import { json, type FunctionContext } from '../../lib/practice.ts'
import { currentPlayer } from '../../lib/players.ts'
import { hiddenPuzzleCollections } from '../../../src/lib/puzzleCollectionVisibility.ts'
import type { ResumeProgress } from '../../../src/lib/continuePracticing.ts'

type ResumeRow = {
  puzzleId: string | null
  checkedAt: string | null
  solvedPuzzleIds: string
  latestAttemptsByCollection: string
}

export const onRequestGet = async ({ request, env }: FunctionContext) => {
  const player = await currentPlayer(env, request)
  if (!player) return json({ latestAttempt: null, solvedPuzzleIds: [], latestAttemptsByCollection: {} })

  const row = await env.DB.prepare(`
    WITH ranked AS (
      SELECT puzzles.collection_slug, attempts.puzzle_id, attempts.checked_at, attempts.rowid AS attempt_order,
        ROW_NUMBER() OVER (
          PARTITION BY puzzles.collection_slug ORDER BY attempts.checked_at DESC, attempts.rowid DESC
        ) AS rank
      FROM practice_attempts AS attempts
      JOIN puzzles ON puzzles.id = attempts.puzzle_id
      JOIN puzzle_sections AS sections
        ON sections.collection_slug = puzzles.collection_slug AND sections.slug = puzzles.section_slug
      WHERE attempts.player_id = ?1
        AND puzzles.collection_slug NOT IN (SELECT value FROM json_each(?2))
        AND COALESCE(json_array_length(sections.worked_examples_json), 0) = 0
    ),
    latest_by_collection AS (
      SELECT collection_slug, puzzle_id, checked_at, attempt_order
      FROM ranked WHERE rank = 1
    ),
    latest AS (
      SELECT puzzle_id, checked_at
      FROM latest_by_collection
      ORDER BY checked_at DESC, attempt_order DESC
      LIMIT 1
    )
    SELECT
      (SELECT puzzle_id FROM latest) AS puzzleId,
      (SELECT checked_at FROM latest) AS checkedAt,
      (
        SELECT json_group_object(collection_slug, json_object('puzzleId', puzzle_id, 'checkedAt', checked_at))
        FROM latest_by_collection
      ) AS latestAttemptsByCollection,
      (
        SELECT json_group_array(DISTINCT puzzle_id)
        FROM practice_attempts
        WHERE player_id = ?1 AND result = 'correct'
      ) AS solvedPuzzleIds
  `).bind(player.id, JSON.stringify(hiddenPuzzleCollections)).first<ResumeRow>()

  const progress: ResumeProgress = {
    latestAttempt: row?.puzzleId && row.checkedAt ? { puzzleId: row.puzzleId, checkedAt: row.checkedAt } : null,
    latestAttemptsByCollection: row ? JSON.parse(row.latestAttemptsByCollection) : {},
    solvedPuzzleIds: row ? JSON.parse(row.solvedPuzzleIds) as string[] : [],
  }
  return json(progress)
}
