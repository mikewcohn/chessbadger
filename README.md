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

### Release 3 game analysis

Import the same original reviewed PGN and confirm once. Games with no questions
are saved without making a practice item. Use the existing color selector when
the file lacks a valid GRSide. The account name never determines color. Play
can resume immediately. Open **Game analysis** in the signed-in library to
check progress, correct the analysis side, mark a game as a bot or training only,
set a default manual coverage for future imports, or select games for a bulk
coverage change. Correcting the analysis side leaves saved exercises alone.
Manual coverage starts unknown. Future manual rates should require explicit
full review. Engine grades never create or edit exercises.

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
up to four reviewed moves for 90 seconds. After a crash allow that lease to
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

#### Recovery dependency and rollout

**Release blocker** — this checkout contains Release 1 through migration
0093. Release 2 history, scheduling, presets and portable restore are absent.
There is no second export UI. Before rollout, integrate
`functions/lib/analysisBackup.ts` with the single Release 2 backup.

1. Resolve migration numbering against the combined unapplied series. Keep
   applied migrations immutable. Add the v3 analysis section to the same
   consistent snapshot as the original games. Iterate `exportAnalysis(db,
   owner)` using the authenticated owner. Include all ordered chunks and
   their counts and checksums in the manifest. Never truncate to fit a limit.
2. In restore preview, stage games first. Supply `planAnalysisRestore` with
   the staged DB, destination owner, chunks and a complete old-to-new game
   ID map. Pass undefined for a legacy section. Show complete, partial,
   stale, outdated and move counts. Validate every chunk before commit.
3. Add the planned statements to the existing atomic restore operation.
   Merge preserves newer complete results. Replace must include settings
   in its staged reset and retain Release 2's safety snapshot and explicit
   confirmation. Verify rollback on injected failure, legacy snapshots,
   multi-chunk Merge twice and Replace with another account. Compare IDs,
   clocks, scores, links, notes, schedules, presets and history before approval.
4. Run the local gates above on fresh and upgraded databases. For the
   optional Chrome test, use an empty local persistence directory and a
   separate Playwright installation outside the project. It creates a local
   synthetic account and deliberately blocks a worker during the retry test.

   ```sh
   npm run db:migrate:local -- --persist-to /tmp/chessbadger-qa
   npm run preview:pages -- --port 8793 --persist-to /tmp/chessbadger-qa
   # In another terminal, with Google Chrome installed
   npm install --prefix /tmp/chessbadger-browser playwright-core@1.65.2
   NODE_PATH=/tmp/chessbadger-browser/node_modules node tests/analysis-pages.cjs
   ```

5. After approval, snapshot the isolated preview DB and verify its binding.
   Apply pending migrations with `npx wrangler d1 migrations apply DB --env
   preview --remote`, deploy the reviewed revision to preview, and repeat the
   two-owner, real-engine, mobile, privacy and recovery tests there.
6. Only after separate production approval, verify the production binding,
   take a fresh recoverable snapshot and record the last good Pages deployment.
   Apply `npx wrangler d1 migrations apply DB --remote`, publish the same
   reviewed revision, and smoke-test imports, analysis and practice. Roll
   back the Pages deployment if needed. Preserve additive tables and saved
   work. Reconcile any writes before considering a database recovery.

### Release 1 rollout

Preview and production use separate D1 databases. After rollout is approved:

1. Verify that Pages **Preview** uses the `chessbadger-preview` binding and build
   variables described above. Apply the forward migration with
   `npx wrangler d1 migrations apply DB --env preview --remote`.
2. Push the reviewed commit to a non-`main` branch enabled for Pages preview
   builds using `git push origin HEAD:refs/heads/<preview-branch>`. Let the
   Git-connected Pages project run `npm run build` and publish `dist` with Pages
   Functions. Run the two-account import and practice smoke test at the preview
   URL using synthetic PGNs.
3. After the preview passes and production rollout is approved, verify the
   production D1 binding and build variables, then run
   `npx wrangler d1 migrations apply DB --remote`. Merge that same reviewed
   revision into `main` to trigger the production Pages build.
4. Smoke-test sign-in, import, practice, and public puzzle progress on the
   production URL. For an application rollback, use the previous Pages deployment.
   Keep the additive D1 migration and any saved private data in place.

## Learn more

See the [Astro documentation](https://docs.astro.build) and [Cloudflare Pages Astro guide](https://developers.cloudflare.com/pages/framework-guides/deploy-an-astro-site/).
