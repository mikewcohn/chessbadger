import { json, type FunctionContext } from '../../lib/practice.ts'
import { currentPlayer } from '../../lib/players.ts'

export const onRequestGet = async ({ request, env }: FunctionContext) => {
  const player = await currentPlayer(env, request)
  if (!player) return json({ lastPracticed: {} })

  const { results } = await env.DB.prepare(`
    SELECT puzzles.collection_slug AS slug, MAX(practice_attempts.checked_at) AS checkedAt
    FROM practice_attempts
    JOIN puzzles ON puzzles.id = practice_attempts.puzzle_id
    WHERE practice_attempts.player_id = ?
    GROUP BY puzzles.collection_slug
  `).bind(player.id).all<{ slug: string; checkedAt: string }>()

  return json({
    lastPracticed: Object.fromEntries(results.map(({ slug, checkedAt }) => [slug, checkedAt])),
  })
}
