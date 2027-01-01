import { BOARD_THEMES, type BoardTheme } from '../lib/boardThemes'
import { PIECE_THEMES, type PieceTheme } from '../lib/pieceThemes'

export const trainingLayout =
  'grid grid-cols-[minmax(0,1fr)] gap-3 sm:gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(340px,1fr)] lg:items-start xl:gap-7'
export const trainingBoardCard =
  'relative flex min-w-0 w-full flex-col rounded-2xl border border-stone-300 bg-surface p-2 shadow-sm sm:p-3'
export const trainingSideCard =
  'flex flex-col rounded-2xl border border-stone-200 bg-surface p-3 shadow-sm sm:p-6'

export default function TrainingBoardSettings({
  boardTheme,
  pieceTheme,
  alwaysWhiteOnBottom,
  updateBoardTheme,
  updatePieceTheme,
  updateBoardOrientationPreference,
}: {
  boardTheme: BoardTheme
  pieceTheme: PieceTheme
  alwaysWhiteOnBottom?: boolean
  updateBoardTheme: (theme: BoardTheme) => void
  updatePieceTheme: (theme: PieceTheme) => void
  updateBoardOrientationPreference?: (checked: boolean) => void
}) {
  return (
    <>
      <details className="group mt-3 rounded-xl border border-stone-200 lg:hidden">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-sm font-bold text-stone-700 transition hover:bg-stone-50 [&::-webkit-details-marker]:hidden">
          Board settings
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="size-4 fill-none stroke-current transition group-open:rotate-180"
            strokeWidth="2.5"
          >
            <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        <div className="grid gap-3 border-t border-stone-200 px-4 py-4">
          <label className="grid gap-1 text-sm font-bold text-stone-700">
            Board style
            <select
              value={boardTheme}
              onChange={(event) => updateBoardTheme(event.currentTarget.value as BoardTheme)}
              className="min-h-11 rounded-lg border border-stone-300 bg-surface px-3 py-2 text-base font-semibold text-stone-900"
            >
              {(Object.entries(BOARD_THEMES) as Array<[BoardTheme, (typeof BOARD_THEMES)[BoardTheme]]>).map(
                ([value, theme]) => (
                  <option key={value} value={value}>
                    {theme.label}
                  </option>
                ),
              )}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-bold text-stone-700">
            Piece style
            <select
              value={pieceTheme}
              onChange={(event) => updatePieceTheme(event.currentTarget.value as PieceTheme)}
              className="min-h-11 rounded-lg border border-stone-300 bg-surface px-3 py-2 text-base font-semibold text-stone-900"
            >
              {(Object.entries(PIECE_THEMES) as Array<[PieceTheme, (typeof PIECE_THEMES)[PieceTheme]]>).map(
                ([value, theme]) => (
                  <option key={value} value={value}>
                    {theme.label}
                  </option>
                ),
              )}
            </select>
          </label>
          {updateBoardOrientationPreference && (
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-bold text-stone-700">
              <input
                type="checkbox"
                checked={alwaysWhiteOnBottom}
                onChange={(event) => updateBoardOrientationPreference(event.currentTarget.checked)}
                className="size-5 cursor-pointer accent-amber-800"
              />
              Always show White on bottom
            </label>
          )}
        </div>
      </details>

      <div className="hidden lg:flex flex-wrap items-center justify-between gap-3 px-1 pt-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm font-bold text-stone-700">
            Board style
            <select
              value={boardTheme}
              onChange={(event) => updateBoardTheme(event.currentTarget.value as BoardTheme)}
              className="cursor-pointer rounded-lg border border-stone-300 bg-surface px-2.5 py-1.5 font-semibold text-stone-900 outline-none focus:border-amber-700 focus:ring-2 focus:ring-amber-200"
            >
              {(Object.entries(BOARD_THEMES) as Array<[BoardTheme, (typeof BOARD_THEMES)[BoardTheme]]>).map(
                ([value, theme]) => (
                  <option key={value} value={value}>
                    {theme.label}
                  </option>
                ),
              )}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm font-bold text-stone-700">
            Piece style
            <select
              value={pieceTheme}
              onChange={(event) => updatePieceTheme(event.currentTarget.value as PieceTheme)}
              className="cursor-pointer rounded-lg border border-stone-300 bg-surface px-2.5 py-1.5 font-semibold text-stone-900 outline-none focus:border-amber-700 focus:ring-2 focus:ring-amber-200"
            >
              {(Object.entries(PIECE_THEMES) as Array<[PieceTheme, (typeof PIECE_THEMES)[PieceTheme]]>).map(
                ([value, theme]) => (
                  <option key={value} value={value}>
                    {theme.label}
                  </option>
                ),
              )}
            </select>
          </label>
        </div>
        {updateBoardOrientationPreference && (
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-bold text-stone-700">
            <input
              type="checkbox"
              checked={alwaysWhiteOnBottom}
              onChange={(event) => updateBoardOrientationPreference(event.currentTarget.checked)}
              className="size-4 cursor-pointer accent-amber-800"
            />
            Always show White on bottom
          </label>
        )}
      </div>
    </>
  )
}
