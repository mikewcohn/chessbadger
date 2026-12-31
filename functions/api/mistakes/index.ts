import { readLog, saveLesson, writeObservation } from '../../lib/mistakeLog.ts'
import { performanceAction } from '../../lib/performance.ts'
import { backupAction } from '../../lib/libraryBackup.ts'
import { analysisAction } from '../../lib/gameAnalysis.ts'
import { currentPlayer } from '../../lib/players.ts'
import type { FunctionContext } from '../../lib/practice.ts'
import { commitImport, LibraryError, previewImport, readFiles } from '../../lib/mistakeImport.ts'
import {
  practiceTools,
  deleteEntry,
  editEntry,
  getEntry,
  listEntries,
  practiceAction,
  startPractice,
} from '../../lib/mistakeLibrary.ts'

const privateJson = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: { 'cache-control': 'private, no-store', vary: 'Cookie', 'x-content-type-options': 'nosniff' },
  })

async function boundedJson(request: Request) {
  const limit = 1_600_000
  if (Number(request.headers.get('content-length')) > limit) throw new LibraryError('The request is too large.')
  const reader = request.body?.getReader()
  if (!reader) throw new LibraryError('Missing request body.')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let body = ''
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel()
        throw new LibraryError('The request is too large.')
      }
      body += decoder.decode(value, { stream: true })
    }
    const parsed: unknown = JSON.parse(body + decoder.decode())
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch (error) {
    if (error instanceof LibraryError) throw error
  } finally {
    reader.releaseLock()
  }
  throw new LibraryError('Invalid JSON request.')
}

export const onRequestGet = () => {
  const response = privateJson({ error: 'Use a POST request for the private library.' }, 405)
  response.headers.set('allow', 'POST')
  return response
}

export const onRequestPost = async ({ request, env }: FunctionContext) => {
  const origin = request.headers.get('origin')
  const mediaType = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (
    (origin && origin !== new URL(request.url).origin) ||
    request.headers.get('sec-fetch-site') === 'cross-site' ||
    mediaType !== 'application/json'
  )
    return privateJson({ error: 'Use a same-origin JSON request.' }, 403)
  const player = await currentPlayer(env, request)
  if (!player) return privateJson({ error: 'Sign in to use your Mistake Library.' }, 401)
  const account = request.headers.get('x-chessbadger-account')
  if (account && account !== player.slug) return privateJson({ error: 'Your signed-in account changed.' }, 401)
  const db = env.DB
  try {
    const input = await boundedJson(request)
    if (input.generation !== undefined) {
      const current = await db
        .prepare('SELECT generation FROM library_versions WHERE player_id=?')
        .bind(player.id)
        .first<{ generation: number }>()
      if (input.generation !== (current?.generation ?? 0))
        return privateJson({ error: 'Library restored. Reload this page before continuing.' }, 409)
    }
    switch (input.action) {
      case 'performance':
        return privateJson(await performanceAction(db, player.id, input))
      case 'backup':
        return privateJson(await backupAction(db, player.id, input))
      case 'analysis':
        return privateJson(await analysisAction(db, player.id, input))
      case 'preview':
        return privateJson({ games: await previewImport(db, player.id, readFiles(input.files)) })
      case 'import':
        return privateJson(await commitImport(db, player.id, readFiles(input.files), input.selection))
      case 'log':
        return privateJson(await readLog(db, player.id, input))
      case 'lesson':
        return privateJson(await saveLesson(db, player.id, input.lesson))
      case 'observation': {
        const saved = await writeObservation(db, player.id, input)
        return saved ? privateJson(saved) : privateJson({ error: 'This move changed. Reload the library before editing.' }, 409)
      }
      case 'list':
        return privateJson(await listEntries(db, player.id, input.filters, input.page))
      case 'detail': {
        const detail = await getEntry(db, player.id, input.id)
        return detail ? privateJson({ detail }) : privateJson({ error: 'Mistake not found.' }, 404)
      }
      case 'edit': {
        const result = await editEntry(db, player.id, input)
        if (result === 'missing') return privateJson({ error: 'Mistake not found.' }, 404)
        if (result === 'changed')
          return privateJson({ error: 'The mistake changed. Reopen it before saving.' }, 409)
        return privateJson(result)
      }
      case 'delete':
        return (await deleteEntry(db, player.id, input.id, input.confirm === true))
          ? privateJson({ deleted: true })
          : privateJson({ error: 'Mistake not found.' }, 404)
      case 'tools':
        return privateJson(await practiceTools(db, player.id, input))
      case 'start':
        return privateJson(await startPractice(db, player.id, input.filters, input.limit, input))
      case 'practice': {
        const view = await practiceAction(db, player.id, input)
        return view ? privateJson(view) : privateJson({ error: 'Practice session expired or was replaced.' }, 404)
      }
      default:
        return privateJson({ error: 'Unknown library action.' }, 400)
    }
  } catch (error) {
    if (error instanceof LibraryError) return privateJson({ error: error.message }, 400)
    return privateJson({ error: 'The library is temporarily unavailable. Try again.' }, 500)
  }
}
