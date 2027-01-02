import { statuses, masteryLevels, showDailyReviews } from '../lib/reviewSchedule'
import { type ButtonHTMLAttributes } from 'react'
import { colors, mistakeTypes, monthRange, thinkingErrors, type Filters } from '../lib/mistakeLibrary'

export const field = 'w-full rounded-lg border border-stone-300 bg-surface px-3 py-2 text-stone-900'
export const panel = 'rounded-2xl border border-stone-200 bg-surface p-4 shadow-sm sm:p-6'
export const caption = 'block text-sm font-bold text-stone-700'

export function LibraryButton({
  primary,
  quiet,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean; quiet?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className={`cursor-pointer rounded-lg text-sm font-bold disabled:cursor-default disabled:opacity-50 ${
        primary
          ? 'border px-3 py-2 border-amber-800 bg-amber-800 text-white enabled:hover:bg-amber-700'
          : quiet
            ? 'min-h-11 text-amber-800 underline-offset-4 enabled:hover:underline aria-pressed:underline'
            : 'border px-3 py-2 border-stone-300 bg-surface text-stone-800 enabled:hover:border-amber-800'
      } ${className}`}
    />
  )
}

export function DeleteMistakeConfirmation({ disabled, onConfirm, onKeep }: {
  disabled: boolean
  onConfirm: () => void
  onKeep: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-rose-50 p-3">
      <p className="text-sm font-bold">
        Retire to keep history. Permanently deleting removes this mistake, its notes and practice history. Its game stays. Any session containing it will end.
      </p>
      <LibraryButton onClick={onConfirm} disabled={disabled}>Confirm delete</LibraryButton>
      <LibraryButton onClick={onKeep} disabled={disabled}>Keep mistake</LibraryButton>
    </div>
  )
}

export function LabelSelect({
  name,
  value,
  onChange,
  options,
}: {
  name: string
  value: string
  onChange: (value: string) => void
  options: Record<string, string>
}) {
  return (
    <label className={caption}>
      {name}
      <select className={field} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Unclassified</option>
        {Object.entries(options).map(([code, label]) => (
          <option key={code} value={code}>
            {label}
          </option>
        ))}
      </select>
    </label>
  )
}

function FilterChoices({
  title,
  selected,
  options,
  allowBlank = false,
  onChange,
}: {
  title: string
  selected: string[]
  options: Record<string, string>
  allowBlank?: boolean
  onChange: (values: string[]) => void
}) {
  const choices = [...Object.entries(options), ...(allowBlank ? [['', 'Unclassified']] : [])]
  return (
    <details className="rounded-lg border border-stone-200 px-3 py-2">
      <summary className="cursor-pointer text-sm font-bold">
        {title} · {selected.length ? `${selected.length} selected` : 'Any'}
      </summary>
      <fieldset className="mt-2 space-y-1 text-sm">
        <legend className="sr-only">{title}</legend>
        {choices.map(([code, label]) => (
          <label key={code} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={selected.includes(code)}
              onChange={(event) =>
                onChange(event.target.checked ? [...selected, code] : selected.filter((item) => item !== code))
              }
            />
            {label}
          </label>
        ))}
      </fieldset>
    </details>
  )
}

export function LibraryFilters({
  filters,
  update,
  clear,
}: {
  filters: Filters
  update: (patch: Partial<Filters>) => void
  clear: () => void
}) {
  const preset = filters.period ?? 'any'
  const setPreset = (period: Filters['period']) => update({ period })
  const updateDates = (patch: Partial<Filters>) => {
    setPreset('custom')
    update(patch)
  }
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={caption}>
          Search by opponent, note, move, code or date
          <input
            type="search"
            maxLength={100}
            className={field}
            value={filters.search}
            onChange={(event) => update({ search: event.target.value })}
          />
        </label>
        <label className={caption}>
          Opponent
          <input
            type="search"
            maxLength={100}
            className={field}
            value={filters.opponent}
            onChange={(event) => update({ opponent: event.target.value })}
          />
        </label>
      </div>
      <div className="grid items-start gap-3 sm:grid-cols-3">
        <FilterChoices
          title="Mistake type"
          options={mistakeTypes}
          selected={filters.type}
          allowBlank
          onChange={(type) => update({ type })}
        />
        <FilterChoices
          title="Thinking error"
          options={thinkingErrors}
          selected={filters.thinking}
          allowBlank
          onChange={(thinking) => update({ thinking })}
        />
        <FilterChoices
          title="My color"
          options={colors}
          selected={filters.color}
          onChange={(color) => update({ color: color as Filters['color'] })}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={caption}>
          Played date
          <select
            className={field}
            value={preset}
            onChange={(event) => {
              const value = event.target.value
              setPreset(value as Filters['period'])
              if (value === 'any') update({ from: '', to: '', unknown: 'include' })
              else if (value !== 'custom')
                update({ ...monthRange(new Date(), value === 'last' ? -1 : 0), unknown: 'exclude' })
            }}
          >
            <option value="any">Any date</option>
            <option value="this">This month</option>
            <option value="last">Last calendar month</option>
            <option value="custom">Custom range</option>
          </select>
        </label>
        <label className={caption}>
          From
          <input
            type="date"
            className={field}
            value={filters.from}
            onChange={(event) => updateDates({ from: event.target.value, unknown: 'exclude' })}
          />
        </label>
        <label className={caption}>
          Through
          <input
            type="date"
            className={field}
            value={filters.to}
            onChange={(event) => updateDates({ to: event.target.value, unknown: 'exclude' })}
          />
        </label>
        <label className={caption}>
          Unknown dates
          <select
            className={field}
            value={filters.unknown}
            onChange={(event) => {
              const unknown = event.target.value as Filters['unknown']
              if (unknown === 'only' || unknown === 'include') {
                setPreset('any')
                update({ unknown, from: '', to: '' })
              } else update({ unknown })
            }}
          >
            <option value="include">Include unknown</option>
            <option value="exclude">Known dates only</option>
            <option value="only">Unknown dates only</option>
          </select>
        </label>
      </div>
      <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {showDailyReviews ? (<>
          <FilterChoices
            title="Review status"
            selected={filters.status ?? []}
            options={Object.fromEntries(statuses.map((x) => [x, x]))}
            onChange={(status) => update({ status })}
          />
          <FilterChoices
            title="Mastery"
            selected={filters.levels ?? []}
            options={Object.fromEntries(masteryLevels.map((x) => [x, x]))}
            onChange={(levels) => update({ levels })}
          />
        </>) : (
          <label className={caption}>
            <input type="checkbox" checked={filters.status?.includes('Retired') ?? false}
              onChange={e => update({ status: e.target.checked ? ['Retired'] : [] })} /> Retired positions only
          </label>
        )}
        <label className={caption}>
          Missed or revealed
          <select
            className={field}
            value={filters.failed ?? ''}
            onChange={(e) => update({ failed: e.target.value as Filters['failed'] })}
          >
            <option value="">Any</option>
            <option value="ever">Ever</option>
            <option value="last">Last encounter</option>
          </select>
        </label>
        <label className={caption}>
          Minimum failed encounters
          <input
            className={field}
            type="number"
            min="0"
            value={filters.minimum || ''}
            onChange={(e) => update({ minimum: Number(e.target.value) })}
          />
        </label>
        <label className={caption}>
          Last practiced from
          <input
            className={field}
            type="date"
            value={filters.practicedFrom ?? ''}
            onChange={(e) => update({ practicedFrom: e.target.value })}
          />
        </label>
        <label className={caption}>
          Last practiced through
          <input
            className={field}
            type="date"
            value={filters.practicedTo ?? ''}
            onChange={(e) => update({ practicedTo: e.target.value })}
          />
        </label>
        <label className={caption}>
          Days inactive (includes never)
          <input
            className={field}
            type="number"
            min="0"
            value={filters.inactive || ''}
            onChange={(e) => update({ inactive: Number(e.target.value) })}
          />
        </label>
        <label className={caption}>
          <input type="checkbox" checked={!!filters.never} onChange={(e) => update({ never: e.target.checked })} />{' '}
          Never practiced
        </label>
      </div>
      <LibraryButton
        onClick={() => {
          setPreset('any')
          clear()
        }}
      >
        Clear filters
      </LibraryButton>
    </div>
  )
}
