# ChessBadger

ChessBadger is a static Astro site with Sanity content management, hosted on Cloudflare Pages.

## Development

Use Node.js 22.23.1 (pinned in `.nvmrc`), then install from the lockfile and start the development server:

```bash
nvm use
npm ci
npm run db:migrate:local
npm run dev
```

- Site: <http://localhost:4321>
- Sanity Studio: <http://localhost:4321/admin>

## Cloudflare Pages

Configure the Git-connected Pages project with:

- Production branch: `main`
- Build command: `npm run build`
- Build output directory: `dist`
- Node version: read from `.nvmrc`

No Cloudflare adapter is required while the site remains statically generated. Pages Functions provide the shared practice API without changing the static page rendering.

## Commands

All commands are run from the root of the project:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `npm ci`                  | Clean-installs dependencies from the lockfile    |
| `npm run dev`             | Starts local dev server at `localhost:4321`      |
| `npm run check`           | Checks Astro, TypeScript, and component types    |
| `npm run build`           | Builds the production site to `./dist/`          |
| `npm run verify`          | Runs type checks and the production build        |
| `npm run preview`         | Previews the production build locally            |
| `npm run preview:pages`   | Builds and runs Pages Functions with local D1     |
| `npm run astro ...`       | Runs Astro CLI commands                          |
| `npm run astro -- --help` | Shows Astro CLI help                              |

## Player puzzle practice

Puzzle definitions and player-owned practice histories live in Cloudflare D1,
bound as `DB`. Players claim a unique name and a private passphrase; an HTTP-only signed-in session
selects which history the practice APIs read and write. There is no email or
automatic passphrase recovery. New passphrases require at least eight characters;
existing shorter PINs remain valid for sign-in. Failed logins and account claims are
rate-limited in D1. Sanity continues to manage editorial content.

Puzzle pages remain static: Astro reads the catalog from D1 at build time, so
definition changes require a rebuild. Attempts, player sessions, and public progress
summaries are handled at runtime by Pages Functions. `/players` and every
`/players/{name}` URL rewrite to the same no-index player shell, so adding players
does not add generated pages or player/puzzle combinations to the build.

```bash
npm run db:migrate:local
npm run preview:pages
```

`npm run dev` serves the Astro site but does not run Pages Functions; use
`preview:pages` to verify saving and loading progress.

The schema separates collections, ordered sections, puzzle definitions, and
individual attempts. Definition JSON preserves all existing puzzle variants.
`migrations/0002_seed_puzzles.sql` is the one-time import of the removed TypeScript
data files, not a runtime data source. Do not edit an applied migration; use a new
migration or a deliberate D1 content update for subsequent changes.

Use **Do Puzzles** to practice and each section's **Attempt details** disclosure to
review the signed-in player's attempt history. Player progress pages are viewable by
anyone who knows the URL, but they are excluded from the sitemap and carry a
`noindex` directive. Only the signed-in owner can add attempts or sign out that
session.

Each puzzle records active solving time with the attempt. Students can pause and
resume the timer, restart a puzzle, or view the answer; attempt details show the
elapsed time plus pause and restart counts. The timer pauses automatically when the
tab is hidden and, after five minutes without activity, asks whether to continue.

Each attempt retains its player ID, attempt ID, puzzle, move/result, timestamp,
active solving time, pause count, and restart count. Attempts are inserted
individually, avoiding the old KV read/modify/write race. All rows are retained;
each player's API/UI window shows their latest 1,000 attempts. Anonymous attempts
remain available in the current browser session but are not written to another
player's history. Board preferences are unchanged.

### Preview deployments

`env.preview` in `wrangler.jsonc` binds the isolated `chessbadger-preview` D1
database and supplies its non-secret build settings. Configure
`CLOUDFLARE_API_TOKEN` as an encrypted **Preview** environment variable in Pages,
using an account-scoped token with D1 Read permission. Do not put tokens in Git.

Apply preview schema changes explicitly before deploying code that needs them:

```bash
npx wrangler d1 migrations apply DB --env preview --remote
```

Preview history is separate from production. The initial preview database contains
the puzzle catalog and starts with no attempts; preview testing creates its own
results. Local development still uses the local Wrangler database.

### Production migration

The top-level configuration targets the production `chessbadger` D1 database;
`env.preview` targets the separate `chessbadger-preview` database. The initial
cutover follows this runbook; future deployments keep these bindings:

1. Confirm the production `DB` binding and `CLOUDFLARE_D1_DATABASE_ID` both
   reference `0a5b99d7-8e8b-4a14-bd9b-bf6674109855`. Keep preview on its
   separate database so preview writes cannot affect production history.
2. Apply the schema/catalog: `npx wrangler d1 migrations apply DB --remote`.
   Apply player migrations before deploying code that reads player sessions.
3. Export the old KV key without deleting it:

   ```bash
   npx wrangler kv key get practice:current --namespace-id=366c836507c14c47a4af5ea805fcd590 --remote > /tmp/chessbadger-practice.json
   node scripts/import-practice.mjs /tmp/chessbadger-practice.json /tmp/chessbadger-practice.sql
   npx wrangler d1 execute DB --remote --file=/tmp/chessbadger-practice.sql
   ```

   For a local rehearsal, use `--local` on the final command. The converter
   validates the entire export before writing SQL, preserves IDs/timestamps and
   optional legacy timing fields, and never overwrites an existing output file.
   The SQL skips already-imported IDs, making repeated imports safe. Unknown
   puzzle IDs fail the foreign-key check rather than silently dropping results.
4. Configure Pages **build environment** variables:
   `PUZZLES_D1_MODE=remote`, `CLOUDFLARE_ACCOUNT_ID`,
   `CLOUDFLARE_D1_DATABASE_ID`, and a secret `CLOUDFLARE_API_TOKEN` with D1 Read
   permission for the account. These are server/build-only, never `PUBLIC_*`.
   Remote builds fail on missing credentials or an empty catalog; they do not
   silently fall back to the seed. Local builds use the local Wrangler database.
5. Arrange a brief pause in puzzle practice for the cutover. Take a fresh KV export
   and import it immediately before deploying the new Pages build; confirm no old
   deployment can still receive writes before resuming practice. Keep the KV
   namespace/export for rollback. Do not delete the KV namespace during cutover.
6. After the intended owner claims a player name, assign any imported legacy rows
   once. Replace `mike` with the claimed normalized handle:

   ```sql
   UPDATE practice_attempts
   SET player_id = (SELECT id FROM players WHERE normalized_handle = 'mike')
   WHERE player_id IS NULL;
   ```

7. Verify the deployed puzzle routes, player claim/sign-in, player isolation,
   public progress view, and a saved attempt. Compare all imported attempt IDs and
   values against D1, not just row counts. The local test suite covers catalog
   loading, SQL import, player sessions, isolation, progress summaries, and APIs:

   ```bash
   npm test
   npm run check
   npm run build
   ```

Build reads use bounded catalog queries. Avoid concurrent catalog edits during a
build so the static output represents a consistent content revision.

## Private Mistake Library

Open **Mistake Library** next to **Do Puzzles**. Sign in with the existing player
name and PIN or passphrase. Select the original ChessBase Game Review
`-review.pgn` or legacy `-mistakes.pgn` files, review the positions, and confirm the
batch. Log decisions are selected by default. Practice decisions can be included
explicitly. Saved games and mistakes live in the player’s private D1 library.
Stockfish runs in the browser for automatic game analysis and interactive hints.
An unfinished practice session can be resumed for up to eight hours.

Test locally with Node 22.23.1 and npm 10.9.8:

```bash
npm ci
npm run db:migrate:local
npm test
npm run verify
npm run preview:pages
```

Use the URL printed by Wrangler. To exercise persistence, import
`tests/fixtures/chessbase-review-3.1.pgn`, reload, and practice the two logged
positions. Use a second local player account to check that the library is empty
and public progress includes only public puzzle attempts.

### Mistake log

Apply D1 migration 0098 after 0097 before deploying the new library. The default
**View Library** screen counts one mistake per move across all pages, including
retired positions. Games without mistakes and practice-only positions do not add rows. Existing logged entries default to
self-identified. Use **Edit** to change the source, category or optional comment.
Select a category count to filter the list. **Total mistakes** clears just that
category, keeping search, dates and other filters in place. Click the opponent or move to open the board.

For a full game, enter one move number per line with an optional comment
(e.g. `25 I missed a chance to win a pawn with Rxf2`). Choose **Add and analyze**
to check the moves and edit comments before saving. These mistakes remain
self-identified even when Stockfish supplies the practice answers.

During PGN preview, Stockfish checks each selected mistake with a known played
move against its first choice from the position before that move. This quick
browser check can differ from deeper analysis. Matching moves are automatically
excluded from the mistake log and practice. The import summary reports how many
matched. PGN answers stay intact and practice-only questions are exempt.
If checking stops, retry or continue with the remaining moves unchecked.

Search matches opponents, comments and moves. Date filters include both
endpoints. The coaching sheet
counts manual mistakes from fully reviewed eligible games. Engine-identified
entries can be flagged for discussion without changing those counts. Coaching CSV
exports include one row per mistake, with private comments only when selected.
Version 3 backups retain sources. Older files with multiple entries per move
keep the first classification and combine comments into a single note.
After deploying this version, apply 0099 to merge existing notes and remove
the obsolete view and column. Earlier Functions depend on both.
Use the updated app to restore new archives.

### Release 3 game analysis

Apply D1 migration 0100 after 0099 before deploying. Only new full games
imported from PGN get a pending list of plies already handled at import.
The first completed analysis adds **Engine-identified** entries only when
there is a concrete immediate consequence. The practice answer and note
identify a missed capture, an opponent's immediate winning capture, or
checkmate in one. Performance keeps the full engine grades.

New engine entries receive editable labels from the confirmed tactic.
Missed wins are own opportunities. A profitable capture of the same target
or the same mate already available if the player passed counts as an existing
threat. Otherwise it counts as a missed reply. When already in check, leave
that distinction unclassified. Captures without a legal recapture use the
free capture or hanging piece labels, other exchanges use the tactic labels,
and allowing mate uses king safety. Existing entries retain their labels.

For a material mistake or blunder, compare the original lines with two
deeper searches (310,000 nodes restricted to the original choices, then
610,000 nodes with a fresh best move). Two comparisons must agree on the
same opportunity or loss of at least a pawn. Only the player's move and
the opponent's reply count. Estimate direct recaptures on the same square
to avoid treating an exchange as free material. Later tactics do not count.
A separate 2,600,000 node search checks mate in one. A slower win or an
already unavoidable mate does not qualify.

Automatic logging preserves existing entries, manual comments, skipped moves
and practice-only questions. Reanalysis and backfill update statistics only.

The import summary reports self-identified entries immediately and updates
as background checks finish. Use **Performance → Manage analysis** to check
progress, resume paused analysis, retry failures, correct the analysis side
or adjust manual review coverage. Manual review defaults to unknown. The
site never assumes that automatic analysis counts as a full personal review.
Use **View moves** to inspect individual grades or log another move.

New games and migration backfill use the same owner/game key. A D1 trigger
registers every successful insert. Discovery examines up to three games per
request. A candidate needs a legal standard main line from the normal start,
at least two plies, a move by the confirmed side and game context. Context
can be Game Review v1, a source ID/link, or named players with a date, site
or finished result. An unfinished game can qualify. Very short exports with
convincing headers can still be samples. Use **Include** to exclude them.
Explicit computer player types, bot flags and specific computer event labels
skip new imports. Usernames never prove an opponent is human or a bot.
Training-only coverage, excluded games, variants, setups and fragments stay
out of rates. A verified full game can still absorb fragment practice entries.

Signed-in pages process new games before backfill. Keep a page awake.
Suspended or closed browsers cannot run Stockfish. One owner lease covers
up to four reviewed moves for 90 seconds, or five minutes during the first
import analysis to allow for deeper checks. After a crash allow that lease to
expire, then reopen the site. Check both pause switches and use **Retry
failed** after checking browser worker and WASM support. Interactive engine
work takes priority in the page. The previous valid run remains counted
during voluntary replacement. Changed main lines, starts and analysis sides
invalidate work. Conflicting source IDs still require resolution at import.
A compatible clock refresh keeps the original review PGN and decisions.
Outdated search profiles require **Reanalyze outdated**.

#### Scoring and clocks

Profile `sf19-lite-50k-1` uses stockfish@19.0.1, Stockfish 19 Lite WASM,
one thread, 16 MB hash and 50,000 nodes per search. Each search clears
state with ucinewgame and waits for readyok. The worker sends startpos and
the entire preceding UCI history, then searches unrestricted and, if needed,
restricts the same root to the played move. If the final bestmove changes on
a bound, a restricted search scores that choice too. Only exact scores with
matching legal lines are used. Depth and nodes describe the selected info
line and can be lower than the search budget. A 30-second command timeout
handles failures. Browser estimates are private and unverified. A local
arm64 Mac Studio running Chrome 159 took 49–61 ms across 12 warm searches
(four commands repeated three times with identical moves and scores).
This measures local throughput, not accuracy or iPad performance.

Policy v1 uses player-relative integer centipawns. Loss is max(0, best −
played). Inaccuracies start at 50, mistakes at 100 and blunders at 250.
Both lines at or above +800 or at or below −800 keep raw loss but count as
acceptable. A restricted score ahead by 50 or more is flagged. Mate scores
retain signed distances. Retaining mate for the same side is acceptable.
Allowing mate or missing mate and losing the advantage is a blunder. Other
missed mates are mistakes except a miss beyond three moves retaining at
least +800. Phase v1 uses the pre-move board. At most 20 non-pawn points
across both sides means endgame (3 for a minor piece, 5 for a rook, 9 for a
queen). Otherwise moves through 10 are opening and later moves middlegame.

Only one comparable complete run per eligible game enters rates, including
games with zero errors. Mistakes/game and blunders/game divide separate grade
totals by those games. Blunders/100 moves divides 100 times the blunders by
all scored player moves, including forced moves. Empty rates are unavailable.
Manual links use owner, game and one-based absolute ply. An absent link says
nothing about what the player noticed.

Clock v1 keeps both sides' mainline observations in milliseconds. Elapsed
time prefers emt, then integer tenths from an explicit Chess.com Site, then
differences between the same player's recorded clocks. Other timestamps
remain untrusted. For simple seconds or seconds+increment controls, treat
clk as post-increment. Elapsed = previous clock + increment − current clock.
Estimated clock = before − elapsed + increment. A recorded clock anchors
the next turn. Missing both elapsed and clock breaks the chain. Unsupported
controls retain observations without Fischer reconstruction. Differences
over 1.1 seconds beyond inherited uncertainty are flagged for rounding or
source conflict. Increment first moves are conservatively suspect. Nominal
estimates carry one increment of uncertainty until anchored. No automatic
first-move correction or claim about final resignation time is made.

Rushed means a non-forced decision after move 10, under 10 seconds spent,
with more than 300 seconds available beforehand. See `rushLimits` in
`src/lib/gameClock.ts`. Uncertain boundaries and suspect readings are omitted.
Estimates are opt-in. Rushed errors use all qualifying rushed decisions
as their denominator and do not imply causation. Timing never gates engine
rates. Recompute stored totals when changing thresholds.

### On-demand practice and recovery

**Browse mistakes** opens the searchable Mistake Library. Use **Practice**
to play one position or a filtered set whenever you like. The homepage
counts logged mistakes and their distinct games, excluding practice-only entries.

Daily review prompts, due dates and mastery indicators are hidden with
`showDailyReviews` in `src/lib/reviewSchedule.ts`. Practice history and the
underlying schedule continue to update and remain in backups.

Migration 0095 follows 0093 (private library) and 0094 (game analysis).
It adds fields and tables without rewriting games, grades or original PGNs.
Existing mistakes start new. Older unfinished sessions can resume within
their original eight hours in practice-only mode. No past attempt or time
is reconstructed from an old summary.

- Custom practice, individual positions and dashboard practice share a
  schedule. Only the first grade for each active position
  on a local calendar day updates its review date and streak. Repeated
  sessions still appear in history. Retired positions stay retired.
  Once Review game shows the answer, practicing that position anywhere
  leaves its schedule unchanged for the rest of your local day.
  Exploring variations never affects scheduling.
- Filter by game date and last practice separately. Select multiple values
  within a field for alternatives. Different fields narrow the matches.
  Relative months use your saved zone. Previously saved sets remain in backups.
- Open a position for its history and retirement controls.
  Expand an encounter for its attempts and hints. Retire to keep history.
  Permanent deletion removes that position's history and ends a session
  containing it. Active time saves on actions and about every 15 seconds.
  It pauses on hidden tabs, manual pause, inactivity for five minutes and
  the solution. A sudden disconnect can lose the last unsaved seconds.
- Rule 1 adds calendar days in the player's zone. If the first grade is a wrong
  legal move or a reveal, it resets the streak and sets tomorrow, even after a successful retry.
  A correct first move after two hints adds 2 days, after one adds 4. Both
  reset the streak. Unaided successes add 7, 21, 60, then 120 days each.
  A hint alone leaves the schedule unchanged. After the first grade, streaks
  0–1 are Learning, 2–3 Reinforcing, and 4+ Mastered.

#### Recovering the private library

Use **Back Up Library** regularly and keep the unencrypted JSON somewhere
secure outside your account. The generated date does not prove the file was
saved. Pause analysis and finish pending edits if the snapshot changes.

If you lose your PIN, claim a new name with a new PIN. Sign in, choose
**Restore Library**, select the file, and verify the destination name,
export date, record counts and warnings. Preview first. Confirm **Merge**
to copy your data. No old PIN is required. The original account stays
separate. Verify the queue, a game and its history before discarding any copy.

Merge matches portable IDs and compatible game identities plus absolute ply
and position. It keeps current edits, preferences, retirement, schedules and
an unfinished local session by default. A fresh empty account uses the file's
preferences. Choose the file for conflicting edits or schedules independently
before preview. Distinct attempts survive and shared events count once.
A newer completed engine run wins. Incompatible game identities or conflicting
live continuations may require a separate destination. Expired sessions
only contribute history. **Replace my Mistake Library** clears the destination's
private library including analysis and sets. Download the fresh safety copy,
acknowledge saving it, and type REPLACE. To undo, repeat Replace with that
safety file. Account credentials, public activity and other players stay outside
the operation.

The [tested example](tests/fixtures/library-v3.json) uses format
`ChessBadger-Mistake-Library`, version 3. UTF-8 JSON contains `created`
(UTC milliseconds), `counts`, named `data` collections, ordered `analysis`
chunks with timing and run data, and `checksum`. The outer SHA-256 covers
the compact JSON object in stored property order excluding the checksum.
Chunk checksums also cover each analysis payload. Checksums detect corruption.
They cannot authenticate an uploader. The server validates IDs, references,
board positions, moves, sets and analysis. The file omits account IDs, secrets
and worker leases. Use the original file without converting or reordering it.

The current implementation caps a file at 12 MiB and rejects oversized
snapshots without truncation. The browser uploads at most 240,000 UTF-16
units per part under the unchanged 1,600,000-byte request cap. Temporary
owner-scoped parts expire after one hour and are removed on subsequent
upload operations. A changed revision invalidates confirmation. D1 commits
the validated writes, count checks and generation change in a single batch.
After an interrupted confirmation reload to see what committed, then preview
again if necessary. Reload other tabs after recovery. Local Chrome and D1
verified a 2,093,755-byte fixture with 24 positions, eight games without
mistakes and 1,001 attempts. The 12 MiB cap is a guard, not a measured
production capacity. The browser and worker hold the file in memory. Worker
CPU, D1 query and batch limits can constrain larger or analysis-heavy restores.
Test representative backups on the preview binding before production.

### Performance dashboards (Release 3.1)

Open **Performance** beside Mistake Library. The two private reports are
`/performance/` and `/performance/training/`. Their static shells contain no
player data. Both are excluded from the sitemap. A signed-in, same-origin POST
to the existing private API loads reports. Opening the pages does not start
a Stockfish worker. Use **Manage analysis** to resume background processing,
retry a failed game or correct its side. The dashboard can set coverage for
future imports or selected games in a drill-down.

On Playing Performance, **Most Common Mistakes** lets you practice all
active positions in a category in random order. The shortcut saves attempts
as you go. Leaving it ends the set and keeps any existing resumable session
in place. **Review games** expands
the game list. Use **Practice** to test yourself on one position or
**Review game** to start just before the mistake. Step through the game,
compare moves, jump between mistakes or try a different line. Practice
inside game review stays local because the answer was already shown.

**Reading a report.** Choose a period, comparison and filters. A saved name
stores the criteria, including relative periods, for that dashboard. Saving
the same name updates the view. The last settings are remembered separately.
A field accepts alternatives, and different fields narrow the matches. Select
a headline number, chart point, bar or table value for paginated evidence.
Select **Review game** to open its board. **Practice These Positions** takes
unique saved positions across all pages and shuffles them for custom practice.
Retired entries require explicit inclusion.

- Default dates cover today and 29 prior days against the preceding 30 days.
  Game dates remain PGN calendar dates. Encounter completion or last activity
  uses the saved IANA zone. Inclusive custom intervals use equal prior lengths.
  Month comparisons use corresponding calendar months and cap elapsed days
  at month end. Both lengths appear in the report. Last-N selections use
  eligible, dated games after game filters, with time and game ID tie-breaks.
  Pending games keep their place. Undated games have a separate option.
  All-time totals include undated games, but dated trends do not.
- Changes use raw totals before rounding. Percentage differences use points.
  Relative change is omitted for zero baselines. A dash means unavailable.
  Small samples are descriptive. The trend compares each period in order.
  Rolling windows sum counts from 20 completed games before division.
  Shorter histories show individual observations. A missing observation breaks
  the line. Tables provide keyboard-accessible values and sample sizes.
- Engine measures use the single comparable 3.0 profile and policy. One
  current run counts per eligible game, including zero-error games. Errors
  are Mistakes plus Blunders. Per-100 rates include forced moves. Blunder-free
  games can contain mistakes. Opening clean counts exclude either error and
  first-error medians omit clean games. Win percentage uses known results.
  Recorded rating is a dated PGN observation. Site and speed define the pool.
  Estimated duration is base plus 40 increments, with speed boundaries at
  180, 600 and 3,600 seconds. A separate pool selector isolates mixed ratings.
  Strength uses opponent minus player Elo, with ±100 inclusive in the middle.
- Manual rates default to explicitly fully reviewed games, with pending and
  zero-log games retained. Select all eligible games to inspect incomplete
  coverage. Per-move denominators require reliable main-line totals.
  Game Review practice decisions are excluded. Other saved positions use
  current classifications, including retired positions. Links require the
  same owner, game and absolute ply. Phase and classification filters apply
  to move and position breakdowns, leaving whole-game measures intact.
- Clock comparisons require a non-forced move after move 10, usable elapsed
  time and over 300 seconds before moving even after uncertainty. Under 10
  seconds is rushed. Other qualifying decisions use the same criteria.
  Raw tags, usable values and estimates are separate. Bins include the lower
  boundary. The last available clock in losses is not a game-end timestamp.
- Training uses private encounters only. Count a session once per period and
  distinguish unique positions, encounters and legal attempts. A reveal wins
  over a previous miss. A retry solve stays one encounter. First-try accuracy
  divides unaided first-try solves by finalized solves, reveals and wrong-only
  abandonments. Hints can overlap these outcomes. Active and unattempted
  work is separate. Time totals use recorded active time. The median uses
  timed scored encounters. Category results use the labels captured during
  practice. Inventory and Today are live even for earlier reports.
- Apply migration 0096 after 0095. Its initial inventory is a baseline.
  It records later additions, classification changes, retirement and mastery
  changes, then shows the latest observed state in each month with changes.
  Earlier mastery is unavailable. Permanent deletion removes associated
  history. Version 3 backups now include performance_views and
  performance_history. Earlier v3 backups initialize a baseline on restore.
  Reports aggregate bounded owner-scoped projections, check the library
  revision and recompute selections before starting practice. A concurrent
  change can require refreshing the report.

### From Practice to Play (Release 3.2)

Use the existing private Performance tabs after importing a reviewed game.
There is no additional engine run or classification step. Report windows
use inclusive dates in the player's saved zone. Game dates come from the
PGN. The default comparison is the last 30 days against the previous 30.

- **Practice vs. Play** compares the two periods independently by mistake
  type or thinking error. The left measure uses unaided first tries divided
  by scored encounters as defined above, using the labels at practice time.
  Filters such as color and opening refer to the source game, whose date
  can be outside the window. The right measure counts current manual logs,
  including retired ones, per ten eligible fully reviewed human games.
  Zero-log games count. Practice-only decisions and engine-only findings
  do not. Select a number to inspect its records or open a game. Use
  Practice positions and confirm Practice These Positions to start a
  shuffled selection across all pages.
- A direction needs two non-overlapping calendar periods, each with
  10 full reviews, 10 scored category encounters and 5 distinct practiced
  positions. A gain of at least 5 percentage points or a decrease of at
  least one log per ten games counts as improvement on that measure.
  The opposite changes count as worse. Compare before rounding. Zero
  with a denominator is meaningful, a dash means unavailable. These
  descriptive thresholds are not significance or causation tests.
- **Focus for My Next Games** uses at least ten fully reviewed games and
  ranks classified pairs occurring in three or more distinct games by
  affected games, then example count, then code. Thinking errors alone
  are the fallback. A rushing observation requires at least 20 eligible
  decisions on each side, three rushed mistakes or blunders and a rate
  gap of at least five percentage points under the existing clock rules.
  The optional engine context uses comparable analyzed games only.
- **Retention** orders encounters by activity time and ID. Compute local
  calendar gaps from the last meaningful exposure (move, reveal or hint)
  before applying date or mode filters. Custom practice counts. First
  observations and same-day repeats are separate. Unknown covers missing
  baseline history. Prior mastery uses a recorded pre-schedule snapshot
  where available. More difficult positions may return more frequently.
- **Stubborn Positions** defaults to active positions with at least five
  lifetime scores and strictly below 50% unaided. Apply the thresholds
  before saving a named view. A retry or reveal after a miss counts as
  one failed encounter. A correct hinted first move is assisted. Open
  accuracy for history or Game & practice for the original position.

#### Preparing for a lesson

Use Discuss with coach on a saved position, a linked game analysis move,
a completed practice position or in the reports. Save a question of up
to 300 characters separately from private notes. Mark discussed, reopen
or clear the flag. Prepare for Coaching opens from either dashboard or
position detail. Its own window covers all game contexts for the last seven
calendar days by default. Use From and Through to choose an inclusive date range.
Older unresolved flags are optional and do not affect statistics.
Coverage and T1/T2/T3 counts use the selected period, with counts restricted
to full reviews. Suggestions take one example per game, prioritizing open
flags, then the leading pattern, then stubborn positions. Remove choices
and browse the remaining records to substitute examples.

Review the preview, optionally include answers and print on US Letter or
save a PDF. Long questions continue on a separate page. CSV can include
all matching dated manual entries (including partial reviews), open flags
or selected examples. The same eligible human-game exclusions apply.
Check the row count and ordered fields. Choose and reorder columns, toggle
headers and save the layout. Private notes are opt-in. Missing
values are blank. Only explicit external HTTP(S) game links without
credentials, fragments or query strings are included. CSV uses UTF-8,
quoted fields and a protective apostrophe for formula-like text.
No file is shared automatically. Keep backups and downloads private.

Apply additive migration 0097 after 0096. Version 3 backups include
coach_flags, coach_settings and the extra view settings. Earlier v3 files
are checked against their original checksum and counts. They supply no
coaching data. Merge remaps flags to the matching saved position and
honors conflict preferences. Replace requires the existing safety copy.
Reports are recalculated. Use a 3.2 reader for new archives.

#### Local verification and later rollout

Use the pinned versions and local gates above. For browser checks, use
Chrome and a fresh isolated directory for synthetic accounts. Run the preview
in one terminal and the tests in another.

```sh
npm run db:migrate:local -- --persist-to /tmp/chessbadger-qa
npm run preview:pages -- --port 8793 --ip 127.0.0.1 --persist-to /tmp/chessbadger-qa
# Second terminal
npm install --prefix /tmp/chessbadger-browser playwright-core@1.65.2
export NODE_PATH=/tmp/chessbadger-browser/node_modules
export CB_SCALE_FIXTURE=/tmp/chessbadger-qa/large.json
export CB_PERFORMANCE_FIXTURE=/tmp/chessbadger-qa/performance.json
export CB_SHOTS=/tmp/chessbadger-qa/screenshots
mkdir -p "$CB_SHOTS"
npm test
node tests/performance-pages.cjs
node tests/analysis-pages.cjs
node tests/import-check-pages.cjs
unset CB_SCALE_FIXTURE
node tests/daily-pages.cjs
```

The performance test restores a generated synthetic file with 108 games
and 1,295 encounters, then exercises a separate real Stockfish import.
The analysis test intentionally interrupts a worker. The daily test uses
two accounts. Run it separately with CB_SCALE_FIXTURE set to include a third account for the large recovery case. Use a fresh
database when repeating to avoid the local claim rate limit.

1. After preview approval, snapshot the separate preview database and verify
   the Pages preview binding is `chessbadger-preview`. Run
   `npx wrangler d1 migrations apply DB --env preview --remote` in numerical
   order through 0097. Push the reviewed commit using
   `git push origin HEAD:refs/heads/<preview-branch>` to a non-main Pages
   preview branch. Confirm the build publishes `dist` and Functions. Repeat
   synthetic account, recovery, both dashboards, analysis, mobile and public puzzle checks.
2. After separate production approval, verify the production binding and
   build variables. Take a recoverable database snapshot and record the last
   good Pages deployment. Run `npx wrangler d1 migrations apply DB --remote`
   and merge the reviewed revision into `main` for the Git-connected build.
   Smoke-test sign-in, import, on-demand practice, recovery and public puzzles.
3. For rollback restore the previous Pages deployment. Keep the additive
   database schema and private data. During rollback pause backup restores and retain a 3.2 archive because 3.1 cannot read the new collections. Reconcile intervening writes before
   considering recovery from a database snapshot.

## Learn more

See the [Astro documentation](https://docs.astro.build) and [Cloudflare Pages Astro guide](https://developers.cloudflare.com/pages/framework-guides/deploy-an-astro-site/).
