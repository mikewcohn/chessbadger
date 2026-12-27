import { json, type FunctionContext } from '../../lib/practice.ts'
import { currentPlayer } from '../../lib/players.ts'
import { hiddenPuzzleCollections } from '../../../src/lib/puzzleCollectionVisibility.ts'

type ResumeRow = {
  puzzleId: string | null
  checkedAt: string | null
  solvedPuzzleIds: string
}

export const onRequestGet = async ({ request, env }: FunctionContext) => {
  const player = await currentPlayer(env, request)
  if (!player) return json({ latestAttempt: null, solvedPuzzleIds: [] })

  const row = await env.DB.prepare(`
    WITH latest AS (
      SELECT attempts.puzzle_id, attempts.checked_at
      FROM practice_attempts AS attempts
      JOIN puzzles ON puzzles.id = attempts.puzzle_id
      WHERE attempts.player_id = ?1
        AND puzzles.collection_slug NOT IN (SELECT value FROM json_each(?2))
      ORDER BY attempts.checked_at DESC, attempts.rowid DESC
      LIMIT 1
    )
    SELECT
      (SELECT puzzle_id FROM latest) AS puzzleId,
      (SELECT checked_at FROM latest) AS checkedAt,
      (
        SELECT json_group_array(DISTINCT puzzle_id)
        FROM practice_attempts
        WHERE player_id = ?1 AND result = 'correct'
      ) AS solvedPuzzleIds
  `).bind(player.id, JSON.stringify(hiddenPuzzleCollections)).first<ResumeRow>()

  return json({
    latestAttempt: row?.puzzleId && row.checkedAt ? { puzzleId: row.puzzleId, checkedAt: row.checkedAt } : null,
    solvedPuzzleIds: row ? JSON.parse(row.solvedPuzzleIds) as string[] : [],
  })
}
