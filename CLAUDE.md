# Running log

Self-hosted training log and planner for one runner. Specs, the task plan and ADRs are under
`docs/`; where the design spec's section 7 differs from sections 1-6, section 7 wins.

## Commands

- `npm run check`: `check:static` (lint, `prettier --check .`, typecheck, `research:check`), then
  every Vitest project. Must pass before every commit.
- `npm run test:unit` (every Vitest project except `sweep`) and `npm run test:sweep` (the `sweep`
  project: the long engine files) are the two halves of `npm test` that CI runs in separate jobs;
  both accept `-- --shard=1/2`.
- `npm run build`: Vite build into `dist/web`, server compiled into `dist/server`.
- `npm run test:e2e`: Playwright (chromium) against the production build, on a fresh SQLite file
  that the config's `webServer` creates and migrates. Run `npm run build` first.
- `npm run research:check` (offline corpus and citation check) and `npm run research:verify`
  (online, Crossref, by hand).
- `npm run plan:report`: report-only plan metrics, reference bands and a scorecard per plan over the
  matrix and the sweeps (`tests/reports/`, about 20 s; `-- --matrix-only` skips the sweeps). Not part
  of `check`; nothing outside `tests/` imports it (`harness-isolation.test.ts`). Run
  `npm run -s plan:report` by hand before and after a `PARAMS_VERSION` bump and paste the delta of the
  two outputs into the PR.
- `npm run grade:report`: report-only leave-one-run-out backtest of the personal grade curve (rule I13,
  `shared/engine/gradeCurve.ts`) against Minetti on synthetic runners (`tests/reports/`). Not part of
  `check`; display only, nothing in the plan or the predictions reads the curve.
- `npm run dev`, `npm run db:migrate`, `npm run format`, `npm run reset-password -- <email>`,
  `npm run delete-user -- <email> [--yes]` (dry run without `--yes`; install owner refused; see Accounts).
- `npm run backup` and `npm run restore -- <file>` (`scripts/`; the logic is in
  `server/services/backup.ts` and `restore.ts`). Copies go to `backups/` beside the database file.
  `db:migrate` and the Docker `CMD` run `backup --before-migrate` first, which copies only when a
  migration is pending and none is recorded as failed; the daily job (`runBackupJob`, 02:00)
  records a `backup` job run, and 30 s after start `runBackupCatchUp` makes one more when the newest
  backup (the later of the last ok `backup` run and the newest `app-*.db`) predates the latest 02:00
  slot (trigger `catchup`, never beside the daily copy). `GET /api/health/deep` (`deepHealth`,
  `server/routes/health.ts`) is the anonymous monitor probe: `SELECT 1`, the age of the newest backup
  against `MAX_BACKUP_AGE_HOURS` (26) and each job's last run, 503 when the database or the backup
  fails; coarse fields only. Both probes stay out of the request log. The two scripts import nothing that loads the generated Prisma client
  (they run before `prisma generate` on a fresh clone; the file location is in `server/dbPath.ts`,
  and `scriptImports.test.ts` walks their imports). The README section "Backup, restore and
  update" is the operator's guide.
- `npm run release -- <version>` (RI1, `scripts/release.ts`): the release identity. The version is
  `package.json`'s, read by `server/version.ts` (start-up line, `GET /api/health/deep`) and, through
  `web/versionDefine.ts`, by the page (Settings, About; the feedback note). The script checks a clean
  `main`, lists the commits and migrations since the last `v*` tag, writes a draft note to the
  gitignored `release-notes/` and prints `git tag` and `git push` for the owner; it runs neither.
- `npm run rehearse` (`scripts/rehearse.ts`, RD1): the restore drill's check. Opens `DATABASE_URL`
  (a restored scratch copy; refuses the default path without `--yes-live`) in its own process with no
  scheduler and no outside request, signs each account in with a minted cookie (`signSession`,
  `SESSION_SECRET`), GETs the main pages' reads and prints only account number, route, status and ms;
  exit 1 on a 5xx or a 401. It runs after `prisma generate` and imports `server/app.ts`, so
  `scriptImports.test.ts` (backup and restore only) does not cover it. The README section "Restore
  drill" is the operator's guide.
- `npm run icons`: renders the PNG icons in `web/public` from `icon.svg` with Playwright's chromium
  (no image library); commit the four PNGs it writes.
- `npx prettier --check .` is the formatting gate in CI; run `npm run format` to fix it.

## Gates

CI (`.github/workflows/ci.yml`) runs five jobs side by side, four with `npm ci`: `static` (the audit,
then `npm run check:static`), `unit` (`npm run test:unit` in two shards, `--shard=1/2` and `2/2`),
`sweeps` (`npm run test:sweep` in two shards) and `e2e` (in Microsoft's Playwright image, which carries
chromium and its system packages; `npm run build`, `npm run test:e2e`, and the Playwright report uploaded
on failure; the image tag in `ci.yml` must equal the installed Playwright, and a step fails when a bump
leaves it behind) and `docker` (`docker build .` through buildx with the GitHub Actions layer cache, no
push, no path filter). A sixth job, `ci`, fails unless the five succeeded; branch protection on `main` requires it
and CodeQL's `analyze` (not strict, no force push, not enforced for admins). The Docker image must still build (`docker build .`) after a change to dependencies, the
`Dockerfile`, a migration or how the web build is emitted (`web/sw/buildSw.ts`); its build runs
`prisma migrate deploy` as a smoke test, and the `docker` job now enforces the rule in CI.

## Structure

- `server/` Express 5 API (`routes/` thin, `services/` logic, `auth/`), `shared/` pure domain code
  used by server and web, `web/` React SPA (`pages/`, `components/`, `api/` hooks), `prisma/`
  SQLite schema and committed migrations.
- `shared/engine/` is the training engine: pure, deterministic, no I/O. `research/` is the paper
  corpus and `engine-rules.md`; the project skill `research-update` covers changing either.
- `web/pwa/` holds what the page keeps on the device (the outbox, the drafts) and the service worker
  registration. `web/sw/sw.js` is the worker: plain JavaScript, no import, no library;
  `web/sw/buildSw.ts` is the Vite plugin that writes it into `dist/web` with the build id and the list
  of files to keep.
- `tests/unit`, `tests/api`, `tests/web` (Vitest) and `tests/e2e` (Playwright).

## Providers

- Every data source is one module in `server/providers/<key>.ts`, registered in
  `server/providers/registry.ts` with its `ProviderInfo` (key, label, channels, wellness,
  `experimental`). A provider implements only the channels it declares: `pull`, `push`, `upload` or
  `publish`; `folder` has no module because the scheduler scans it. Adding a source means one module
  plus one registry entry (a source with a `publish` channel has a second module, below).
- `publish` is the one outbound channel (ADR 0008): a `PublishProvider` (the interface is in
  `server/providers/types.ts`) in a second module beside the provider's pull module, set as
  `publish` on the same registry entry (only intervals.icu, `server/providers/intervalsPublish.ts`),
  keeps the next 14 days of run sessions in the runner's calendar. It is off until the runner turns
  it on, never writes to the database and never goes through the experimental Garmin provider.
  `server/services/publish.ts` owns the `WristPublication` rows and the `DeliveryChannel` settings.
  `buildDeliverables` (`server/services/workouts.ts`) is the one builder of what goes out: the
  intervals.icu events, the FIT files and the calendar feed render the same `WorkoutPlan`. The
  calendar feed is not a provider (a route behind a hashed token on `DeliveryChannel`, no registry
  entry). The publisher is event-driven (ADR 0008, addendum 2026-11-18): `startScheduler` alone
  subscribes it to `onDataVersionChange`, `onForecastStored` and `wantPublish()` (a reconnect), runs
  5 s after the last event (at most 2 minutes after the first of a burst) and arms one wake after every
  run, whoever started it (`onPublisherRan`; `nextPublishWake`: pause end, retry, the 30-minute backstop for what intervals.icu cannot
  announce, local midnight). A script's write is seen only at the backstop. How a session stands on its way to the watch is read only through `readWristItems`
  (`server/services/wristItems.ts`), for the Plan page, the settings, Today's `watch` slot and the
  health note about tomorrow's run alike; `WRIST_CHANNEL` there is the one place the channel name
  is written.
- The Watched folder (`folder`, F1, decided 2026-11-09) is for the install owner only (`isInstallOwner`,
  `server/installOwner.ts`: the oldest user by `createdAt`, then `id`): for any other account the
  `/api/integrations/folder` routes answer 404, the integrations list omits `folder`, and
  `scanFolderIntegration` and `runFolderJob` skip the row and record nothing. The server reads one
  root, `/import`, through `Deps.folderRoot` (read at each call, default `FOLDER_ROOT`; tests point
  it at a temporary directory) and no environment variable; the card is a switch with no path, a
  row's stored `path` is ignored, and `resolveFolderRoot` gives one message
  (`sync.msg.folder-unreadable`) for every failure, on the route and in `lastError`. Archives are
  unpacked by fflate's streaming `Gunzip` and `Unzip` under `FOLDER_LIMITS` (unpacked bytes per
  file, ZIP entries, new files and bytes per scan and user, the last checked after each file); a
  browser upload is unpacked in the browser, so no upload route decompresses. The `gunzipSync` and
  `unzipSync` calls of the intervals.icu and Garmin providers are outside F1's caps.
- A provider returns `ParsedActivity` and `WellnessInput` values; it never writes to the database.
  `server/services/activityStore.ts` is the only writer of imported activities, and
  `server/services/sync.ts` drives pull providers.
- Strava stays on per-runner apps (ADR 0025, SC1); the runner's `strava` row holds their own client
  id and secret. Strava-sourced rows (`source = 'strava'`, `providerKey` `strava:<id>`) go only through
  `server/services/stravaRemoval.ts`, over `deleteActivities` (`activityStore.ts`, the one bulk delete: it
  releases duplicates and hands the plan session and logs to a surviving copy from another source):
  Disconnect (`revokeAccess`, `strava.ts`, then delete), a refused token (`ProviderAuthError`, a
  refused refresh or a 401; `run()` in `sync.ts` deletes at once through `removeStravaActivities`
  (`stravaPurge.ts`, which imports no sync code), clears the cursor and notes `config.refusedAt`,
  `shared/domain/stravaRemoval.ts`, kept by the connect form and cleared by the callback; a 5xx or a
  network error deletes nothing) and the daily `runStravaJob` (03:30: `reconcile` deletes what Strava
  no longer lists, after a complete listing only). Today's J10 note says Strava refused the
  connection and the runs were removed. No session or script that reads a live database may read Strava
  rows (API Policy 5.3). Not decided: the stored start point (Policy 5.7).
- Network access goes only through `ctx.fetch`, never a global `fetch` or an HTTP client of its own,
  so tests inject synthetic responses and no test touches the network.
- Open-Meteo stays outside the registry: the weather job (`refreshWeatherCaches`, every 10 minutes)
  fills `ForecastCache` and `ClimateCache`. No request handler waits on it except the forecast route
  on a never-filled cell (5 s, then 502), `ensureClimate` in plan generation and in
  `POST /api/plan/generate/preview` (both through `draftEnginePlan`) on a cell with
  nothing usable (8 s) and the place search (PL1, ADR 0024: `POST /api/places/search`, `searchPlaces`
  in `server/providers/openMeteo.ts` through `server/services/places.ts`; the geocoder, up to 5 s,
  then a 502 `places.unavailable`; it sends only the typed text and logs nothing that holds it).
  `GET /api/places/usual-start` makes no outside request and returns a rounded cell and counts,
  never a track. A profile write that changes the home place, a goal write that creates a
  goal or changes a `CLIMATE_FIELDS` value (`warmWeatherCaches`), a stale forecast read and
  `ensureClimate` on a stale cell start a background refresh. Every other read (engine input,
  predictions, zones, Today) uses the cache only, so a miss gives no forecast and no race heat,
  never a wait. `ForecastCache` is not state: a change key that depends on the forecast adds
  `forecastStamp(prisma, userId)`. The fetch is `Deps.fetch`, read at each call (the global `fetch`
  when unset); tests inject one through the API helpers' `ctx.fetch` and never stub the global, and
  settle a background refresh with `settleWeatherCache`.
- Work follows events (ADR 0026): a derived column is filled where its inputs are written (import, the
  edit route); a backfill for rows that predate a column or a version is a start pass, run once by
  `startScheduler` 30 s after start through `once('start-passes', ...)`, never awaited before `listen`.
  `runStartPass` (`server/services/startPass.ts`) drains each user in the backfill's 20-row batches with
  a `setImmediate` between them, stops on a batch that wrote nothing or on `stopped()`, records one
  `catchup` run per user through `recordJob` (`syncLog.ts`; an idle one is skipped) and logs one line of
  counts. A new timer is for time (a clock, a week) or an outside system that cannot notify.
- The weekly update's catch-up (ADR 0007, 0026) is `once('replan-catchup', ...)`: `runReplanJob(deps,
{ catchUp: true })` 30 s after start, which covers a restart after Monday 03:00. It returns
  `{ failed }`; `armWeeklyRetry` (`startScheduler`) keeps one pending `setTimeout` of `WEEKLY_RETRY_MS`
  (6 h), armed only when runners failed or the job rejected before the per-user catch, re-armed by a
  retry that fails again, cleared by `stop()`. A weekday slot (`dueRunners`, only `REPLAN_SLOT`) is due
  for the whole local week through `weekSlotStart`, so a host suspended through Monday or a zone jump
  still runs it; `weekAlreadyUpdated` is the backstop against a second update. `catchUpWeekFor`
  (`scheduler.ts`) runs the catch-up for one runner after a plan restore and a goal-date change, the two
  owner writes that can make a week owed; it is best effort and does not arm the retry.
- Terrain bins (D2-2): `Activity.terrainBins` (JSON text, `TerrainBins` in `shared/types.ts`) holds a
  run's or race's moving seconds, metres and walking seconds by grade band, and `flatCv`, from the
  stored 10 s stream (distance and altitude, no heart rate). `computeTerrainBins`
  (`shared/importers/files/terrainBins.ts`) is the one function; `storeParsed` writes it at import, by the
  row's stored type (an update never writes `type`), and `PUT /api/activities/:id` fills it through
  `refreshDerivedAfterEdit` (`server/services/derivedColumns.ts`) when the type or sub-type changes. A
  start pass 30 s after each start (`backfillTerrainBins`, `server/services/terrainBackfill.ts`) fills
  runs imported before the column and recomputes bins of another shape (`terrainShapePrefix`: version,
  window, edges, `c9.walkingFloorMps`), 20 per transaction, idempotent, recording a `terrain` job run
  (trigger `catchup`; `partial` when a stored stream is unreadable) only when it did something, or on a user's first run or after a non-ok one. No timer.
  Null means not computed; a run with nothing to read (no altitude,
  or under 2 m of it) stores all-zero bins. The list read omits the column.
- Strength pairing: an app-logged strength session (`isAppLoggedStrength`, `shared/domain/duplicates.ts`:
  `manual`, no start instant) holds the plan's minutes, so `matchStrength` pairs it with a device session
  on the same date whatever the durations, and an edit of its duration neither resets nor rematches. The
  pairing itself runs on save (`createManualActivity`), on import (`storeParsed`, the file import route),
  on edit (`rematchDuplicates`) and on the delete of an original (`repairAfterDelete`), whichever copy
  arrives second. There is no job: one start pass
  (`pairLoggedStrengthAtStart` in `server/index.ts`, over `pairLoggedStrength` in
  `server/services/duplicates.ts`) offers the pairing to app logs saved before the rule, running
  `markDuplicates` over manual strength activities with no start that hold a strength log and have status
  `none`; it never selects a `possible`, `confirmed` or `dismissed` row or a run. It records no job run,
  logs one line with the count when it flags something, and a failure logs a warning and never blocks start.
- Manual merge (MM1): "Same session as…" on the activity page, `POST /api/activities/:id/merge` with
  `{ withId }` (`mergeActivities`, `server/services/manualMerge.ts`; candidates from
  `GET /:id/merge-candidates`). The pair is a run or race with a run or race, or a strength session with a
  strength session, dated within a day (`mergeRefusal`, `shared/domain/manualMerge.ts`); a refusal is a 409,
  also when both entries hold a strength log or both a fuel log. `pickDuplicate` picks the record; the copy
  becomes `confirmed` with `Activity.mergedByHand` set, and `moveConfirmedLogs` and `carryRunnersData` hand
  over what hangs on it, in one transaction that re-reads both rows. `mergedByHand` marks a pair the rule
  never matched: `releaseStaleConfirmed` skips it, and an edit of the copy keeps it unless the kind or the
  one-day window breaks (`handMergeSurvivesEdit`). Every write of another verdict clears the flag, and
  Separate is `POST /:id/duplicate` with `dismissed`, which the pass then leaves alone. Logs that moved are
  not moved back: nothing records where a log came from. Deleting the original releases every copy,
  hand-made ones too (`releaseDuplicatesOf`), and `repairAfterDelete` then offers each released copy to
  the rule as an ordinary row.
- Trail and road (M1d): the runner's one OpenStreetMap download. `POST /api/map-area`
  (`server/routes/mapArea.ts`, `server/services/mapArea.ts`) sends Overpass (`ctx`-style, through
  `Deps.fetch`) only the box from `mapAreaBox` (`shared/domain/mapArea.ts`: the stored tracks' centres, the
  95 % nearest their median, cut to about 40 x 40 km); no run or route is sent, and one download runs at a
  time per runner. The answer is stored as `MapWay` rows (a class from `classifyWay`,
  `shared/domain/surface.ts`, and a 3 m simplified polyline) plus one `MapArea` row, both non-state. The
  shares are computed by `queueSurfaceFill` (`server/services/surfaceFill.ts`, ADR 0026), fire and forget,
  one drain per user at a time (a call during a drain makes it go round once more), called after a download,
  after `storeParsed` or the track backfill wrote a track, and after a type edit (`refreshDerivedAfterEdit`),
  plus a start pass after each start that applies a `SURFACE_VERSION` bump; no timer. A drain calls
  `backfillSurfaceBins` (20 runs per call, the way index built once per drain) and records one `surface`
  run (trigger `event`), nothing for a runner without an area. It matches each stored
  track to the nearest way within 25 m (`shared/domain/surfaceMatch.ts`) and writes `Activity.surfaceBins`
  with `updatedAt` held; null means not computed, or the run has no track or lies outside the area (such a
  run is never selected). A download or a removal clears every run's bins; a change to the matcher raises
  `SURFACE_VERSION`, a change to the classes `SURFACE_CLASS_VERSION` (the stored classes then need a new
  download). The export keeps the area and the bins, not the ways (ODbL data, re-downloadable). Words are
  `shared/copy/surface.ts`; the credit "Map data © OpenStreetMap contributors" shows with the block and the
  run's line. Nothing in `shared/engine` reads the shares.
- Secrets (API keys, client secrets, tokens) are encrypted and decrypted only through
  `server/crypto.ts`, stored in `Integration.secret`, and never logged or returned by the API.
  Refreshed tokens are saved through `ctx.saveSecret`. No new environment variables.
- The full-data export (`POST /api/export/token`, then `GET /api/export?token=`; `routes/export.ts`,
  `services/exportArchive.ts`, `services/zipWriter.ts`) streams one ZIP of the signed-in runner's rows.
  A model holding a secret (`User`, `Integration`, `DeliveryChannel`) is read only through an
  allowlist `select`; every Prisma model must be in an export table or in `EXCLUDED_MODELS` with a
  reason (a test fails on a model in neither or both). A table is paged by key (`id > last`), never by
  cursor row. The token is single-use, bound to the runner, held hashed in memory for a minute, and
  never logged; one export runs per runner. A plain ZIP, so at most 65,535 files and 4 GiB: refused up
  front. A new table goes into `exportTables` (its README text comes from the same entry).
- `listWellness` never returns a short list as complete: when it stops early (a spent request
  budget) it throws `WellnessTruncated` with the days it read; the sync stores them and records a
  `paused` run, never `ok`.
- Files are parsed through `ctx.parseFile`, not by importing the parsers directly. Fixtures are
  synthetic; FIT test files are built with `tests/fixtures/fit/buildFit.ts`.

## Conventions

- Relative imports carry the `.ts` or `.tsx` extension. No path aliases.
- Import `PrismaClient` and the row types from `server/db.ts`, not from `@prisma/client` or
  `generated/`.
- Distance in metres, duration in seconds, plan targets in minutes, dates as `YYYY-MM-DD`
  strings in the runner's local day, weeks start Monday (ADR 0003).
- Request order (`server/app.ts`, phase 3a design 4.8): authentication comes before any body or
  query parsing. The only JSON parsers ahead of `requireAuth` are the 16 KB parser on `/api/setup`
  and `/api/auth` and the one a token-checked router starts after it has verified its token
  (`/api/ingest/:provider`, 16 MB; the calendar feed `GET /api/calendar/:token/plan.ics` takes no
  body). Every other parser is mounted below `requireAuth`, and a new route that takes a large body
  gets its parser there, so an anonymous request is a 401 before any byte is read. Tests that send
  a large body to a route that answers early use a plain `http.request`, as `bodyParsers.test.ts`
  does (supertest sends `Connection: close` and reports `EPIPE`).
- Rate limits (`server/auth/rateLimit.ts`; `trust proxy` stays unset, so behind a proxy every request
  has the proxy's address and only the loose budgets are keyed by address): sign-in and setup count
  failures only, 10 per lower-cased email (read from the already-parsed 16 KB body) then 100 per
  address (behind a proxy one budget for all runners, a backstop only; the account limiter runs
  first so its refusals never spend it), and a success resets the account; the API has `createAddressLimiter` (10x the user
  budget) ahead of authentication and `createUserLimiter` (1000 per 15 minutes in production, keyed
  on `req.userId`) right below `requireAuth`; the calendar feed counts refusals per token hash (10)
  and per address (100); `PUT /api/auth/password` counts refusals per user id (5, `createPasswordChangeLimiter`,
  below `requireAuth`). A new limiter keys on the narrowest identity it has at that point of the
  request order.
- Error boundaries (E1): `ErrorBoundary` (`web/components/ErrorBoundary.tsx`) wraps the app (`App`) and
  each routed page (`PageBoundary` in `Layout`, so the tabs stay); `ChunkBoundary` keeps a failed chunk
  load and rethrows any other error to them, a sheet's included. A caught error goes to the console with
  its component stack and once to `POST /api/client-errors` (`web/pwa/clientErrors.ts`: keepalive, no
  retry, never the outbox, dropped offline). The route (`server/routes/clientErrors.ts`) sits below
  `requireAuth` with its own 16 KB parser and 5 reports per minute per user, logs one `client error`
  warn with the body's six fields and stores nothing.
  Errors outside rendering (handlers, timers, rejected promises) arrive through the `window` `error` and
  `unhandledrejection` listeners (`installWindowErrorReporting`, `web/pwa/windowErrors.ts`, installed in
  `web/main.tsx` in a production build only) into the same `reportClientError`; they skip a
  `ChunkLoadError`, a failed dynamic import, "Script error." with no stack and browser-extension scripts.
  Settings "Send feedback" (`FeedbackBlock`, words in `shared/copy/feedback.ts`) copies a plain-text note
  (previous page path, build id, time, user agent, plan id and last revision time when the query cache
  holds them) and sends nothing; the client keeps no request id, so none is in it.
- Server errors are thrown as `HttpError` (`server/errors.ts`) and reach the client as
  `{ error: { code, message, details? } }`. Zod parses every body and query.
- Server data hooks live in `web/api/<resource>.ts`; pages only consume them. Domain rules go in
  `shared/` as pure functions with unit tests.
- Every number in `shared/engine/` is a `Param` from `shared/engine/params/`, with a grade, a rule
  id and cited paper ids that exist in `research/papers/`. A grade D value carries a note that
  says it is a default. A language model never chooses a session (ADR 0005).
- Method presets (ADR 0017, rules P1 to P4): `options.method` (`PresetId`, absent means `default`)
  overrides only the four values of `PRESET_OVERRIDES` (`shared/engine/params/p-methods.ts`): the
  run-day cap, the long-run share, the build length and the table of quality kinds. The readers never
  read those Params directly: `resolveMethod` (`shared/engine/methods.ts`) says which preset applies
  (goal class, persistent holds, novice, a plan with no base week; the transient holds do not hold
  one) and `effective(method, id)` gives the value, as `tidFor` takes `polarized`. A test scans for a
  direct read. The default is today's plan byte for byte (the oracle). A preset that applies is held
  week by week to the default plan of the same input (`WeekLimit`, `generate` in
  `shared/engine/index.ts`), so it never plans more. A new overridable value needs an id, a reader, a
  bound in `methods.test.ts` and a grade D Param under its rule. A week drawn under a preset carries
  the flag `shape-<preset>` (`shared/engine/shape.ts`; the plan's own shape and a start programme's
  weeks carry none), and a re-plan whose shape in effect differs from the stored current week's draws
  that week again under the shape it has (`replan` in `index.ts`, `heldWeek`), except that a persistent
  hold that starts applies at once: the resolver cannot draw a shape it reads as the default (ADR 0017,
  addendum). The change of the preset in place has two writers: `PUT /api/plan/method`
  (`commitMethod`, reason `method-change`) and a rebuild from today (`POST /api/plan/rebuild`, below),
  which stores the same option and draws the same weeks.
- Entered races (rules K6 and H12, SR1, owner decision D6, 2026-11-14): a goal with priority B or C, status
  `target` and a distance, dated before the goal race, is a race the plan is drawn around, never one it
  suggests. `enteredRacesFor` (`server/services/engineInput.ts`) puts them on `EngineInput.races`;
  `applyEnteredRaces` (`shared/engine/enteredRaces.ts`) runs over the placed sessions in `generate`: the race
  session, the K6 easing by priority and, from marathon distance, the H12 window, only ever cutting (a week
  holds no more running than the plan without the race). A race in the goal's taper stays with no easing; an
  A goal other than the plan's own is not read. A goal write that touches one re-plans through
  `replanAfterGoalWrite` (`server/services/enteredRaces.ts`, reason `races-changed`); a failed re-plan is
  logged and the weekly update draws it again. Words are `shared/copy/enteredRaces.ts` and `raceChangeSummary`.
- Heat days (rule I8, HT1): `isHeatExposure` (`shared/engine/heat.ts`) is the one predicate for what
  counts toward the heat block: a run at `acclim.exposureTempC`, a run marked `warm-room`
  (`Activity.heatExposure`, a run indoors at that temperature), or a `passive` hot bath or sauna after
  an easy run (rated RPE 4 or less, or filling a planned easy or recovery session). Extra clothing in
  mild weather is not counted (stevens-2018). The mark is set only through the rating write; a day counts once. `suggestsHeatDays`
  (the same file) is the one test for Today's `heat.heatDays` and the Explain facts: an option with
  safety lines (`shared/copy/heatDays.ts`), never a target or a count of missing days.
- The own easy ceiling (EC1, rules C4, C8, owner decision D4 2026-11-14) is an offer in both directions, never
  applied silently: `ownCeilingProposal` (`shared/engine/ownCeiling.ts`) reads the A8 line of cool runs that
  pass B2 at the first-threshold pace and `listZoneProposals` lists it beside the other zone proposals (the same
  accept and decline routes and revision kind). A higher ceiling clears a stricter bar than a lower one (G6, the
  `c8.ownLt1*` Params). Accepting writes `AthleteProfile.ownLt1Hr`, which `buildZones` reads ahead of the other
  anchors of that boundary (source `own-line`); the watch, H11 and My paces follow through the zones. The profile
  route clears it when the maximum or threshold heart rate changes. No observed maximum is proposed (C8).
- First hot days (rule J5, HH1, owner decision D7 2026-11-14): `firstHotDays` (`shared/engine/heat.ts`) is the one
  test; `weeklyDecision` reads it for the coming week from `input.forecast` (the cached forecast, never fetched:
  `computeReplan`, `weeklyDecisions` and Explain gather it, and Explain's memo names carry `forecastStamp`) or,
  with no forecast for that week, the recent runs. It holds a loading week of the build only (never taper, race,
  recovery, post-race or a start programme), at the last loading week's minutes, with the long run kept
  (`heatHeld` in `ReplanOptions`, `heatHoldWeek`) and no session trimmed; the week carries `heat-hold`.
- A short week counts as the recovery week (rules E3, G-6, J7, owner decision 2026-11-15): `breakWeekOf`
  (`shared/engine/breakWeek.ts`) is the one predicate, read by `weeklyDecision` only (a finished loading week
  of the stored plan, run at or under `e3.breakWeekMaxShare` of its target, over zero minutes, no window over
  it, no signal but a short night or a mild pain, and a loading or recovery week of the build after it). The decision then carries `breakRepeat` and caps the week
  after it at the J7 share of the planned week, and `computeReplan` hands it to the engine as
  `EngineInput.breakWeek`: `planWeeks` draws that week as a loading week (flag `break-repeat`), `replanAnchor`
  starts from the planned figure, and `keepCadenceAcrossReplan` counts the loading weeks from it, so later
  re-plans read the flag in the stored plan. `breakPartWeeks` (same file) is the one reader of the
  stored flag: it lists the short week (the input's, and the week before each stored `break-repeat`
  week) as a part week for the ramp contexts, the guards and the checklist. Nothing else reads the
  predicate or sets the flag.
- A window under 7 days does not step the weeks after it down (rule J9, owner decision 2026-11-20): `shortWindowWeeks`
  (`shared/engine/disruption.ts`) lists the weeks a window took days from that no hold of `j7.tier1Days` or more
  reaches, `windowFreeWeeks` (`shared/engine/limits.ts`) gives the weeks already run at the minutes they held without
  the window (the stored `window-free-<n>` flag, `windowFreeMinutes`, at no more than the minutes run plus the minutes
  the window took), and `generate` enters each short-window week in the ramp's volumes at that figure and writes the
  flag on it (`baselineMin` for the guards, `countedWeeks` for the week in progress). The week's own sessions and target
  stay the window's cut; no minute is added back. Nothing else reads the flag. Known limit: a window of 3 days or
  more whose days are all past when it is reported still leaves the next weeks below the plan without it
  (`short-window-later-weeks-sweep.test.ts` pins the figures).
- A re-plan after the Monday keeps the later weeks (rule G-2, task MW1, owner decision 2026-11-20): `countedWeeks`
  (`shared/engine/limits.ts`) is the one reader of the week in progress as a ramp baseline, at the figure of the plan
  being replaced when the runner is on track and no window touches it (`RampContext.counted`, taken by `rampLimits`
  as the greater of the baseline with and without it, so it only lifts one; read by the macrocycle, the placement,
  the guards and the checklist's `draftRamp`). `generate` holds every later week to the greater of the plan being
  replaced and the plan drawn with `options.countKept` false (`keptLimits`: both the target and the placed minutes), so
  counting gives back lost ground and never raises a week. `countKept` is set by that pass alone. `remainingOfWeek`
  keeps the due days of a counted week (`keepDays`); a week that does not count keeps them only when it is drawn with
  no day left. A counted week keeps the replaced plan's days unless that places a non-long quality session the
  uncounted draw does not, in which case `generate` draws again with `options.keepDays` false, set by that redraw
  alone; and a counted draw that places any later week below the uncounted draw is drawn again with `countKept` false.
- My paces (ADR 0020, rule C9) is derived on read and stored nowhere: `myPaces` and `eventRow`
  (`shared/engine/myPaces.ts`) over the snapshot and `hrModelOf`, the memo `paces.view` behind
  `GET /api/paces`, and the zones shown through `ZoneSummary`, the one rendering the Profile shares. A
  figure on it is a range and a sketch; a new number is a Param under C9.
- What the plan can see (rule T2, task PS1) is derived on read and stored nowhere: `planInputs`
  (`shared/domain/planInputs.ts`) over the snapshot, the memo `plan-inputs.view` behind
  `GET /api/plan-inputs` (`server/routes/planInputs.ts`, `server/services/planInputs.ts`), and the page
  `/plan-inputs` (Profile, More). It counts what the engine reads through the engine's own selections
  (`baselineReadings`, `sleepNightsRecorded`, `hrModelSample`, `hrQualityPasses`) and adds no number; the
  one read outside the snapshot is the ids of the stored streams. It feeds nothing back, and a new count
  is a read of an engine reader, never a second window of its own. Words: `shared/copy/planInputs.ts`.
- Heart-rate quality (rule B2, batch HQ1, ADR 0019 addendum): `Activity.hrQuality` (JSON `HrQuality`) is
  written by `storeParsed` (`computeHrQuality`, `shared/importers/files/hrQuality.ts`; by the row's stored
  type), by `refreshDerivedAfterEdit` on a type or sub-type edit (before the execution pass, which reads
  it) and by a start pass 30 s after each start (`backfillHrQuality`, newest runs first), which also
  computes again a summary of another `v` or `th` (the eight data-preparation thresholds;
  `HR_QUALITY_STAMP` is the stored prefix). No timer. It stores
  counts only; whether a run passes is read by `hrQualityPasses` (`shared/engine/hrQuality.ts`): at least
  `hrModel.minDurationMin` of moving time, and an external-sensor source (FIT `device_info`, `hrSource.ts`) or at
  least `b2.qMinCleanShare` clean. Only the Trends panels read it, through `HrFitOptions.hilly` and
  `longRunReadings`; `fitHrModel`, My paces, the zones, A7 and C9 stay flat-only. A new check or threshold
  is a `b2.q` Param, a `HR_QUALITY_VERSION` bump when its meaning changes, and a Params version.
- No hand-drawn illustrations (visual design, section 18; the Illustrations switch of #665 was retired 2026-11-09). A
  picture is drawn from the runner's data (course silhouette and profile, route map, route glyphs) or not at
  all; an empty state is type, with an optional `preview` (`EmptyPreview`, `EmptyAxis`). A test scans `web/`.
- Raise to match (rule E7, owner decision 2026-11-09) is an offer, never automatic: `raiseToMatchCheck`
  and `firstRise` (`shared/engine/raise.ts`) decide whether the weekly review asks and what it shows,
  `loadRaiseOffer` (`server/services/raiseOffer.ts`) takes the figures from a `computeReplan` with
  `raise: true` that writes nothing, and only `POST /api/plan/raise` (`commitRaise`, reason
  `raise-to-match`) applies it, through `applyReplan`, with `EngineInput.raiseToLevel` lifting the
  start of the loading sequence inside the usual step cap and holds. Not now is
  `WeeklyReview.raiseAnswer` on the finished week, so it holds across devices. No scheduler or weekly
  re-plan sets `raise`.
- Health notice (FS1, beta checklist item 16): `POST /api/plan/generate` answers 409 (`details.code`
  `plan-notice-required`, or `under-age`) until `User.planNoticeVersion` holds `PLAN_NOTICE_VERSION`
  (`shared/domain/planNotice.ts`) and the profile birth year does not make the runner under 18
  (`ageStanding`: no year or an age of exactly 18 asks for "I am 18 or older"). The gate shuts the
  first plan only (`loadPlanNotice` in `server/services/planNotice.ts`: no `Plan` row of any status), so
  an account with a plan is never blocked and sees the notice once on the Profile. The PAR-Q+ is
  linked, never reproduced, paraphrased or asked in the app (its licence allows the whole form
  without change); words are `shared/copy/planNotice.ts`. A change in the meaning of the words raises
  the version. Test helpers confirm the notice by default (`seedUser`, `signedInApi`); pass
  `planNotice: false` for an account that has not.
- Targets are a sketch, not minimums: no red, no "behind" or "missed" copy, no streaks or badges.
- UI changes follow the design rules in `docs/superpowers/specs/2026-10-21-visual-design.md` (sections 8 to
  19; the colour pairs are tested in `tests/unit/shared/tokensContrast.test.ts`). Each visual change lands as
  its own PR so it can be reverted alone.
- npm only. Strict TypeScript. Prettier formats, ESLint 9 flat config lints.
- Accounts (B1): the owner adds one with `npm run create-user` (`createUser`, `server/auth/createUser.ts`:
  a generated temporary password printed once to stdout, `mustChangePassword` set, units and zone either
  given or left to the browser through `unitsFromBrowser` and `zoneFromBrowser`, applied once by
  `POST /api/settings/browser-defaults`). Sessions are signed cookies with no server-side record, so ending
  every session is `User.sessionVersion`: the cookie carries it (none reads as 0), `requireAuth` refuses any other value, and
  `PUT /api/auth/password` and `setPasswordByEmail` set it. `ALLOW_REGISTRATION` stays the only way to open
  sign-up. The owner removes one with `npm run delete-user` (`deleteUser`, `server/auth/deleteUser.ts`):
  one `user.delete` in a transaction, every table cascading from `User` (a new model holding a runner's
  rows takes `onDelete: Cascade` and an entry in `OWNED` there, or in `UNOWNED_MODELS` with a reason; a test
  compares both lists with the schema), the install owner refused, and the daily and `pre-migrate` backups
  keep the rows until they age out. The deleted user's cookie gets 401 because `requireAuth` finds no user.
- Env vars are exactly `DATABASE_URL`, `SESSION_SECRET`, `PORT`, `NODE_ENV`, `ALLOW_REGISTRATION`
  and `LOG_LEVEL` (plus `TZ` as an OS setting in Docker).
- Migrations under `prisma/migrations` are committed; never ignore them.
- A runner's day (D10, ADR 0022) is the date in `runnerZone(AthleteProfile.timezone)` (`server/runnerDay.ts`):
  the stored zone as stored, the server's zone for the stored `UTC`, no row or an unknown zone (logged
  once). A request reads `req.runnerDay` (`{ tz, today, now }`, set in `requireAuth`); a job reads
  `runnerDays`; a service takes `today` from its caller and never resolves it. Nothing under `server/`
  reads the process zone except the backup slot, the log clock and the named UTC windows. The Smashrun
  offset (`req.runnerDay.tz`), the browser's Apple export (`me.tz`), the forecast wall clock, the map
  area's `tz` and the calendar's `X-WR-TIMEZONE` read `runnerZone` too (step 6);
  `tests/unit/server/noProcessZone.test.ts` scans for `todayIso`, local-clock getters and
  `toISOString().slice(0, 10)`, and its allowlists only shrink. The backup stays on the server clock.
  Imports date an offset-less time in the stored zone, `UTC` literally, never in `runnerZone`.
- Callers never bump the data version: `server/dataVersion.ts` raises it after every write to a
  state model and at the end of every `$transaction`, and exports no way to raise it. No raw SQL
  writes a state table (`tests/unit/server/noRawWrites.test.ts` enforces it).
- Every new Prisma model is added to `STATE_MODELS` or `NON_STATE_MODELS` in `server/dataVersion.ts`
  in the PR that adds it; a test fails on a model in neither or both. A model the snapshot, a
  memoised value or a published deliverable reads is state; a table written on a read path or by
  the publisher is non-state.
- Athlete data (the 365-day history, wellness, reviews, the screening, the stored plan) comes from
  `gatherEngineInput`, `gatherContextInput`, `loadAthleteContext` or `memoByVersion`
  (`server/services/athleteState.ts`, ADR 0009); no new code queries that window or the stored plan
  itself. The snapshot is deep-frozen, so copy an array before sorting or editing it.
  `currentGoalFor` (`server/services/currentGoal.ts`) is the one answer to "which goal".
- Migration folder names are regenerated at rebase so they sort after every migration on `main`.
- `PlanSession.externalId` (a uuid, unique per plan) is a session's identity outside the database.
  Session rows are built only by `sessionRow()` in `server/services/planEngine.ts`, which sets
  `externalId` (fresh unless carried) and `trimmed`, the indexed form of `rules` holding
  `design-4.3`. `isTrimmed()` in `shared/domain/sessionStatus.ts` (re-exported by `server/serialize.ts`) is the one derivation: set `trimmed` with it
  on every write of `rules`, and never filter the stored `rules` text with `contains`.
- A re-plan and a `PlanRevision` are written only through `computeReplan` (reads, decides, writes
  nothing), `applyReplan` and `recordPlanWrite` in `server/services/replan.ts` (ADR 0007);
  `replanActivePlan` wraps the first two. Nothing else creates a revision (a test scans `server/`),
  and each revision stores a `PlanDiff` and an `UndoPayload` built from the rows actually written.
  Summaries are templates in `shared/copy/revision.ts`. The trim of the next quality session after a
  much harder run (`trimNextQuality`, `server/services/execution.ts`) is one too: reason `trim`, `auto`,
  written in the transaction of the row it shortens. A rebuild from today is a re-plan through
  `computeReplan` and `applyReplan` too (next bullet).
- Rebuild from today (ADR 0007, addendum 2026-12-02, owner decision 2026-12-02): a change of the plan's
  strength sessions, recovery cycle, load, method or intensity model for the same goal is the `rebuild`
  action, never a new plan. The preview is `POST /api/plan/preview` with `{ type: 'rebuild', settings }`
  (`computeAction`, which adds `rebuild`: the changed weeks, `releasedTargets`, `fromData`), the commit is
  `POST /api/plan/rebuild` (`commitRebuild`, `expectHash`, no preview-only facts built on that path); both go
  through `computeReplan({ rebuild })` and `applyReplan`, reason `rebuild`. `settleRebuild`
  (`server/services/rebuildSettings.ts`) says which options differ (an absent option reads as its default; none
  differing is a no-op, `revision: null`) and builds the undo, whose `setting` keys are `strengthSessions`,
  `recoveryCycle` and `tidModel` beside `loadAppetite` and `method`. The strength block's place and the
  recovery count come from the stored past weeks, so a rebuild cannot restart them. `GET /api/plan` serves
  `strengthSessionsInUse` (`requestedStrength`, `shared/engine/macro.ts`: the choice, else the default of the
  goal and the profile, the one reading the engine uses) and `tidModel` for a form to start from, beside the
  chosen `strengthSessions` (null when none was chosen).
- Week and statistics code reads `ActivityCore` rows (`loadActivityCores`, seven columns, the last one the elevation gain), from
  `activityLoadStart(first week)` to the last Sunday, never every whole activity. A loop over weeks
  reads the database once for all of them (`executionRecordsByWeek`).
- The strength workout (lifts, sets, loads, efforts) is derived on read in `shared/engine/strength.ts`
  only (`workoutFor`, `liftFor`; ADR 0014) and stored nowhere: `PlanSession` holds no exercise and the
  server derives no second one. Every surface renders the one `StrengthWorkout`; a day with no
  planned session reads it from `GET /api/strength/workout`.
- Loads are integer grams on the wire and in the database. The runner's unit (`User.weightUnit`,
  read with `useStrengthUnits()`, pounds when a cached payload lacks it) exists only on screen:
  `shared/domain/weight.ts` is the one formatter and parser and holds the step grid per implement,
  and nothing else converts grams.
- No free-text exercise: an exercise is an id of the closed catalogue in
  `shared/domain/strengthLibrary.ts` (never renamed or reused; a retired one stays), and a route that
  takes one checks `isExerciseId`.
- A strength log is saved only through `server/services/strength.ts` (`saveStrengthLog`, an
  idempotent replace on the log id, with `createManualActivity` for its activity); only two paths
  hand a log to the original activity: the duplicate pass and the manual merge
  (`POST /api/activities/:id/merge`, `server/services/manualMerge.ts`). The logging sheet's draft (`strength-draft:<logId>`) and
  the count prompt's "Not now" (`strength-prompt:*`) are named in `web/pwa/drafts.ts` and purged with
  the other drafts by `purgeDrafts()`, so by `purgeDeviceData()`.
- The `strength.state` memo (`memoByVersion`) is the one read of the strength window (the setup, the
  anchors and 26 weeks of logs), ADR 0009's rule applied: a rule or a surface asks for the memo and
  never queries the strength tables.
- The race plan of an ultra goal (rule H14, ADR 0018) is derived on read in `shared/engine/racePlan.ts`
  (`racePlanFor`; the carbohydrate rate is `raceFuelFor` in `fuel.ts`) and stored nowhere. Its words are
  `shared/copy/racePlan.ts` (`describeRacePlan`, `describeRaceSummary`), and the server reads it only through
  `loadRacePlan` (`server/services/racePlan.ts`, memo `race.plan`), so the Race page, the Today slot `race`
  and the race-day block of the session sheet render one object. The one other reader of the checkpoints
  is `loadRaceCourse` (same file, memo `race.course`), for the course silhouette under Today's countdown
  only (`TodayRace.course`, `shared/domain/courseSilhouette.ts`); it stays off the watch, the feed and the
  brief. The plan reads no forecast (the race heat
  is the `ClimateCache` normal), states no pace, split or rate above a tolerated rung, and is not on the
  watch, the feed or the brief (`racePlanIsolation.test.ts`). `FUEL_KINDS.race` stays false. The plan also carries the rehearsal count (`rehearsalFor`,
  `shared/engine/rehearsal.ts`, the night runs by the sun at the home place from `shared/domain/sun.ts`
  and the downhill time from the terrain bins), read from `context.activities` only, shown on the Race
  page alone and worded as plain counts with no target.
  The checkpoints come from the runner or from a course GPX read in the browser
  (`shared/importers/files/course.ts` through `web/components/race/courseImport.ts`, loaded on the
  first file chosen): only the confirmed rows are sent, so no track is stored. The race card
  (`?view=card`, `describeRaceCard`) is a view of the same rows, kept offline as the sixth read of
  ADR 0012; its crew notes are `race-crew:` keys in `web/pwa/drafts.ts`, on the device only, and
  `RaceCard.module.css` holds the print layout.
- The road race plan (rule H15, ADR 0023) is the ultra plan's counterpart for a 10 km, half marathon or
  marathon goal: `shared/engine/racePlanRoad.ts` (the 10 km gets the time, pace and heat blocks only), words in
  `shared/copy/racePlanRoad.ts`, derived on read and stored nowhere. It travels in the `road` field of
  `GET /api/race/plan` (`loadRacePlan`) and the `roadRace` slot of Today (both optional, so a kept copy
  without them still renders). It has the same isolation as the ultra plan: no forecast, not on the watch,
  the feed or the brief, and `racePlanIsolation.test.ts` scans for a stray import.
- Run tracks (M1a): a parsed run carries `route` (every recorded position, not stored as it is). `buildTrack`
  (`shared/importers/files/track.ts`) simplifies it with Douglas-Peucker at 5 m, caps it at 2,000 points and
  encodes a precision-5 polyline with the cumulative metres per kept point; these constants are data
  preparation, not engine Params. `ActivityTrack` (non-state) is written only by `storeParsed` and the `track`
  backfill (`server/services/trackBackfill.ts`), whose local part (parsing the stored original) runs in the
  start pass and from `refreshDerivedAfterEdit` after a type or sub-type edit, never on a timer, and whose
  network part (intervals.icu streams, `runTrackStreams`) is the first tail of the hourly intervals.icu sync
  (ADR 0026), up to 60 requests; `Activity.trackV` records that the positions were looked for,
  so a treadmill run or one with none has no row and is not looked for again. A pull provider's positions
  come from `fetchRoute` (intervals.icu `latlng` stream: latitudes in `data`, longitudes in `data2`). The
  watch rating of a pulled run that the import left unrated (`backfillWatchRatings`) is asked for by the
  second tail of the same sync (`runWatchRatingPass`, up to 60 requests, `createdBefore` the sync's start so
  a run just imported waits for the next sync); a 429 in a tail pauses the next sync. The
  stored track is whole; `GET /api/activities/:id/track` cuts the first and last 200 m while
  `User.hideMapEnds` is on (the default), and nothing else may serve the stored polyline.
- The run map (`web/components/map/RunMap.tsx`, tile maths in `shared/domain/mapTiles.ts`) uses no map
  library: 256 px OpenStreetMap raster tiles as `<img>` elements under an SVG route. The tile host
  `https://tile.openstreetmap.org` is the one outside host the CSP (`server/app.ts`, `imgSrc`) allows;
  the worker passes cross-origin requests through (`web/sw/sw.js`, tested in
  `tests/unit/shared/sw.test.ts`). The Map tiles switch is a
  device setting (`rl_map_tiles`, `useMapTiles`, on by default, made by `createDeviceSwitch` like
  Condensed figures); off or offline the route is drawn alone. Colours and sizes of the map are custom
  properties on `.map` in `RunMap.module.css`, except the chip band along its foot (`CHIP_HEIGHT`, `CHIP_GAP`,
  `STACK_BELOW` in `RunMap.tsx`), which the fit and the stylesheet both read. The charts report the distance under the pointer through
  `DistanceCursor` (`distanceCursor.ts`), and the map's dot is moved by writing to its element, with no
  render. E2e specs route-mock the tile host (`31-run-map.spec.ts`) and never reach it.
- `Sheet` (`web/components/Sheet.tsx`) is stack-aware: only the topmost open sheet answers Tab and
  Escape, and the ones under it are `inert`.
- Packages that only the Vite build uses (react, recharts, fonts, router, query) are
  `devDependencies`, so the Docker image installs without them.
- Queued writes (ADR 0012, second addendum): the outbox takes only idempotent PUTs on `OUTBOX_ROUTES`: the
  check-in, the fuel log, the strength log, Done (`PUT /api/activities/done/:activityId`, the client's
  UUID is the activity's id, `saveDoneActivity`; a session that already has a run is a 409) and a
  rating (`PUT /api/activities/:id/feedback`). Their hooks are in `web/api/activityOutbox.ts`. A new
  queued write is a route, an idempotency rule on the server and a case in the ADR.
- Offline shell (ADR 0012): the worker keeps the shell and exactly six API reads (`/api/auth/me`,
  `/api/setup`, `/api/settings`, `/api/today` with or without `?date=`, `/api/race/plan`,
  `/api/research/params`), 200 GETs only, in `rl-api-v1`; a new cached read is a change to the allowlist in `web/sw/sw.js`, to
  `tests/unit/shared/sw.test.ts` and to the ADR. Health data on the device (`rl-api-v1`, the outbox,
  the drafts) is emptied only through `purgeDeviceData()` in `web/pwa/outbox.ts`, which sign-out,
  sign-in, account creation and every 401 call; extend it rather than adding a second purge. The
  page's own cached answers go with `dropUserQueries()` in `web/api/client.ts`. The worker is
  registered in a production build only. A date in the worker is the runner's (`tz` of the
  payload), never the phone's. `createQueryClient()` runs queries and mutations in
  `networkMode: 'always'`, so a request made while the browser says it is offline still reaches the
  worker or the outbox.

## Testing

- API tests use `tests/api/helpers.ts` (own SQLite file per context, seeded user and cookie).
  `ctx.fetch` starts as `noNetwork()`, which rejects, names the URL and records it in
  `ctx.refusedFetches` (the weather layer swallows the rejection); end an `afterEach` with
  `expectNoRefusedFetches(ctx)` so an unplanned call still fails the test, and set `ctx.fetch` to a
  `fakeFetch` to plan calls.
- Page tests use `tests/web/helpers.tsx`; query by role and accessible name.
- Vitest projects (`vitest.config.ts`): `server` (`tests/api` and `tests/unit`), `web` and `sweep`
  (the engine files that take about 10 s or more, listed in `SWEEP_FILES` in
  `tests/vitestProjects.ts`, with the one test timeout of the project; CI shards it). A long engine
  file goes into `SWEEP_FILES`, not into a `vi.setConfig({ testTimeout })` of its own;
  `vitest-projects.test.ts` fails on the latter. Every project isolates its files.
- E2E specs in `tests/e2e` drive the UI by role and label, use dates computed from the clock,
  and call `resetData()` and `signedInApi()` from `tests/e2e/helpers.ts` so each spec stands on
  its own. `01-auth.spec.ts` owns the empty database and must stay first. No sleeps; rely on
  auto-waiting assertions.
  `resetData()` derives its table list from `prisma/schema.prisma` (every model with a `userId`
  column except `User`, and the shared caches that have neither a `userId` nor a parent), so a new
  table needs no edit there.
  `signedInApi()` signs in with a minted session cookie once the account exists: it costs no bcrypt
  compare and spends none of the sign-in failure budgets (10 per account, 100 per address; successes
  do not count).
  Playwright blocks service workers (`serviceWorkers: 'block'` in the config, which makes
  `register` do nothing); only `17-offline.spec.ts` allows them, with
  `browser.newContext({ serviceWorkers: 'allow' })`. The worker's rules are tested by running
  `sw.js` in a `vm` sandbox with a fake Cache Storage (`tests/unit/shared/sw.test.ts`).
- Every migration adds a case to `tests/unit/server/migrations.test.ts`: it seeds the previous
  release's rows with raw SQL (sessions linked to activities included), applies the migration and
  asserts nothing was lost. The same file runs `prisma migrate diff --exit-code` against
  `prisma/schema.prisma`, so a schema change without its migration fails `npm run check`. A required
  column on a populated table is generated, then hand-edited so the redefine fills it per row.
- The e2e server port is 3101 plus a per-checkout offset (`E2E_PORT` in `tests/e2e/env.ts`), so
  worktrees can run e2e at the same time. Never hard-code it; use `baseURL` or `E2E_PORT`. Print it
  with `node -e "import('./tests/e2e/env.ts').then((m) => console.log(m.E2E_PORT))"`.
- `tests/e2e/globalSetup.ts` holds a run back until the next local day when fewer than three minutes
  are left before midnight, and prints the wait. The specs take their dates from the clock at the
  start, so a run that crossed midnight would leave a page on a day its plan was not built for.

## Public repository

- No personal data in the repo: fixtures are synthetic, emails use `example.com`, no real names,
  race names or run history. Check a diff for this before every commit.
- Commit subjects are imperative with a conventional prefix (`feat`, `fix`, `test`, `docs`,
  `chore`, `refactor`), at most 72 characters. Comments, commits and ADRs avoid first and second
  person.
- Claude attribution never goes into commits or PRs: no `Co-Authored-By`, no session links, no
  "Generated with" lines.
