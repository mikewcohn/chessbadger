import { json, type FunctionContext } from '../../lib/practice.ts'
import { currentPlayer } from '../../lib/players.ts'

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
      SELECT puzzle_id, checked_at
      FROM practice_attempts
      WHERE player_id = ?1
      ORDER BY checked_at DESC, rowid DESC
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
  `).bind(player.id).first<ResumeRow>()

  return json({
    latestAttempt: row?.puzzleId && row.checkedAt ? { puzzleId: row.puzzleId, checkedAt: row.checkedAt } : null,
    solvedPuzzleIds: row ? JSON.parse(row.solvedPuzzleIds) as string[] : [],
  })
}
