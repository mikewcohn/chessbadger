export default function FlipBoardButton({ onFlip }: { onFlip: () => void }) {
  return (
    <button
      type="button"
      onClick={onFlip}
      className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-stone-300 bg-surface px-3 py-1.5 text-sm font-bold text-stone-700 hover:border-amber-700 hover:text-amber-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 fill-none stroke-current" strokeWidth="2">
        <path d="M8 20V4m-4 4 4-4 4 4m4-4v16m-4-4 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      Flip board
    </button>
  )
}
