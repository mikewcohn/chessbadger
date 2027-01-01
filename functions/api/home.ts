import { policy, profile } from '../../src/lib/gameAnalysis.ts'
import { localDay } from '../../src/lib/reviewSchedule.ts'
import { preferences } from '../lib/mistakeLibrary.ts'
import { currentPlayer } from '../lib/players.ts'
import type { FunctionContext, PracticeEnv } from '../lib/practice.ts'

type Counts = {
  solved: number
  attempted: number
  correct: number
  mistakes: number
  mistakeGames: number
  positions: number
  due: number
  mastered: number
  games: number
  analyzed: number
  clean: number
  scored: number
  unaided: number
}

// Lifetime totals. Keep PGN fragments out of game counts and use the same
// review day, current analysis profile and scored outcomes as the dashboards.
export async function homeCounts(db: PracticeEnv['DB'], owner: string, now = Date.now()) {
  const day = localDay((await preferences(db, owner)).zone, now)
  return db.prepare(`
    WITH puzzles AS (
      SELECT count(DISTINCT puzzle_id) FILTER (WHERE result='correct') solved,
        count(*) attempted, count(*) FILTER (WHERE result='correct') correct
      FROM practice_attempts WHERE player_id=?1
    ), positions AS (
      SELECT count(*) positions,
        count(*) FILTER (WHERE identified_by<>'practice') mistakes,
        count(DISTINCT game_id) FILTER (WHERE identified_by<>'practice') mistakeGames,
        count(*) FILTER (WHERE retired=0 AND (due IS NULL OR due<=?2)) due,
        count(*) FILTER (WHERE retired=0 AND rule>0 AND streak>=4) mastered
      FROM player_mistakes WHERE player_id=?1
    ), games AS (
      SELECT count(*) games, count(a.id) analyzed,
        count(*) FILTER (WHERE json_extract(a.totals,'$.counts.Blunder')=0) clean
      FROM mistake_games g LEFT JOIN game_analysis a ON a.player_id=g.player_id AND a.id=g.id
        AND a.state NOT IN ('excluded','discover','outdated')
        AND json_extract(a.totals,'$.profile')=?3 AND json_extract(a.totals,'$.policy')=?4
      WHERE g.player_id=?1 AND g.standalone=0
    ), training AS (
      SELECT count(*) scored,
        count(*) FILTER (WHERE e.outcome='solved' AND e.hints=0 AND e.wrong=0) unaided
      FROM library_encounters e JOIN library_sessions s ON s.player_id=e.player_id AND s.id=e.session_id
      WHERE e.player_id=?1 AND (e.outcome IN ('solved','revealed')
        OR (e.wrong>0 AND (s.ended IS NOT NULL OR s.expires<=?5)))
    )
    SELECT * FROM puzzles, positions, games, training
  `).bind(owner, day, profile.id, policy, now).first<Counts>()
}

export const onRequestGet = async ({ request, env }: FunctionContext) => {
  const player = await currentPlayer(env, request)
  const data = player ? { handle: player.handle, counts: await homeCounts(env.DB, player.id) } : null
  return Response.json(data, { headers: { 'cache-control': 'private, no-store', vary: 'Cookie' } })
}
