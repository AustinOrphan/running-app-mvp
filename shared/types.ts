import type { ReviewPrefill } from './domain/review.ts'
import type { RaceOutcome, RaceScore, RecordSummary } from './engine/backtest.ts'
import type { FirstAction } from './engine/firstAction.ts'
import type { FuelTargetText } from './engine/fuelCopy.ts'
import type { HrUse } from './engine/hrQuality.ts'
import type { LoadPosition } from './engine/loadSetting.ts'
import type { MethodPosition } from './engine/methods.ts'
import type { EventRow, MyPaces } from './engine/myPaces.ts'
import type { RacePlan, RacePlanSummary } from './engine/racePlan.ts'
import type { RoadRacePlan, RoadRacePlanSummary } from './engine/racePlanRoad.ts'
import type { CheckpointInput } from './engine/raceSplits.ts'
import type { HistorySession, LiftHistory, WeekHistory } from './engine/strength.ts'
import type {
  AthleteState,
  BriefDecision,
  BriefFacts,
  BriefReplanCode,
  Checkin,
  DistanceEstimate,
  EahCard,
  EngineWarning,
  ChecklistResult,
  ExecutionAssessment,
  Feasibility,
  FuelItem,
  FuelTarget,
  Grade,
  InputFact,
  LadderResult,
  RaceRateHold,
  LadderStep,
  LoadAppetite,
  Param,
  PlanChange,
  Prediction,
  PresetId,
  Quantity,
  ReadinessSnapshot,
  RecoveryCycle,
  ResolvedTargets,
  SessionBrief,
  SessionFlag,
  SessionKind,
  SessionSpec,
  SessionTarget,
  Step,
  WeeklyDecision,
  ZoneProposal,
  ZoneSet,
} from './engine/types.ts'

export type { Checkin, DistanceEstimate, LoadAppetite }

export type ActivityType = 'run' | 'race' | 'strength' | 'cross'
/** `manual`, `smashrun`, `csv`, `file`, or a provider registry key such as `intervals`. */
export type ActivitySource = string
export type DuplicateStatus = 'none' | 'possible' | 'confirmed' | 'dismissed'
export interface Activity {
  id: string
  userId: string
  date: string
  startTime: string | null
  type: ActivityType
  durationSec: number
  distanceM: number | null
  rpe: number | null
  /** Who gave `rpe` (WR1): the runner in the app, or the watch via a provider; null or absent when unknown (read as the app). */
  rpeSource?: RpeSource | null
  avgHr: number | null
  maxHr: number | null
  elevationGainM: number | null
  notes: string | null
  source: ActivitySource
  providerKey: string | null
  importBatchId: string | null
  duplicateOfId: string | null
  duplicateStatus: DuplicateStatus
  subtype: string | null
  startUtc: string | null
  utcOffsetMin: number | null
  movingSec: number | null
  elevationLossM: number | null
  avgCadence: number | null
  avgPowerW: number | null
  deviceName: string | null
  startLat: number | null
  startLng: number | null
  tempC: number | null
  dewPointC: number | null
  windKph: number | null
  humidityPct: number | null
  weatherSource: 'open-meteo' | 'provider' | 'manual' | null
  hrHistogram: HrHistogram | null
  /** Time and distance by grade band; null for a type that has none or a run not yet computed. */
  terrainBins: TerrainBins | null
  /** Metres on trail, paved path and road from the downloaded map area (M1d); null when not computed or outside the area. */
  surfaceBins: SurfaceBins | null
  /**
   * The fastest grade-adjusted stretches of the run (rule A6), read from its stream when the athlete
   * snapshot is built and stored nowhere. Absent when the run was not read for them.
   */
  bestEfforts?: BestEfforts | null
  /** Quality of the run's heart rate (rule B2, batch HQ1); null for a type that has none or a run not yet computed. */
  hrQuality: HrQuality | null
  decouplingPct: number | null
  gapDistanceM: number | null
  /** -2 much easier .. +2 much harder than expected. */
  feel: Feel | null
  /** 0-10. */
  pain: number | null
  /** The runner's mark of a heat exposure besides the weather (rule I8); null when none. */
  heatExposure: HeatExposure | null
  createdAt: string
  updatedAt: string
}
/**
 * The seven columns the week rows and the statistics read. The server loads these
 * (`loadActivityCores`) instead of whole activities, which also carry a heart-rate histogram.
 */
export type ActivityCore = Pick<
  Activity,
  'id' | 'date' | 'type' | 'durationSec' | 'distanceM' | 'duplicateStatus' | 'elevationGainM'
>
/**
 * An activity as the list shows it: every column but the heart-rate histogram, which is the
 * largest and is read only by the detail route (`GET /api/activities/:id`).
 *
 * `strengthSets` is the number of sets logged for a strength activity (design 11.4: the list shows
 * "9 sets" in place of a distance), 0 for one with no log, and null for every other type. The list
 * route always sends it; it is optional in the type only because the other routes that answer with
 * an activity (create, update, the detail) are typed through this shape too and do not carry it.
 */
export type ActivityListItem = Omit<
  Activity,
  'hrHistogram' | 'terrainBins' | 'hrQuality' | 'surfaceBins'
> & {
  strengthSets?: number | null
}
/**
 * `GET /api/activities`: one page of the list, newest first. `nextOffset` is the `offset` of the
 * next page, or null on the last one; `total` counts every row the filters match.
 */
export interface ActivityListPage {
  items: ActivityListItem[]
  total: number
  limit: number
  offset: number
  nextOffset: number | null
}
/** The fastest run for one standard distance. */
export interface FastestEffort {
  label: string
  targetM: number
  activityId: string
  date: string
  distanceM: number
  durationSec: number
  paceSecPerKm: number
}
/** Run totals for one month or one year. */
export interface PeriodTotal {
  runMin: number
  runM: number
  runs: number
  longestRunMin: number
}
/** `GET /api/stats`: the statistics of the whole history, computed on the server. */
export interface StatsView {
  monthly: Array<PeriodTotal & { month: string }>
  yearly: Array<PeriodTotal & { year: string }>
  efforts: FastestEffort[]
  /** The longest runs, longest first. */
  longest: ActivityCore[]
}
/**
 * One week of a recovery series on the Trends page [rule T1]. `mean` is null under the minimum
 * number of recorded nights (`nights`); `low` and `high` are the runner's recent range at the
 * week's Monday, null before `j4.minReadings` earlier readings exist (`readings` counts them) and
 * always null for sleep.
 */
export interface TrendWeek {
  weekStart: string
  mean: number | null
  nights: number
  low: number | null
  high: number | null
  readings: number | null
}
/**
 * One week of the body-weight series [rule T1]: the mean of the week's weigh-ins in integer grams,
 * null under the minimum number of weigh-ins (`weighIns` counts them).
 */
export interface TrendWeightWeek {
  weekStart: string
  grams: number | null
  weighIns: number
}
/**
 * `GET /api/trends`: the recovery readings by week over the last 104 weeks, oldest first. Running
 * weeks come from `GET /api/weeks`. A series with no reading in any week is an empty array.
 * Heart-rate variability is rMSSD in ms, resting heart rate is bpm and sleep is hours.
 *
 * `weight` is present only when the runner has turned body weight on (`UserSettings.showBodyWeight`)
 * and fewer than `j5.redsHoldFlags` flags are open in the latest screening. With the switch on and
 * that many flags, `weightGate` is 'reds' and there is no series. With the switch off neither key
 * exists. The gates are display choices, not access control (ADR 0019).
 */
export interface TrendsView {
  asOf: string
  weight?: TrendWeightWeek[]
  weightGate?: 'reds'
  recovery: {
    hrv: TrendWeek[]
    restingHr: TrendWeek[]
    sleep: TrendWeek[]
    /** The heart-rate-variability range reads the 35-day cycle baseline (the female profile). */
    cycleBaseline: boolean
  }
}
export type Feel = -2 | -1 | 0 | 1 | 2
/**
 * How a run was a heat exposure besides the outdoor weather (rule I8), marked by the runner:
 * 'warm-room' for a run indoors at 25 C or more, 'passive' for a hot bath or sauna straight after
 * an easy run. A run is at most one of the two (the count is one per day either way); null is neither.
 */
export type HeatExposure = 'warm-room' | 'passive'
/** Aligned arrays of equal length; `null` when the source had no such channel. */
export interface ActivityStreamData {
  t: number[]
  d: number[] | null
  hr: number[] | null
  alt: number[] | null
  cad: number[] | null
  pwr: number[] | null
}
/** The fastest flat-equivalent stretch of a run at each distance of `a6.csEffortTargetsM` it reaches. */
export interface BestEfforts {
  v: number
  efforts: Array<{ distanceM: number; timeSec: number }>
}
export interface Lap {
  startSec: number
  durationSec: number
  distanceM: number | null
  avgHr: number | null
  maxHr: number | null
  avgCadence: number | null
}
/** Heart-rate bins of `width` bpm starting at `start`; `sec` holds the seconds in each bin. */
export interface HrHistogram {
  start: number
  width: number
  sec: number[]
}
/**
 * How far a run went on each kind of way, from its stored track and the OpenStreetMap ways of the
 * runner's downloaded area (M1d). Whole metres; the four add up to the track's length. `unknownM` is
 * the stretches with no mapped way within 25 m, or outside the area. `v` is the matcher version.
 */
export interface SurfaceBins {
  v: number
  trailM: number
  pavedM: number
  roadM: number
  unknownM: number
}
/**
 * The runner's downloaded map area (`GET /api/map-area`): null `area` before the first download.
 * `runs` counts the runs with a track whose box meets the area, `done` those with shares so far.
 */
export interface MapAreaView {
  /** The runner's time zone, for the dates of the area. */
  tz: string
  area: {
    minLat: number
    minLng: number
    maxLat: number
    maxLng: number
    fetchedAt: string
    dataTimestamp: string | null
    wayCount: number
    /** The classes were stored under an older rule set; downloading again applies the current one. */
    outdated: boolean
    runs: number
    done: number
  } | null
  /** Whether a download is running now. */
  busy: boolean
}
/**
 * Where a run's moving time went by grade band, from its stream (distance and altitude). Band `i`
 * holds grades from `edgesPct[i-1]` up to `edgesPct[i]` percent (open at both ends), so every array
 * has `edgesPct.length + 1` entries. `sec` and `m` are the moving seconds and metres, `walkSec` the
 * part of `sec` spent under `walkMps`, `flatCv` how steady the flat running was. No per-sample data. `v` is the shape version.
 */
export interface TerrainBins {
  v: number
  windowM: number
  walkMps: number
  edgesPct: number[]
  sec: number[]
  m: number[]
  walkSec: number[]
  /** Variation of segment speed (2 minutes or more) in the flat band, standard deviation over mean; null if too few segments. */
  flatCv: number | null
}
/**
 * Where a run's heart rate came from: `strap` is an external sensor the file lists (a chest strap
 * or armband), `wrist` is a file that lists device information and no such sensor, `unknown` is a
 * file with no device information. The checks treat `wrist` and `unknown` alike (rule B2).
 */
export type HrSource = 'strap' | 'wrist' | 'unknown'
/**
 * The per-run quality of a run's heart rate, from its stored stream (rule B2, batch HQ1). All times
 * are seconds of moving time; a second can be flagged by more than one check, so the flagged
 * seconds can add up to more than `movingSec - cleanSec`. The pass or fail is read from these by
 * `hrQualityPasses`, so a new threshold needs no backfill. `halves` holds the clean moving time
 * of the first and the second half of a run of 40 minutes or more, by terrain band, for the
 * grade-adjusted drift; null for a shorter run or a run with no altitude.
 */
export interface HrQuality {
  v: number
  /** The data-preparation thresholds the counts were computed with (`HR_QUALITY_THRESHOLDS`). */
  th: string
  source: HrSource
  movingSec: number
  cleanSec: number
  /** Heart rate within a few bpm of the step cadence for a sustained stretch. */
  lockSec: number
  /** Neighbouring means farther apart than a heart changes. */
  spikeSec: number
  /** No heart rate at all. */
  dropSec: number
  /** One exact value for a minute or more. */
  flatSec: number
  /** Heart rate fell while the effort rose sharply. */
  mismatchSec: number
  halves: HrQualityHalves | null
  /** Grade-adjusted drift on the Minetti curve, percent; null when `halves` is. */
  gapDecouplingPct: number | null
}
/** Per terrain band (the edges of `TerrainBins`), for each half: clean seconds, metres and heart rate times seconds. */
export interface HrQualityHalves {
  sec: [number[], number[]]
  m: [number[], number[]]
  hrSec: [number[], number[]]
}
export interface Injury {
  area: string
  side: 'left' | 'right' | 'both' | null
  year: number
  month: number | null
  kind: 'bone-stress' | 'tendon' | 'muscle' | 'joint' | 'other'
  notes: string | null
}
export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
export type Availability = Record<Weekday, { available: boolean; maxMin: number | null }>
export interface Terrain {
  trail: boolean
  hills: boolean
  treadmill: boolean
  track: boolean
}
/** Where a stored rating came from (WR1). */
export type RpeSource = 'app' | 'watch'
/** One activity as read from a file or a provider, before it is stored. */
export interface ParsedActivity {
  providerKey: string
  startUtc: string
  utcOffsetMin: number | null
  type: ActivityType
  subtype: string | null
  elapsedSec: number
  movingSec: number | null
  distanceM: number | null
  elevationGainM: number | null
  elevationLossM: number | null
  avgHr: number | null
  maxHr: number | null
  avgCadence: number | null
  avgPowerW: number | null
  deviceName: string | null
  /** The rating the watch gave (1 to 10), when the provider carries one; absent or null when none. */
  watchRpe?: number | null
  /** Where the heart rate came from, when the file says (FIT `device_info`); absent reads as `unknown`. */
  hrSource?: HrSource
  startLat: number | null
  startLng: number | null
  /**
   * Every recorded position in time order, for the track builder only; it is not stored as it is
   * and not per sample. Absent or empty when the source has no positions.
   */
  route?: Array<{ lat: number; lng: number; d: number | null; t?: number | null }> | null
  /** Seconds from the start, as recorded. */
  samples: {
    t: number[]
    d: number[] | null
    hr: number[] | null
    alt: number[] | null
    cad: number[] | null
    pwr: number[] | null
  }
  laps: Lap[]
}
export interface AthleteProfile {
  birthYear: number | null
  sex: 'female' | 'male' | 'unspecified' | null
  heightCm: number | null
  weightKg: number | null
  hrMax: number | null
  hrMaxSource: 'measured' | 'estimated' | null
  hrRest: number | null
  lthr: number | null
  /**
   * The easy heart-rate ceiling the runner accepted from their own heart-rate line (rules C4, C8);
   * absent or null means none. Written only by accepting that proposal; the zones read it ahead of
   * the other anchors of the first threshold.
   */
  ownLt1Hr?: number | null
  thresholdPaceSecPerKm: number | null
  runningSinceYear: number | null
  injuries: Injury[]
  availability: Availability
  longRunDay: Weekday
  terrain: Terrain
  strengthPreference: 0 | 1 | 2 | 3
  timezone: string
  homeLat: number | null
  homeLng: number | null
  useHomeWeather: boolean
}
export interface WellnessInput {
  date: string
  restingHr: number | null
  hrvRmssd: number | null
  hrvSdnn: number | null
  sleepSec: number | null
  /**
   * Time in bed in seconds; only Apple Health supplies it (rule J5). Absent reads as null, so the
   * providers that never carry it (intervals.icu, Garmin) leave it out.
   */
  inBedSec?: number | null
  sleepScore: number | null
  weightKg: number | null
  vo2max: number | null
}
export interface WellnessDay extends WellnessInput {
  id: string
  notes: string | null
  /** `manual` or a provider registry key. */
  source: string
  updatedAt: string
}
export interface ProviderInfo {
  key: string
  label: string
  experimental: boolean
  channels: Array<'pull' | 'push' | 'upload' | 'folder' | 'publish'>
  wellness: boolean
  docsUrl: string
}
export interface IntegrationStatus {
  provider: string
  info: ProviderInfo
  status: 'disconnected' | 'connected' | 'needs_auth' | 'error'
  config: Record<string, unknown>
  pushEnabled: boolean
  lastSyncAt: string | null
  lastSyncStatus: string | null
  lastError: string | null
  /** The end of a rate-limit pause, ISO; null when the service is not paused. */
  pausedUntil: string | null
  /** Whether the signed-in account is the install owner (`isInstallOwner`); decided by the server. */
  installOwner: boolean
}

// The sync and job log (spec 4.7): one finished run per row.
export type SyncChannel = 'pull' | 'push' | 'folder' | 'publish' | 'job'
export type SyncTrigger = 'schedule' | 'manual' | 'push' | 'catchup' | 'event'
export type SyncStatus = 'ok' | 'partial' | 'paused' | 'error'
export type WellnessStatus = 'none' | 'read' | 'truncated' | 'waiting' | 'error'
/** An item a run could not import: what it was, and the service's own words for why. */
export interface SyncFailure {
  ref: string
  reason: string
}
export interface SyncRunView {
  id: string
  /** The provider key; for channel `job`, the job name. */
  provider: string
  channel: SyncChannel
  trigger: SyncTrigger
  startedAt: string
  finishedAt: string
  status: SyncStatus
  accepted: number
  duplicate: number
  failed: number
  wellnessStatus: WellnessStatus
  /** Days read; for `truncated`, the days read before the service's limit. Null when not tried. */
  wellnessDays: number | null
  /** Days the run meant to read; set only for `truncated`. */
  wellnessTotal: number | null
  /** What the service or the system said, scrubbed of secrets and cut at 300 characters. */
  message: string | null
  /** The first 10 items that could not be imported. */
  failures: SyncFailure[]
  importBatchId: string | null
}
/** Whether this week's automatic plan update has run, for Today's health note. */
export interface WeeklyUpdateStatus {
  due: boolean
  lastRevisionAt: string | null
}
/** `GET /api/jobs`: the latest run of each scheduled job. */
export interface JobsView {
  jobs: SyncRunView[]
  weeklyUpdate: WeeklyUpdateStatus
}

// Sessions on the wrist (phase 3a design 6.4): what the intervals.icu publisher holds per session.
/**
 * Where a session stands on the way to the watch. `not-sent`: publishing is on and the session has
 * no publication yet; `waiting`: the app will send (again) by itself, at `retryAt` when it is
 * known; `sent`: intervals.icu has it; `on-watch`: sent, the runner ticked the Garmin upload, no
 * device error and 15 minutes have passed; `not-delivered`: the runner has to act (reconnect,
 * change something, send again) or Garmin Connect reported a problem; `removed`: the runner deleted
 * the event in intervals.icu, so the app leaves it alone; `withdrawn`: the app took it off the
 * watch (a rest day, a skipped session).
 */
export type WristItemStatus =
  'not-sent' | 'waiting' | 'sent' | 'on-watch' | 'not-delivered' | 'removed' | 'withdrawn'
export interface WristItem {
  /** `PlanSession.externalId`: the join key with a session (publications hold no foreign key). */
  externalId: string
  /** The session's id in the active plan; null when the plan no longer holds the session. */
  sessionId: string | null
  /** The session's day when the plan still holds it, else the day the publication was made for. */
  date: string
  kind: string
  /** The allowlisted public title that went out ("Easy run, 45 min"). */
  title: string
  variant: 'planned' | 'eased'
  status: WristItemStatus
  /** Why the last send did not go through: `PublishFailCode`; null when it did. */
  failCode: string | null
  /** A sentence about that, sanitised and at most 200 characters. */
  failMessage: string | null
  /** What intervals.icu reports about the Garmin upload; null when it reports nothing. */
  deviceMessage: string | null
  /** Codes of what the text could not carry: `unparsed-steps`, `no-max-hr`, `no-threshold-pace`. */
  warnings: string[]
  /** When the app tries again by itself; null when it waits for new content or "Send again". */
  retryAt: string | null
  sentAt: string | null
}
/** The runner's choices for the intervals.icu publisher (`PUT /api/wrist/intervals`). */
export interface WristSettings {
  enabled: boolean
  /** The runner ticked that intervals.icu uploads planned workouts to Garmin Connect. */
  garminLinked: boolean
  lastRunAt: string | null
  /** A run for this runner is in progress. */
  running: boolean
}
/**
 * The private calendar link (`POST`/`DELETE /api/wrist/calendar/token`). The token is shown once,
 * when it is made, and never read back, so this holds only whether a link works and since when.
 */
export interface WristCalendar {
  enabled: boolean
  tokenCreatedAt: string | null
}
/** The answer to `POST /api/wrist/calendar/token`: the only time the token exists in the clear. */
export interface CalendarTokenIssued {
  token: string
  /** The feed's path on this server; the client adds its own origin. */
  path: string
  createdAt: string
}
/** `GET /api/wrist/status`: the publisher's settings and one item per session in the range. */
export interface WristStatus {
  from: string
  to: string
  /** The intervals.icu connection: `needs_auth` asks for a reconnect. */
  connection: 'disconnected' | 'connected' | 'needs_auth' | 'error'
  settings: WristSettings
  calendar: WristCalendar
  items: WristItem[]
}
/** Why a workout file is not made: the `details.reason` of a refused download. */
export type WorkoutFileRefusal = 'not-a-run' | 'settled' | 'rest-advice' | 'empty'
/**
 * `GET /api/plan/sessions/:id/workout`: what the session sheet shows of a session's workout. The
 * targets are the session as planned, resolved against the current zones and the day's heat (the
 * same resolver as Today, the file and the watch); `eased` says the watch and the file carry the
 * easy version today; `file` says whether the download is possible and, if not, why.
 */
export interface SessionWorkoutView {
  targets: ResolvedTargets
  eased: boolean
  file: { available: true } | { available: false; reason: Exclude<WorkoutFileRefusal, 'empty'> }
}

export interface ActivityDetail {
  activity: Activity
  stream: (ActivityStreamData & { sampleSec: number }) | null
  laps: Lap[] | null
  hasFile: boolean
  /** Whether Trends reads this run's heart rate and why not (`hrUseOf`); null for no line. */
  hrUse: HrUse | null
}
/**
 * `GET /api/activities/:id/track`: the simplified route of a run (M1a). `polyline` is a Google
 * encoded polyline at precision 5 and `distM` the cumulative metres at each of its points, so a
 * chart can map a distance to a point. When `endsHiddenM` is not 0 the first and last
 * `endsHiddenM` metres have been cut off (`UserSettings.hideMapEnds`); `distM` keeps its absolute values.
 */
export interface ActivityTrackView {
  activityId: string
  v: number
  polyline: string
  distM: number[]
  pointCount: number
  bbox: { minLat: number; minLng: number; maxLat: number; maxLng: number }
  endsHiddenM: number
}
/**
 * A run's route as a small line drawing (`routeGlyph`, `shared/domain/routeGlyph.ts`): `d` is an
 * SVG path of straight segments inside a 100 x 100 box, north up, equal scale on both axes. Built
 * from the track as the map serves it (the ends cut unless the runner shows them).
 */
export interface RouteGlyph {
  d: string
}
/** `GET /api/activities/glyphs`: a glyph for each asked id that has a drawable track; others are absent. */
export interface ActivityGlyphs {
  glyphs: Record<string, RouteGlyph>
}
export interface UploadedFile {
  name: string
  bytes: Uint8Array
}
export interface WeekRow {
  weekStart: string
  runMin: number
  runM: number
  runSessions: number
  runDays: number
  strengthSessions: number
  crossMin: number
  raceMin: number
  longestRunMin: number
  longRunShare: number | null
  /**
   * Elevation gain in metres summed over the week's runs, leaving out a run with no gain; null when
   * no run of the week has one (the table shows a dash, never 0).
   */
  climbM: number | null
  avg4wRunMin: number
  /** Consecutive weeks ending here with 3 or more runs, counted up to 52 (`STREAK_LOOKBACK_WEEKS`). */
  streak3Plus: number
}
export type Phase =
  'restart' | 'base1' | 'base2' | 'endurance' | 'specific' | 'peak' | 'taper' | 'race'
/** Phases a stored plan week may carry: version-1 plans use `Phase`; version-2 plans add `base` and `build`. */
export type PlanPhase = Phase | 'base' | 'build'
export type DistanceClass = 'short' | 'half' | 'marathon' | 'ultra50' | 'ultra100'
export type TargetSource = 'baseline' | 'review' | 'override'
export interface PlanWeek {
  id: string
  planId: string
  weekStart: string
  index: number
  phase: PlanPhase
  focus: string | null
  baselineRunMin: number
  /**
   * The working target as stored. A loading week run past its target is taken as run (rules g-2,
   * g-6): the engine writes the minutes run here, so it reads as `plannedRunMin` raised. Screens show
   * the planned figure of such a week (`shownTargetMin`).
   */
  targetRunMin: number
  /**
   * The minutes the week was planned at, before it was taken as run (`plannedMinOf`): equal to
   * `targetRunMin` for any week that was not run past its plan.
   */
  plannedRunMin: number
  /** The week was run past its plan and taken as run: the flag `overshoot`, also in `flags`. */
  overshoot: boolean
  targetSource: TargetSource
  longRunMin: number
  day2Min: number | null
  runDays: number
  strengthSessions: number
  overrideNote: string | null
  /** Version-2 plans only: TID targets in percent of running time. */
  tid: { z1: number; z2: number; z3: number } | null
  /**
   * Version-2 plans only: recovery, taper, strength, gut-training, heat-acclimation, the two a
   * rest window sets: `disrupted` (a window touches a day of the week) and `disruption-return` (the
   * week is held to the J7 restart fraction), and `shape-<preset>` on a week drawn under a method
   * preset (`shared/engine/shape.ts`; the plan's own shape has none).
   */
  flags: string[]
  gainTargetM: number | null
  /** Version-2 plans only: the engine's count of quality sessions for the week. */
  qualitySessions: number
  /** Version-2 plans only: the engine's recovery-week flag (a post-race week has no 'recovery' flag). */
  isRecovery: boolean
  updatedAt: string
}
/**
 * A week as a screen is served it: the stored week and the distance of its runs, the sum of the
 * session estimates (`weekDistanceEstimateM`). Null when a run of the week has none.
 */
export interface PlanWeekView extends PlanWeek {
  distanceEstimateM: number | null
}
export type DataStatus = 'unconfirmed' | 'complete' | 'missing'
export type Symptoms = 'none' | 'mild' | 'persistent'
export type SuggestedAction =
  | 'upcoming'
  | 'in_progress'
  | 'await_data'
  | 'review_duplicates'
  | 'reduce'
  | 'repeat'
  | 'needs_recovery_review'
  | 'hold'
  | 'progress'
export interface WeeklyReview {
  id: string
  userId: string
  weekStart: string
  dataStatus: DataStatus
  fatigue: number | null
  symptoms: Symptoms | null
  recoveryConstrained: boolean
  suggestedAction: SuggestedAction | null
  suggestedReason: string | null
  suggestedNextMin: number | null
  finalDecision: string | null
  finalNextMin: number | null
  notes: string | null
  reviewedAt: string | null
  createdAt: string
  updatedAt: string
}

/** The signals behind a version-2 weekly decision, each with the rules it rests on. */
export type ReviewSignals = WeeklyDecision['signals']

/**
 * The offer to raise the plan to match recent weeks [rule E7]: made on the last finished week when
 * the recent weeks were run above plan and nothing holds the plan. `fromWeek` is the first week the
 * raise lifts; `currentMin` is its target now and `raisedMin` what it would be. Never applied
 * without the runner's yes.
 */
export interface RaiseOffer {
  /** The finished week the offer is made on; the runner's answer is remembered for it. */
  weekStart: string
  fromWeek: string
  currentMin: number
  raisedMin: number
}

/**
 * A review as a version-2 plan returns it: the engine's weekly decision sits in the `suggested*`
 * fields and `signals` carries the signals behind it. Version-1 plans get a plain review.
 */
export type ReviewView = WeeklyReview & {
  /** The offer to raise the plan to match recent weeks (rule E7); only on the last finished week. */
  raise?: RaiseOffer
  signals?: ReviewSignals
  /** What the week's check-ins suggest for fatigue and symptoms; absent without a check-in. */
  prefill?: ReviewPrefill
}

/** What saving returns: the review, plus for a version-2 plan the re-plan the review triggered. */
export type SavedReview = ReviewView & {
  /** The revision written by the re-plan; null when this save did not re-plan. */
  revision?: PlanRevisionView | null
  /** Why a re-plan that was due did not run; the review itself is saved. */
  replanError?: string
}

export type Units = 'mi' | 'km'
/** The unit a strength load is shown in (design 5.2, ADR 0014); a load is stored in grams. */
export type WeightUnit = 'lb' | 'kg'
export interface UserSettings {
  email: string
  displayName: string | null
  units: Units
  /**
   * The weight unit of strength loads, a setting of its own beside `units` (strength design 5.2):
   * miles with kilograms is common, so it is not derived from the distance unit. A load is stored
   * in grams and only shown in this unit (`shared/domain/weight.ts`). A runner starts in pounds
   * (`DEFAULT_WEIGHT_UNIT`, decided 2026-10-24, section 18, question 3); the migration set
   * kilograms for a runner who had chosen kilometres.
   */
  weightUnit: WeightUnit
  /**
   * Whether Trends may draw a body-weight chart (ADR 0019). Off by default; turning it off hides
   * the chart and deletes no weigh-in.
   */
  showBodyWeight: boolean
  /**
   * Whether the track read leaves out the first and last 200 m of a run's map (M1a), so a
   * screenshot never shows where the runner starts. On by default; the stored track is whole.
   */
  hideMapEnds: boolean
}
export interface SessionUser extends UserSettings {
  id: string
  /** True after create-user until the first password change: the app asks for a new one first. */
  mustChangePassword: boolean
  /** True until the browser's locale has set the units and the weight unit, once (create-user). */
  unitsFromBrowser: boolean
  /** True until the browser's zone has been saved to the profile, once (create-user). */
  zoneFromBrowser: boolean
  /**
   * The IANA zone the runner's days follow (D10, ADR 0022): the one `TodayView.tz` carries. The
   * profile's zone when one is chosen, the server's otherwise.
   */
  tz: string
  /**
   * The server's own zone, which the Profile picker's "Not set" entry names. Absent from a payload
   * cached before the field existed, so readers treat it as unknown.
   */
  serverTz?: string
}
export type GoalPriority = 'A' | 'B' | 'C'
export type GoalStatus = 'target' | 'considering' | 'done' | 'dropped'
export type GoalSurface = 'road' | 'trail' | 'track' | 'mixed'
export type GoalType = 'finish' | 'time'
export type SupportLevel = 'aided' | 'self'
export interface Goal {
  id: string
  userId: string
  name: string
  priority: GoalPriority
  status: GoalStatus
  targetDate: string
  dateProvisional: boolean
  distanceM: number | null
  location: string | null
  successCriteria: string | null
  notes: string | null
  url: string | null
  isActive: boolean
  /** Course ascent and descent in metres. */
  gainM: number | null
  lossM: number | null
  surface: GoalSurface
  goalType: GoalType
  targetTimeSec: number | null
  /** HH:MM */
  startTime: string | null
  /** Rounded to 0.01 degrees. */
  raceLat: number | null
  raceLng: number | null
  supportLevel: SupportLevel
  createdAt: string
  updatedAt: string
}
export interface Plan {
  id: string
  userId: string
  goalId: string
  name: string
  startDate: string
  raceWeekStart: string
  status: 'active' | 'archived'
  /** 1 = shared/domain/plan.ts, 2 = shared/engine. */
  generatorVersion: number
  /** The parameter registry version a version-2 plan was generated with. */
  paramsVersion: string | null
  createdAt: string
  updatedAt: string
}
export interface PlanWithWeeks extends Plan {
  weeks: PlanWeek[]
}
export type PlanSessionStatus =
  'planned' | 'completed' | 'partial' | 'skipped' | 'downgraded' | 'moved' | 'adjusted'
/** One prescribed day-level session; JSON columns are parsed. */
export interface PlanSession {
  id: string
  /**
   * The identity of the session outside the database: a uuid, unique within the plan and kept by
   * every write that keeps the session. Opaque to the client.
   */
  externalId: string
  planId: string
  weekStart: string
  date: string
  order: number
  kind: SessionKind
  title: string
  durationMin: number
  distanceM: number | null
  gainM: number | null
  structure: Step[]
  target: SessionTarget
  purpose: string
  /** Rule ids such as `g-1`, resolved to parameters and papers by `explain`. */
  rules: string[]
  flags: SessionFlag[]
  status: PlanSessionStatus
  activityId: string | null
  linkSource: 'auto' | 'owner' | null
  /** The activities the runner unlinked from this session; the matcher skips those pairs only. */
  refusedActivityIds: string[]
  execution: ExecutionAssessment | null
  /** The prescription before a downgrade or move. */
  original: Partial<SessionSpec> | null
  updatedAt: string
}
/**
 * A session as a screen is served it: the stored session and the distance estimate beside its
 * minutes (`estimateDistance`), derived from the zones as they are now and never stored. Null
 * when the session is not a run, or the runner has no pace data. Every payload a screen reads a
 * session from is typed with this, so a producer that forgets the estimate does not compile.
 */
export interface PlanSessionView extends PlanSession {
  distanceEstimate: DistanceEstimate | null
}
export type PlanRevisionReason =
  | 'generate'
  | 'weekly'
  | 'review'
  | 'owner'
  | 'break'
  | 'disruption'
  | 'undo'
  | 'goal-switch'
  | 'method-change'
  | 'raise-to-match'
  | 'races-changed'
  | 'trim'
  | 'rebuild'
export interface PlanRevision {
  id: string
  planId: string
  createdAt: string
  reason: PlanRevisionReason
  summary: string
  changes: PlanChange[]
}

// The revision model (phase 3a design 4.2, ADR 0007). A revision stores what a re-plan, an owner
// edit or a rest window wrote to the plan as a `PlanDiff`, and the rows needed to reverse it as a
// server-only `UndoPayload` (`server/services/replan.ts`), which no route sends.

/** One session on either side of a revision, identified by its `externalId` (design 4.1). */
export interface SessionDiffLine {
  change: 'added' | 'removed' | 'changed'
  externalId: string
  /** Null for a session that is only previewed: its row does not exist yet. */
  sessionId: string | null
  date: string
  weekStart: string
  before: SessionBrief | null
  after: SessionBrief | null
  fields: Array<'date' | 'kind' | 'durationMin' | 'distanceM' | 'gainM' | 'structure' | 'status'>
  rules: string[]
}
export interface WeekDiffLine {
  weekStart: string
  runMinBefore: number
  runMinAfter: number
  flagsAdded: string[]
  flagsRemoved: string[]
}
/**
 * What bounded a week target the runner raised above the plan's own at a re-plan (`targetLimit`,
 * `shared/engine/limits.ts`): the 2-week ceiling, a tightened injury profile, or a rule that sets
 * the week's figure itself (a progression hold, the weekly decision, the weeks after a race, a rest
 * window, a start programme, a recovery, taper or race week).
 */
export type TargetLimitKind =
  'ceiling' | 'profile' | 'hold' | 'decision' | 'post-race' | 'window' | 'programme' | 'structure'
/**
 * What set the figure of a limit (`TargetLimit.max`), the largest of three: `limit`, the ceiling or
 * the profile's step; `plan`, the plan's own figure for the week; `logged`, the minutes already
 * run in the week. A limit never falls under the last two, so a target lowered to it may be above
 * what the ceiling or the profile's step alone allows.
 */
export type TargetLimitBound = 'limit' | 'plan' | 'logged'
/**
 * A week target the runner raised by hand, as one re-plan left it: kept as set, or lowered to the
 * limit of the week. Built from the week row as written, so it describes what the revision did.
 */
export interface TargetDiffLine {
  weekStart: string
  outcome: 'kept' | 'clipped'
  /** The target the runner set. */
  askedMin: number
  /** The target the week holds after the write: `askedMin` when kept, the limit when clipped. */
  keptMin: number
  /** The plan's own figure for the week. */
  engineMin: number
  limit: TargetLimitKind
  /**
   * What set the figure the week was lowered to. Absent on a line stored before it was recorded,
   * which reads as `limit`.
   */
  bound?: TargetLimitBound
  /**
   * The growth the limit allows, as a fraction: the 2-week ceiling for `ceiling`, the profile's
   * weekly ramp for `profile`; null where a rule sets the week's figure itself.
   */
  ramp: number | null
}
export interface PlanDiff {
  v: 1
  sessions: SessionDiffLine[]
  weeks: WeekDiffLine[]
  holds: Array<{ from: string; to: string; label: string; disruptionId: string | null }>
  /** The raised week targets of the write, kept or clipped; absent when the write met none. */
  targets?: TargetDiffLine[]
  totals: {
    added: number
    removed: number
    changed: number
    weeksChanged: number
    runMinBefore: number
    runMinAfter: number
  }
  /** True when nothing was written: no session line, no week line and no hold. */
  empty: boolean
}
export type UndoReasonCode =
  | 'already-undone'
  | 'is-undo'
  | 'not-undoable'
  | 'window-passed'
  | 'plan-archived'
  | 'edited-since'
  | 'session-run'
  | 'safety-rule'
  | 'checklist'
export interface UndoReason {
  code: UndoReasonCode
  message: string
  sessionId?: string
  weekStart?: string
  disruptionId?: string
  rules?: string[]
  /** For `checklist`: the ids of the checks the restored plan does not pass, for tools and tests. */
  items?: string[]
}
export interface UndoState {
  available: boolean
  reasons: UndoReason[]
  undoneAt: string | null
}
/**
 * Why a line of a diff exists, in the words of the product (phase 3a design 8.5): the weekly
 * decision held or reduced the week, the runner made the change (an edit of one session, an undo),
 * the runner's own target for the week was kept, the plan
 * restarts after a break or follows the weeks after a race, a rest window holds the day, the next
 * quality session was shortened, the weekly build moved, the calendar moved the week to another
 * stage, or the figures the plan reads changed. Derived from the stored revision when it is served
 * (`attributeChange`, `shared/engine/revisionDiff.ts`); never stored.
 */
export type CauseCode =
  | 'owner-edit'
  | 'decision-hold'
  | 'decision-reduce'
  | 'owner-target-kept'
  | 'break-restart'
  | 'post-race'
  | 'disruption'
  | 'trim'
  | 'ramp'
  | 'phase-calendar'
  | 'state-update'
/**
 * The causes of every line of a revision's diff, most specific first and never empty: sessions by
 * their `externalId`, weeks by their Monday. A line is found by its key, not by its place in the
 * diff, so a surface that sorts or filters the lines keeps their causes.
 */
export interface RevisionCauses {
  sessions: Record<string, CauseCode[]>
  weeks: Record<string, CauseCode[]>
}
/** A revision as the API serves it: the stored row without its undo payload. */
export interface PlanRevisionView extends PlanRevision {
  /** Written by the scheduler, not by a request. */
  auto: boolean
  /** The weekly decision this revision acted on, when it acted on one. */
  decision: WeeklyDecision | null
  /** Null on revisions written before the revision model, and on those with nothing to show. */
  diff: PlanDiff | null
  /** The cause of each line of `diff`; null exactly when `diff` is null. */
  causes: RevisionCauses | null
  undo: UndoState
  seenAt: string | null
  /** On an 'undo' revision: the revision it reverted. */
  undoOf: string | null
  /** The rest window this revision created, changed or removed. */
  disruptionId: string | null
}
/**
 * `GET /api/brief` (phase 3a design 8.4): the Monday brief of one week. `facts` holds template ids
 * and slots, never prose (`shared/copy/briefRender.ts` writes the words). The brief has no seen
 * column: it is seen when the revision it describes is, or when it describes none.
 */
export interface BriefView {
  /** The Monday the brief opens. */
  weekStart: string
  /** The plan the brief was built from; null when it was built with none. */
  planId: string | null
  version: number
  /**
   * Built by a request before the weekly update ran, and reading today's plan. A provisional brief
   * of a week that is over reads as one whose update did not run (`facts.replan` is `not-run`).
   */
  provisional: boolean
  seen: boolean
  generatedAt: string
  facts: BriefFacts
  /** The revision the weekly update wrote, as the revision list serves it (undo state included). */
  revision: PlanRevisionView | null
  /** Later revisions of the plan within the brief's week, newest first; none for a provisional brief. */
  since: PlanRevisionView[]
  /** The Monday of the nearest earlier brief, or null. */
  prev: string | null
  /** The Monday of the nearest later brief, or null. */
  next: string | null
}
/** One brief in `GET /api/briefs`, enough for the history strip and Today's brief line. */
export interface BriefListItem {
  weekStart: string
  provisional: boolean
  seen: boolean
  generatedAt: string
  decision: BriefDecision['kind'] | null
  /** Set when the weekly update wrote no revision. */
  replan: BriefReplanCode | null
  /** The sessions the update changed. */
  changeCount: number
  /** The revision was undone. */
  undone: boolean
  nextKey: { date: string; kind: SessionKind; distanceEstimate: DistanceEstimate | null } | null
}
/**
 * One owner edit of one session (phase 3a design 9.4, 9.5): the six things the session sheet can
 * ask for, each checked by the same guards (`adjustCheck`, `shared/engine/adjust.ts`).
 *
 * - `move`: to another day of its own week.
 * - `swap`: the two sessions trade days; both must be in the same week and still to run.
 * - `swap-kind`: the next session of that kind in the week takes this one's prescription and the
 *   other way round; the days keep their places (the older "change the kind" edit).
 * - `shorten`: to fewer minutes. Never longer, never under the run minimum, nothing added to
 *   another day.
 * - `skip` and `restore`: a skipped session is not made up (G-6) and can be put back.
 */
export type PlanAdjustment =
  | { type: 'move'; date: string }
  | { type: 'swap'; withSessionId: string }
  | { type: 'swap-kind'; kind: SessionKind }
  | { type: 'shorten'; durationMin: number }
  | { type: 'skip' }
  | { type: 'restore' }
/** What a week reads as, for the before and after columns of a plan preview. */
export interface RebuildWeekFigures {
  phase: string
  isRecovery: boolean
  /** The week's running minutes, as the plan states them. */
  targetRunMin: number
  longRunMin: number
  runDays: number
  qualitySessions: number
  strengthSessions: number
  /** Whether the week is in the strength block (`strength-block`), whatever the sessions it asks for. */
  strengthBlock: boolean
}
/** One week of a plan preview; a side is null for a week the plan does not have on that side. */
export interface RebuildWeekRow {
  weekStart: string
  before: RebuildWeekFigures | null
  after: RebuildWeekFigures | null
}
/**
 * What `POST /api/plan/generate/preview` answers: the new plan a generate would build, read against
 * the plan in force from the current week on, and what the new plan replaces. Nothing is written.
 * The plan it replaces is archived by the generate, and `replaces.planId` is the one the restore
 * offer (`POST /api/plan/archived/:id/restore`) brings back, so the undo of a generate is the
 * restore of that plan. `hash` goes back as `expectHash` with the generate.
 */
export interface GeneratePreview {
  goalId: string
  goalName: string
  summary: string
  weeks: RebuildWeekRow[]
  unchangedWeeks: number
  /** The plan a generate archives; null when the runner has no plan. */
  replaces: {
    planId: string
    goalName: string
    sameGoal: boolean
    weeks: number
    /** Sessions of that plan already run and linked to an activity: they stay with the archived plan. */
    runsLinked: number
    /** Weeks from the current one on whose target the runner set by hand: not carried over. */
    editedWeeks: number
    /** Sessions from today on that the runner moved, shortened, swapped or skipped: not carried over. */
    editedSessions: number
  } | null
  warnings: EngineWarning[]
  blocked: boolean
  reasons: UndoReason[]
  hash: string
  today: string
}
/**
 * The options of a plan that a rebuild from today can change, for the same goal (ADR 0007, addendum
 * 2026-12-02). Each key is absent when the runner leaves that option as the plan holds it. A rebuild
 * redraws the weeks from today on the plan in force: past weeks, the revision log, the position in
 * the strength block and in the recovery cycle all stay. `recoveryCycle: 'auto'` hands the cycle
 * back to the plan, and `tidModel: 'pyramidal'` is the plan's own model (the key is then dropped).
 * The goal and its date are not here: they belong to the goal, and a goal write re-plans itself.
 */
export interface RebuildSettings {
  strengthSessions?: 0 | 1 | 2
  recoveryCycle?: RecoveryCycle | 'auto'
  tidModel?: 'pyramidal' | 'polarized'
  loadAppetite?: LoadAppetite
  method?: PresetId
}
/** The options of `RebuildSettings`, by name. */
export type RebuildOption = keyof RebuildSettings
/** What a week reads as, for the before and after columns of a rebuild preview. */
export interface RebuildWeekFigures {
  phase: string
  isRecovery: boolean
  /** The week's running minutes, as the plan states them. */
  targetRunMin: number
  longRunMin: number
  runDays: number
  qualitySessions: number
  strengthSessions: number
  /** Whether the week is in the strength block (`strength-block`), whatever the sessions it asks for. */
  strengthBlock: boolean
}
/** One week of a rebuild preview; a side is null for a week the plan does not have on that side. */
export interface RebuildWeekRow {
  weekStart: string
  before: RebuildWeekFigures | null
  after: RebuildWeekFigures | null
}
/**
 * What a rebuild preview adds to the diff: which options differ from the plan's, the weeks that
 * change from the current one on (the unchanged weeks only counted), and how much of the diff
 * would also be written by an update from the latest data with no option changed (`fromData`), so
 * the runner can tell the effect of the options from the effect of runs since the last update.
 * `noop` is true when no option differs: nothing would be written.
 */
export interface RebuildFacts {
  changed: RebuildOption[]
  noop: boolean
  weeks: RebuildWeekRow[]
  unchangedWeeks: number
  /**
   * The weeks whose own target (a hand edit or a review's) the write takes back as the plan's own
   * because a rule sets the week's figure under the new settings, a recovery week moved onto it
   * say. An undo gives the target back. Empty when every such target is kept.
   */
  releasedTargets: Array<{ weekStart: string; askedMin: number; nowMin: number }>
  fromData: { sessions: number; weeks: number } | null
}
/** The answer to `POST /api/plan/rebuild`: the revision it wrote, or null when no option differed. */
export interface RebuildResult {
  revision: PlanRevisionView | null
}
/**
 * What `POST /api/plan/preview` takes and `computeAction` builds (design 4.2). A discriminated
 * union on `type`: phase 3a adds adjust (E5-6) and the rest-window actions (E5-5) to it, each with
 * its own commit route and the same preview.
 */
export type PlanAction =
  | { type: 'replan' }
  | { type: 'rebuild'; settings: RebuildSettings }
  | { type: 'undo'; revisionId: string }
  | { type: 'adjust'; sessionId: string; adjustment: PlanAdjustment }
  | ({ type: 'disruption-create' } & DisruptionInput)
  | ({ type: 'disruption-update'; id: string } & DisruptionChange)
  | { type: 'disruption-remove'; id: string }
/**
 * Why an adjustment is refused or qualified. The first group holds when the session cannot be
 * changed at all (it is the race, in the past, linked, done or skipped, or not a run for a
 * shorten); the second names the limit a new arrangement breaks (availability, spacing, a rest
 * window, the session spike limit, the weekly target).
 */
export type AdjustGuardCode =
  | 'race-day'
  | 'past-session'
  | 'linked'
  | 'settled'
  | 'skipped'
  | 'not-shortenable'
  | 'other-week'
  | 'past-date'
  | 'no-partner'
  | 'partner-unavailable'
  | 'not-shorter'
  | 'below-minimum'
  | 'b2b-pair'
  | 'closed-day'
  | 'day-limit'
  | 'one-run-a-day'
  | 'hard-spacing'
  | 'long-run-between'
  | 'rest-window'
  | 'quiet-day'
  | 'day-cap'
  | 'spike'
  | 'weekly-cap'
/** An adjustment that would work where the one asked for does not, with the words for its button. */
export interface PlanSuggestion {
  label: string
  adjustment: PlanAdjustment
}
/**
 * A guard that refuses or qualifies an action (the move, swap and shorten guards of E5). `blocks`
 * refuses the commit; `warns` lets it through and says why it deserves a look. `message` is a fixed
 * template with its rule ids in `rules`; `suggest` is set where one alternative exists.
 */
export interface PlanGuardView {
  code: AdjustGuardCode
  message: string
  rules: string[]
  effect: 'blocks' | 'warns'
  suggest: PlanSuggestion | null
}
/** Minutes of running over a span of days, before a change and after it. */
export interface RunMinutes {
  before: number
  after: number
}
/**
 * What an action would do, from the same code that commits it (design 4.2). A refusal is
 * information, not an error: `blocked` says the commit would be refused and `reasons` says why.
 * `hash` covers `{ diff, headRevisionId, today }`; a commit that sends it back (`expectHash`) is
 * refused with `stale-preview` when any of the three has moved.
 */
export interface PlanPreview {
  action: PlanAction
  /** Empty when the action would change nothing, and when it is refused for a structural reason. */
  diff: PlanDiff
  /**
   * The minutes of runs still to come over the next 28 days, now and once the rows of `diff` are
   * written (`runMinutesAhead`). Null when no run is planned in those days before or after, and for
   * an owner edit of one session and an undo, which do not state it.
   */
  runMin: RunMinutes | null
  summary: string
  /** The engine's warnings for the plan the action leaves behind. */
  warnings: EngineWarning[]
  blocked: boolean
  /** Guards of an adjust action, the ones that refuse it first; empty for re-plan and undo. */
  guards: PlanGuardView[]
  /**
   * Why the commit would be refused: the structural undo reasons, or the checklist. An adjust
   * action is refused by its `guards` instead and leaves this empty.
   */
  reasons: UndoReason[]
  hash: string
  /** The local day the preview was built for. */
  today: string
  /** The week-by-week reading of a rebuild from today; absent for every other action. */
  rebuild?: RebuildFacts
}
/** The answer to an undo: the revision it wrote and the revision it reverted, as they now stand. */
export interface UndoResult {
  revision: PlanRevisionView
  target: PlanRevisionView
}
/**
 * The answer to `PUT /api/plan/load`: the position asked for, and the revision that recorded the
 * change, or null when the plan already held that position and nothing was written. The position
 * in effect, and why it differs from the one asked for, is read from the plan (`PlanWithSessions.load`).
 */
export interface LoadSettingResult {
  loadAppetite: LoadAppetite
  revision: PlanRevisionView | null
}
/** The answer to `POST /api/plan/raise`: the revision the raise wrote, with its undo state. */
export interface RaiseResult {
  revision: PlanRevisionView
}
/**
 * The answer to `PUT /api/plan/method`: the shape asked for, and the revision that recorded the
 * change, or null when the plan already held that shape and nothing was written. The shape in
 * effect, and why it differs from the one asked for, is read from the plan (`PlanWithSessions.method`).
 */
export interface MethodChangeResult {
  method: PresetId
  revision: PlanRevisionView | null
}
/**
 * The answer to `POST /api/plan/sessions/:id/adjust`. `allowed` is false when a guard blocks (a
 * dry run says so with 200; a commit answers 409 instead). `session` is the session as it stands
 * after a commit and as it would stand after a dry run; `revision` is null for a dry run and for an
 * adjustment that changes nothing. `hash` is the hash of the preview this answer was made from (a
 * dry run's is the one to send back as `expectHash` with the commit).
 */
export interface AdjustResult {
  allowed: boolean
  guards: PlanGuardView[]
  diff: PlanDiff
  session: PlanSession
  revision: PlanRevisionView | null
  hash: string
}
export interface PlanWithSessions extends PlanWithWeeks {
  weeks: PlanWeekView[]
  sessions: PlanSessionView[]
  feasibility: Feasibility | null
  warnings: EngineWarning[]
  checklist: ChecklistResult[]
  zones: ZoneSet | null
  /**
   * The load setting of the plan [rules g-8]: the position the plan was set to, the one that
   * applies today, and why they differ (held at steady, or capped at standard by age). Worked out
   * by the server from the plan's options and the runner's state, so a page shows it and never
   * recomputes it. Null for a version-1 plan.
   */
  load: LoadPosition | null
  /**
   * The method preset of the plan [rules P1 to P4]: the one it was generated with (`requested`,
   * `default` when none was chosen), the one that applies today (`effective`) and why they differ
   * (`reason`: a goal class the preset does not name, a persistent hold of the load setting, a
   * novice, or a plan with no base week). Worked out by the server from the plan's options, goal
   * and stored weeks and the runner's state, as `load` is, so a page shows it and never recomputes
   * it. Null for a version-1 plan.
   */
  method: MethodPosition | null
  /**
   * The recovery cycle the runner chose for the plan [rules E3]. Null when none was chosen, so the
   * plan decides it (2:1 for a new or low-frequency runner, 3:1 otherwise), and for a version-1
   * plan. Regenerate starts from it.
   */
  recoveryCycle: RecoveryCycle | null
  /**
   * The strength sessions a week the plan was generated with (`options.strengthSessions`). Null when
   * none was chosen, so the profile's preference decided it, and for a version-1 plan. Regenerate
   * starts from it.
   */
  strengthSessions: 0 | 1 | 2 | null
  /**
   * The strength sessions a week of the block asks for as the plan reads them now: the runner's
   * choice, else the default of the goal and the profile (`requestedStrength`). Absent on a copy
   * kept before the field and for a version-1 plan; the rebuild sheet starts from it.
   */
  strengthSessionsInUse?: number
  /** The intensity model the plan holds (`options.tidModel`); absent means the plan's own. */
  tidModel?: 'pyramidal' | 'polarized'
}
/** The `details` of the 409 that `POST /api/goals/:id/activate` answers while a plan follows another goal. */
export interface ActivateRequiresPlan {
  requires: 'replacePlan'
  planGoalId: string
  planGoalName: string
}
/** One archived plan, for `GET /api/plan/archived`; `reason` says why it is not `restorable`. */
export interface ArchivedPlanView {
  id: string
  goalId: string
  goalName: string
  /** Monday of the race week, YYYY-MM-DD. */
  raceWeekStart: string
  /** When the plan was archived: an ISO 8601 instant. */
  archivedAt: string
  restorable: boolean
  reason: string | null
}
/**
 * What `POST /api/plan/archived/:id/restore` answers. The plan is restored either way; `replanned`
 * is false when the update that follows a restore was blocked, and `message` says why.
 */
export interface RestorePlanResult {
  planId: string
  goalId: string
  replanned: boolean
  message: string | null
}
/** Why a runner reports a window of rest or limited running [rule J9]. */
export type DisruptionReason =
  'illness-above-neck' | 'illness-below-neck' | 'niggle' | 'short-on-time' | 'travel'
/** `rest` holds running; `limited` caps the longest run of each day (`maxRunMin`). */
export type DisruptionMode = 'rest' | 'limited'
/**
 * Where a date lies against a window, computed by `windowPhase`: before it (`upcoming`), inside it
 * (`resting`, or `limited` when short runs are allowed), the symptom-free wait after an illness
 * (`rest-gate`), easy running only (`easy-only`), the weeks held to the restart fraction
 * (`returning`) and past all of it (`done`).
 */
export type DisruptionPhase =
  'upcoming' | 'resting' | 'rest-gate' | 'easy-only' | 'limited' | 'returning' | 'done'
/** `active` is in force; `undone` was withdrawn, by its removal or by the undo that created it. */
export type DisruptionStatus = 'active' | 'undone'
/**
 * What a runner reports to open a window (`POST /api/plan/disruptions`, and the preview action
 * `disruption-create`). The body rules are `validateDisruption`'s: illness is rest only, `limited`
 * needs `maxRunMin`, only a niggle takes area, pain and gait change.
 */
export interface DisruptionInput {
  reason: DisruptionReason
  mode: DisruptionMode
  startDate: string
  endDate: string
  maxRunMin?: number | null
  area?: string | null
  pain?: number | null
  gaitChange?: boolean
  /** The runner's own words; never read by the engine. */
  note?: string | null
}
/** What `PATCH /api/plan/disruptions/:id` changes: a window is extended, shortened or re-capped. */
export interface DisruptionChange {
  endDate?: string
  maxRunMin?: number | null
}
/** A stored window of rest or limited running (design 9.3). */
export interface Disruption {
  id: string
  reason: DisruptionReason
  mode: DisruptionMode
  startDate: string
  endDate: string
  maxRunMin: number | null
  area: string | null
  pain: number | null
  gaitChange: boolean
  note: string | null
  status: DisruptionStatus
  createdAt: string
  updatedAt: string
}
/**
 * A window as `GET /api/plan/disruptions`, `GET /api/today` and the commit routes serve it, with
 * what the engine says about it for the viewed date (`windowPhase`, `disruptionPlan`).
 */
export interface DisruptionView extends Disruption {
  /** Where the viewed date lies against the window. */
  phase: DisruptionPhase
  /** The first day running is allowed. */
  runFrom: string
  /** The first day hard sessions are allowed. */
  qualityFrom: string
  /**
   * The most minutes the return week may hold, from the J7 fraction of the week before the break;
   * null when the window holds running for under `j7.tier1Days` days or no week before is known.
   */
  returnWeekMin: number | null
  /**
   * True while a niggle window is open and the latest check-in does not report focal bone pain: the
   * page then says that easy cycling or pool work is an option (rule J11). Never for illness,
   * short-on-time or travel windows.
   */
  crossTraining: boolean
}
export type TodayAdvice = 'as-planned' | 'downgrade-easy' | 'rest'
/**
 * The heat read of the day's main run. Every field is null (and `hotForSteering` false) when the
 * run has no forecast or the day stays inside the optimum band. `wbgtC` is the peak when it is a
 * WBGT reading; `index` says which index the peak is on, `coolerValue` is that index around the
 * cooler start.
 */
export interface TodayHeat {
  wbgtC: number | null
  note: string | null
  coolerHour: string | null
  /** Hour of day, 0-23, of the warmest hour inside the daylight window. */
  peakHour: number | null
  coolerValue: number | null
  index: 'wbgt' | 'air-temperature' | null
  /** The one test every surface steers by (`isHotForSteering`). */
  hotForSteering: boolean
  /**
   * True when Today says what counts as a heat day (rule I8): the race is expected warm, the heat
   * block is open and the days counted since it opened are fewer than the block asks. A yes or a
   * no, never a count of days.
   */
  heatDays: boolean
}
export interface TodayView {
  /** The viewed day: today, or a day ahead for a preview (`coach.preview`). */
  date: string
  /** The runner's IANA zone: "today" is its calendar day, whatever the device clock says. */
  tz: string
  sessions: Array<{ session: PlanSessionView; advice: TodayAdvice; reasons: string[] }>
  heat: TodayHeat
  checkin: Checkin | null
  readiness: ReadinessSnapshot
  unrated: Activity[]
  /** The coach view: readiness, hero, week, race, health and slots. */
  coach: TodayCoach
  /**
   * Set by the service worker, never by the server: this answer is the phone's saved copy, served
   * because the network did not answer in time (ADR 0012). The page says so (`OfflineNote`).
   */
  servedFromCache?: true
}
// ---- Today as a coach (phase 3a, section 7) ----------------------------------------------------
// The pure pieces are `readinessSignals`, `readinessVerdict`, `rangeLabel`, `weekStrip` and
// `isoDateInZone`; the service composes them into `TodayCoach` (E2-4). Sentences are never kept in
// these types: a signal, a verdict and a health note hold a template id and its slots, and
// `renderFact` (`shared/copy/templates.ts`) writes the words in the runner's units.

/** The readings a readiness signal can come from, in the order the list leans on them. */
export type ReadinessSignalCode = 'illness' | 'pain' | 'hrv' | 'resting-hr' | 'sleep' | 'checkin'
/** One reading behind the verdict. `noted` is set for a reading the verdict leans on. */
export interface ReadinessSignal extends Pick<InputFact, 'template' | 'slots'> {
  code: ReadinessSignalCode
  noted: boolean
}
export type ReadinessVerdictCode =
  'ready' | 'low-stays' | 'low-plan-stays' | 'easy' | 'rest' | 'lighter-week' | 'no-signals'
/** The one line that says what readiness means for today. */
export interface ReadinessVerdict extends Pick<InputFact, 'template' | 'slots'> {
  code: ReadinessVerdictCode
}
/**
 * What the verdict names while a window is open and readiness has nothing to add: the day's state,
 * not "Ready as planned." (`windowVerdict`). The engine never produces these.
 */
export type WindowVerdictCode = 'window-rest' | 'window-limited' | 'window-easy' | 'window-return'
/** The verdict Today's payload carries: the engine's, or the name of the day under a window. */
export interface TodayVerdict extends Pick<InputFact, 'template' | 'slots'> {
  code: ReadinessVerdictCode | WindowVerdictCode
}
/**
 * How wide a race prediction has to be (`rangeLabel`): the least half-width the interval may
 * have, the rules that set it and the evidence grade of that floor. `wide` marks the ultra floor
 * [L4], where the range is wide on purpose.
 */
export interface RangeLabel {
  wide: boolean
  /** Percent of the predicted time. */
  minHalfWidthPct: number
  rules: string[]
  grade: Grade
}
/** A session's targets plus the climbing line, as the hero shows them. */
export interface TodayTarget extends ResolvedTargets {
  climbNote: string | null
}
export interface TodayHero {
  /** The session as planned. */
  session: PlanSessionView
  advice: TodayAdvice
  reasons: string[]
  /**
   * The J3 downgrade of `session`; set only for the advice `downgrade-easy`. It carries no
   * distance estimate, as it carries no distance: an eased day is run by time.
   */
  eased: PlanSessionView | null
  /** Targets of the session as it will be run (the eased one when there is one); null for rest. */
  target: TodayTarget | null
  /** The logged run linked to the session. */
  linkedRun: Activity | null
  /** The day's other sessions (strength, mobility). */
  others: PlanSessionView[]
}
/**
 * How a day of the week strip reads. A past day whose run is still to be done and has no logged
 * run is `unlogged` ("planned, no run logged"); the strip has no wording for a miss.
 */
export type WeekStripMark = 'done' | 'partial' | 'skipped' | 'planned' | 'unlogged' | 'free'
export interface WeekStripDay {
  date: string
  mark: WeekStripMark
  isToday: boolean
  /** Run minutes logged on the day. */
  runMin: number
  /**
   * Minutes of a logged race on the day. It is not in `runMin` (the week's totals count runs only),
   * and the day's mark and bars count it, because a race is run. Absent in an answer the phone kept
   * from before the field existed.
   */
  raceMin?: number
  /** Every session of the day, in order; a tap on the day opens them. */
  sessions: PlanSessionView[]
}
export interface WeekStrip {
  /** Monday. */
  weekStart: string
  /** Seven days, Monday first. */
  days: WeekStripDay[]
  /** Run minutes logged this week. */
  runMin: number
  /**
   * The plan week's target; null outside the plan. For a week run past its plan this is the planned
   * figure, not the minutes the engine raised the stored target to.
   */
  targetRunMin: number | null
  /** The week was run past its plan and taken as run (`PlanWeek.overshoot`). */
  overshoot: boolean
  /** The advisory split of what is left through Sunday; null without a target. */
  remaining: { remainingMin: number; remainingDays: number; perDayMin: number | null } | null
  /** The distance of the week's planned runs (`weekDistanceEstimateM`); null when none can be said. */
  distanceEstimateM: number | null
}
/** One point of the goal course's coarse profile: metres from the start and metres above the start. */
export interface CourseSilhouettePoint {
  distanceM: number
  relM: number
}
export interface TodayRace {
  goalId: string
  name: string
  targetDate: string
  dateProvisional: boolean
  daysToRace: number
  /** The race distance in metres; null when the goal has none. */
  distanceM: number | null
  /** Null when the athlete's state supports no source, or the goal has no distance. */
  prediction: Pick<
    Prediction,
    'method' | 'predictedSec' | 'lowSec' | 'highSec' | 'trainingSince' | 'trainingWidened'
  > | null
  /** How wide the range has to be; null when the goal has no distance. */
  range: RangeLabel | null
  /**
   * The course's relative elevation at the runner's course points and the finish
   * (`courseSilhouettePoints`); null when the course has no climb or descent to draw. Absent in an
   * answer the phone kept from before the field existed.
   */
  course?: CourseSilhouettePoint[] | null
}
/** A note from a registered producer (sync paused, weekly update not run, ...). */
export interface HealthNote extends Pick<InputFact, 'template' | 'slots'> {
  code: string
  /** Where the note leads, or null. */
  href: string | null
}
export interface TodayHealth {
  possibleDuplicates: number
  pastUnconfirmedWeeks: number
  lastWeekReady: boolean
  notes: HealthNote[]
}
/** What the window routes answer: the window as it now stands and the revision that wrote it. */
export interface DisruptionResult {
  disruption: DisruptionView
  revision: PlanRevisionView
}
/**
 * The disruption slot (design 9.6): the windows the band is about, else an offer to set one. Null
 * when there is neither.
 */
export interface DisruptionSlot {
  /**
   * Every window open on the viewed day, one line each in the band, oldest first (an illness and an
   * injury are independent windows with their own dates); else the next one ahead; empty when
   * there is none (`bandWindows`).
   */
  windows: DisruptionView[]
  /**
   * True when no window is open and either today's check-in reports illness or pain at or above
   * `pain.flagScore`, or the check-ins of the last `pain.repeatDays` days report one area on
   * `pain.repeatReports` days, or a run of today or yesterday on a long or back-to-back day was
   * rated at or above it (rule J11): the page offers a rest window and creates nothing by itself.
   */
  offer: boolean
  /**
   * Why the offer is made: today's check-in, a repeated area, or pain rated on a long or
   * back-to-back run. Null without an offer.
   */
  offerReason?: 'check-in' | 'pain-repeat' | 'run-pain' | null
  /**
   * The rating behind a `run-pain` offer and the area from the check-ins of the two days (empty
   * when they name none), which the sheet fills in. Null otherwise.
   */
  runPain?: { area: string; pain: number } | null
  /**
   * The repeated area behind a `pain-repeat` offer, which the sheet fills in: the area in the
   * runner's words, the days with a report, the look-back and the highest pain. Null otherwise.
   */
  repeat?: {
    area: string
    reports: number
    days: number
    pain: number
  } | null
}
/**
 * The `watch` slot: the run sessions of the viewed day as `GET /api/wrist/status` lists them, so
 * the line on Today and the chip on Plan word a session the same way. The page picks the hero's
 * session by `sessionId`. The slot is null while sending is off and on a day with no run.
 */
export interface TodayWatch {
  items: WristItem[]
}
/**
 * What the named Today slots hold. Each owning epic gives its slot a type (disruption E5, fuel
 * and fuelPrompt E6, watch E1, brief E4); until then a slot is null and takes no height.
 */
export interface TodaySlots {
  disruption: DisruptionSlot | null
  /** The fuel targets of the viewed day and the day after (E6); null when no run carries one. */
  fuel: TodayFuel | null
  /** Where the viewed day's runs stand on their way to the watch (E1); null while sending is off. */
  watch: TodayWatch | null
  /**
   * The stored brief of the server's current week, as `GET /api/briefs` serves it (E4); null when
   * the week has none yet. The brief line reads it from here and asks for nothing.
   */
  brief: BriefListItem | null
  /** Recent runs that wait for a fuel log (E6); null when none does. */
  fuelPrompt: TodayFuelPrompts | null
  /**
   * The workout of the viewed day's strength session (E14-6, strength design 11.1), derived on read
   * from the plan, the saved setup and the logs: loads in grams, the reasons as data. Null on a day
   * with no strength session and on a day of the illness rest phase, which withdraws the session as
   * it does a run. It is no budgeted slot: the hero and the "Also today" line render it.
   */
  strength: StrengthWorkout | null
  /**
   * The offer to set up strength (design 6.1): the first strength session still to be done within
   * 7 days while the setup is not saved, else null. It does not depend on the viewed day. The
   * `fuelPrompt` frame below the fold holds its card; it has no slot of its own.
   */
  strengthSetup: StrengthSetupOffer | null
  /**
   * The race plan for the viewed day (rule H14, ADR 0018), cut from the plan `GET /api/race/plan`
   * serves: days to the race, the K6 carbohydrate line from two days before, and the block the
   * race-day sheet shows (effort, fuel, fluid, safety card). Null outside race week
   * (`r1.raceWeekCardDays` days before the race, the race day included), for a goal that is not an
   * ultra and once the race is over. It is no budgeted slot: the card sits in the week group below
   * the fold.
   */
  race: RacePlanSummary | null
  /**
   * The road race plan for the viewed day (rule H15, ADR 0023): the half marathon's and the
   * marathon's counterpart of `race`, cut from `RacePlanView.road`. Optional because a Today payload
   * kept before it has no such key; `race` stays null for a road goal, so a shell built before it
   * shows what it showed.
   */
  roadRace?: RoadRacePlanSummary | null
}
/** Why `GET /api/race/plan` has no plan (the ultra plan, `plan`) to give. */
export type RacePlanReason = 'no-goal' | 'no-distance' | 'not-ultra' | 'race-over'
/** The answer of `GET /api/race/plan`: the plan, or null with the reason. */
export interface RacePlanView {
  plan: RacePlan | null
  reason: RacePlanReason | null
  /**
   * The road race plan (rule H15, ADR 0023) of a 10 km, half marathon or marathon goal. Absent in a
   * copy the phone kept before it and for an ultra; null when the goal has none. `reason` explains
   * `plan` (the ultra plan) only, so a road goal keeps `plan: null` and `reason: 'not-ultra'`.
   */
  road?: RoadRacePlan | null
  /**
   * The course's relative elevation at the runner's course points and the finish
   * (`courseSilhouettePoints`), for the profile on the Race page; null when the course has no climb
   * or descent to draw. Absent without a plan, and in a copy the phone kept from before the field.
   */
  course?: CourseSilhouettePoint[] | null
  /**
   * Set by the service worker, never the server, on the phone's own copy (ADR 0012, addendum): the
   * answer was kept earlier and is served because the network did not answer.
   */
  servedFromCache?: true
  /** The ISO time the copy was kept; set with `servedFromCache`. */
  savedAt?: string
}
/**
 * The answer of `GET /api/paces` (rule C9, ADR 0020): the easy pace, the events and the test, and
 * the row of the custom course when the request named one. The zones are `GET /api/zones`.
 */
export interface MyPacesView extends MyPaces {
  custom: EventRow | null
}
/** One course point of the goal race, as the runner entered it (rule H14, ADR 0018). */
export type RaceCheckpointRow = CheckpointInput
/** The answer of `GET` and `PUT /api/race/checkpoints`: the current goal's rows, start first. */
export interface RaceCheckpointsView {
  /** The goal the rows belong to; null when the runner has no goal. */
  goalId: string | null
  /** The goal's distance in metres; the finish is implicit, so a row sits below it. */
  distanceM: number | null
  checkpoints: RaceCheckpointRow[]
}
/** The strength session that makes Today offer "Set up strength". */
export interface StrengthSetupOffer {
  sessionId: string
  date: string
}
export interface TodayCoach {
  /** ISO instant the payload was composed. */
  generatedAt: string
  /** True for a day after today: no verdict, no signals, nothing written. */
  preview: boolean
  verdict: TodayVerdict | null
  /**
   * At most `SIGNAL_LIMIT`, noted readings first. The illness reading is left out while the band
   * holds the illness window (`bandOwnsIllness`).
   */
  signals: ReadinessSignal[]
  /** Null when the day has no session. */
  hero: TodayHero | null
  /** The next session after the viewed day. */
  next: PlanSessionView | null
  weekStrip: WeekStrip | null
  race: TodayRace | null
  health: TodayHealth
  /** The runner's windows that are not over on the viewed date (a window tomorrow is `upcoming`). */
  disruptions: DisruptionView[]
  slots: TodaySlots
  /**
   * What a runner with no session today and none to come is asked to do first (FH1a): the engine's
   * start-path check (`firstActionFor`). Absent when a session exists, and in an older copy.
   */
  firstAction?: FirstAction
}
/** A proposed zone change that the owner accepts or declines; `id` is stable for one proposal. */
export type ZoneProposalView = ZoneProposal & { id: string }
export interface PredictionView {
  prediction: Prediction | null
  log: Array<{
    id: string
    goalId: string
    createdAt: string
    /** Monday of the local week the entry belongs to; the log holds one entry per week. */
    weekStart: string
    /** The local day the prediction was made. */
    loggedOn: string
    method: string
    predictedSec: number
    lowSec: number
    highSec: number
    actualSec: number | null
  }>
}
/** A recorded race result, with how many weekly predictions it was compared with (design 11.4). */
export interface RaceResultView {
  id: string
  goalId: string
  activityId: string | null
  date: string
  distanceM: number
  gainM: number | null
  outcome: RaceOutcome
  /** Official finish time; null for a did-not-finish. */
  timeSec: number | null
  note: string | null
  /** Weekly predictions scored against this result; 0 for a did-not-finish. */
  scoredPredictions: number
  /** This save retyped the linked activity from a run to a race; false when it was a race already. */
  activityMarkedAsRace: boolean
}
/**
 * One goal race in the track record: its result and the scored weekly predictions. The stored
 * fields of the result (`gainM`, `activityId`, `note`; the finish time is `resultSec`) are here so
 * a sheet that edits the result starts from them without a second request.
 */
export interface TrackRecordRace extends RaceScore {
  goalId: string
  goalName: string
  distanceM: number
  gainM: number | null
  /** The activity the result is linked to, or null when it is not linked. */
  activityId: string | null
  note: string | null
}
/** GET /api/predictions/record: races newest first, and the summary across them (design 11.4). */
export interface TrackRecordView {
  races: TrackRecordRace[]
  summary: RecordSummary
}

/**
 * What the training advice reads (`StateView.inputs`): the size of each window, how many rows fall
 * in it and the latest day among them. Activities count without flagged duplicates, which the
 * engine leaves out; `flaggedDuplicates` says how many it left out.
 */
export interface StateInputs {
  activities: {
    windowDays: number
    count: number
    latest: string | null
    flaggedDuplicates: number
  }
  wellness: { windowDays: number; count: number; latest: string | null }
  reviews: { windowWeeks: number; count: number }
}
/** GET /api/state: the cached picture of the athlete on the server's day (ADR 0009). */
export interface StateView {
  /** The data version the picture was built at: `<boot>.<writes>.<external>`. */
  version: string
  /** The runner's day the picture is for. */
  asOf: string
  /** When the picture was built, as an instant. */
  builtAt: string
  /** The parameter registry version the engine ran with. */
  paramsVersion: string
  state: AthleteState
  zones: ZoneSet
  readiness: ReadinessSnapshot
  /** The active plan's goal, else the active goal, else null (`currentGoalFor`). */
  goal: Goal | null
  /** The active version-2 plan, without its weeks and sessions. */
  plan: Plan | null
  /** The prediction for `goal` from the athlete's own data; null without a distance or a source. */
  prediction: Prediction | null
  inputs: StateInputs
}
/** One hour of the cached home forecast, in GMT. */
export interface ForecastHour {
  /** The hour, `YYYY-MM-DDTHH:00:00Z`. */
  time: string
  tempC: number | null
  dewPointC: number | null
  humidityPct: number | null
  windKph: number | null
  /** Shortwave radiation in W/m2; null for an hour the model sent none for (and for older cache rows). */
  shortwaveWm2: number | null
}
/** GET /api/weather/forecast: the cached seven-day forecast at home. */
export interface ForecastView {
  hours: ForecastHour[]
  /** When the hours were fetched, as an instant. */
  fetchedAt: string
  /** True once the hours are more than an hour old; a refresh is already on its way. */
  stale: boolean
}
/** GET /api/research/params: the parameter registry, for the why drawer. */
export interface ResearchParams {
  version: string
  params: Array<Param<unknown>>
}
// ---- Fuel lab (phase 3a, section 10; ADR 0011) ------------------------------------------------

export type FuelProductKind = 'gel' | 'drink' | 'chew' | 'bar' | 'food' | 'electrolyte' | 'other'

/** One product of the runner's own list, with the amounts in one serving. */
export interface FuelProduct {
  id: string
  name: string
  kind: FuelProductKind
  /** What one serving is, such as "1 gel" or "500 mL bottle". */
  servingLabel: string
  /** Grams of carbohydrate in one serving. */
  carbsG: number
  sodiumMg: number | null
  kcal: number | null
  /** More than one transportable carbohydrate, such as glucose and fructose. */
  multiCarb: boolean
  /** Archived products stay readable in old logs and leave the pick list. */
  archived: boolean
}

/** The fuel switches. A change reaches the plan at the next weekly re-plan. */
export interface FuelSettings {
  /** Opens the rungs from the first higher tier up to the second. */
  optIn90: boolean
  /** Opens the rungs above the second tier; needs `optIn90` and a tolerated run at the second tier. */
  optInAdvanced: boolean
  /** A diagnosed gut condition: the ladder stays at the floor and the gut-training block is removed. */
  giDisease: boolean
  /** The gut-training block before the taper. */
  gutBlock: boolean
}

/** One thing eaten on a run as the log kept it when saved; a later product edit leaves it alone. */
export interface FuelLogItem extends FuelItem {
  /** The product it was taken from; null for "something else". */
  productId: string | null
}

/** A fuel log as the API serves it. */
export interface FuelLogView {
  id: string
  activityId: string
  /** "Not this time": the run does not count toward the ladder. */
  skipped: boolean
  items: FuelLogItem[]
  fluidMl: number | null
  /** Sodium the runner reports taking, in milligrams, beyond what the products add up to. */
  sodiumMg: number | null
  /** 0 to 4; null only for a skipped log. */
  gut: number | null
  /** 0 to 4. */
  nausea: number | null
  /** The runner's own answer to "it was hot"; null means the run's weather decides on every replay. */
  hot: boolean | null
  notes: string | null
  /** What the replay made of this run, derived on every read and never stored. */
  step: LadderStep
  /** "Counted toward your ladder." or the reason this run did not count. */
  counts: string
}

/** The answer to a write on a fuel log: the log, the ladder replayed after it and the toast. */
export interface FuelLogResult {
  /** Null after a delete. */
  log: FuelLogView | null
  /** The replayed ladder; `steps` holds the latest few. */
  ladder: LadderResult
  /** What the run did to the ladder, such as "Tolerated at 60 g/h. Next long run: 70 g/h."; null after a delete. */
  message: string | null
}

/** The planned run a fuel target belongs to. */
export type FuelSessionRef = Pick<PlanSession, 'id' | 'date' | 'kind' | 'title' | 'durationMin'>

/** The fuel target of one planned run with the words around it (design 10.4, 10.6). */
export interface FuelTargetView {
  session: FuelSessionRef
  target: FuelTarget
  text: FuelTargetText
}

/** A recent run that has no fuel log yet and is long enough to count (design 10.4). */
export interface FuelPrompt {
  activityId: string
  date: string
  startTime: string | null
  durationSec: number
  distanceM: number | null
  /** Counted from the shorter length of a gut-training week. */
  block: boolean
}

/** `GET /api/today` slot `fuel`: the targets of the viewed day and the day after, in date order. */
export interface TodayFuel {
  targets: FuelTargetView[]
  /** The safety card about drinking too much, which goes wherever fuel does; stronger in heat. */
  eah: EahCard
}

/** `GET /api/today` slot `fuelPrompt`: unlogged runs of the last days, newest first, at most three. */
export interface TodayFuelPrompts {
  prompts: FuelPrompt[]
}

/**
 * The gut-training block as the plan stores it: `none` when the plan has no such weeks (a shorter
 * goal, or a switch not yet applied), `planned` when it has, `off` when the runner switched it off,
 * `locked` for a diagnosed gut condition. Switching it off or locking it removes the weeks at the
 * next re-plan; until then `removalPending` is true.
 */
export type FuelBlockState = 'none' | 'planned' | 'off' | 'locked'

export interface FuelBlockView {
  state: FuelBlockState
  /** Mondays of the weeks that carry the `gut-training` flag in the stored plan. */
  weeks: string[]
  /** First Monday and last Sunday of the block; null without weeks. */
  from: string | null
  to: string | null
  removalPending: boolean
  /** What may be said about gut training and what may not (rule H7). */
  lines: string[]
}

/** One row of the lab's history: a log with the sentence the replay gave its run. */
export interface FuelHistoryRow {
  log: FuelLogView
  /** What the run did to the ladder, or why it did not count. */
  note: string
}

/** `GET /api/fuel`: everything the Fuel lab shows; the stable surface for E11 and E12. */
export interface FuelLabView {
  settings: FuelSettings
  /** The replayed ladder; `steps` holds the latest few. */
  ladder: LadderResult
  /** How long the highest tolerated rate (before the H7 duration floor) has held, from every logged run (rule H7, FT1); display only. */
  raceRate: RaceRateHold
  /** The target of the next planned run that can carry one; null when no such run is planned. */
  next: FuelTargetView | null
  block: FuelBlockView
  /** Live products; archived ones come from `GET /api/fuel/products?archived=1`. */
  products: FuelProduct[]
  /** The latest logs of runs that count in the replay, newest first. */
  history: FuelHistoryRow[]
  prompts: FuelPrompt[]
  /**
   * The referral lines (rule H7, GR1) when the ladder's stop is in force and no gut condition is
   * set; null otherwise.
   */
  referral: string[] | null
  /** The safety card about drinking too much; the stronger variant for a long goal or in heat. */
  eah: EahCard
  disclaimers: {
    general: string
    /** The clinician line for a diagnosed gut condition; null without one. */
    gutCondition: string | null
  }
}
export interface Screening {
  id: string
  date: string
  kind: 'reds'
  answers: Record<string, boolean | string | number | null>
  flags: number
  createdAt: string
}
/** `line` is null for a skipped duplicate, because an ImportRow carries no line number. */
export interface ImportReportRow {
  line: number | null
  reason: string
}
export interface ImportBatch {
  id: string
  userId: string
  source: ActivitySource
  fileName: string | null
  rowCount: number
  accepted: number
  skippedDuplicate: number
  skippedInvalid: number
  errors: ImportReportRow[]
  createdAt: string
}
// ---- Health notice before a first plan (FS1) -----------------------------------------------------

/**
 * `GET /api/plan-notice`. `required` is the server's own gate: a runner with no plan yet and no
 * stored confirmation of the current version, or one whose profile birth year makes them under 18
 * (`age: 'under'`, no plan is generated). A runner who already has a plan is never `required`; the
 * Profile shows the notice once, from `confirmedAt === null`.
 */
export interface PlanNoticeView {
  /** `PLAN_NOTICE_VERSION` of the words the server holds now. */
  version: number
  /** The version the runner confirmed, or null. */
  confirmedVersion: number | null
  /** When the confirmation was stored (ISO instant), or null. */
  confirmedAt: string | null
  /** Whether plan generation is shut now: the notice is unconfirmed, or the runner is `under`. */
  required: boolean
  /** `ask`: the confirmation includes "I am 18 or older". */
  age: 'under' | 'ask' | 'ok'
}

export interface PlanNoticeConfirm {
  version: number
  /** The runner's statement "I am 18 or older"; required when the view says `age: 'ask'`. */
  ageConfirmed?: boolean
}

export type ApiErrorCode =
  | 'validation'
  | 'unauthorized'
  | 'auth.password-change-required'
  | 'not_found'
  | 'conflict'
  | 'internal'
  | 'places.unavailable'
/** Validation details are `{ issues: ValidationIssue[] }`. */
export interface ValidationIssue {
  path: string
  message: string
}
export interface ApiErrorBody {
  /** `ref` is the request id (the `x-request-id` header); present on a 5xx only. */
  error: { code: ApiErrorCode; message: string; details?: unknown; ref?: string }
}

// ---- Strength (phase 3b, section 5.1; ADR 0014) -------------------------------------------------
//
// The prescription of a strength session is derived on every read by `workoutFor`
// (`shared/engine/strength.ts`, task E14-4); nothing below is stored on a `PlanSession`. Every
// surface renders the one `StrengthWorkout`.

export type StrengthTemplate =
  'ramp-in' | 'heavy' | 'lighter-week' | 'maintenance' | 'taper' | 'return'

/** What a part of a strength session is for: the lifts take `knee`, `hip` and `calf`. */
export type Slot = 'knee' | 'hip' | 'calf' | 'plyo' | 'trunk'

/**
 * An item of the equipment checklist (design 6.2), and the "implement" a load is for. Bodyweight
 * needs no entry and is `null` where an implement is expected. One calf machine covers the standing
 * and the seated raise, because the checklist asks for one.
 */
export type EquipmentKind =
  | 'barbell'
  | 'dumbbells'
  | 'kettlebells'
  | 'bands'
  | 'step'
  | 'leg-press'
  | 'calf-machine'
  | 'leg-curl'

/** A uniform ladder (a barbell, a machine) or the list of loads there are (dumbbells, kettlebells). */
export type LoadSteps = { minG: number; stepG: number; maxG: number | null } | { loadsG: number[] }

/**
 * One item of the saved equipment (design 6.2), in grams. `StrengthSettings.equipment` holds a JSON
 * list of these, at most one of each kind.
 *
 * - `barbell`: the bar, and the smallest jump (a pair of the smallest plates); the bar, plates and a
 *   rack count as one item.
 * - `dumbbells`, `kettlebells`: the weights available, as a ladder or a list.
 * - `leg-press`, `calf-machine`, `leg-curl`: the weight step and the top of the stack.
 * - `bands`, `step`: nothing is tracked.
 */
export type EquipmentConfig =
  | { kind: 'barbell'; barG: number; jumpG: number }
  | { kind: 'dumbbells' | 'kettlebells'; loads: LoadSteps }
  | { kind: 'leg-press' | 'calf-machine' | 'leg-curl'; stepG: number; maxG: number }
  | { kind: 'bands' | 'step' }

export interface StrengthWorkout {
  sessionId: string
  date: string
  template: StrengthTemplate
  variant: 'A' | 'B'
  /** Week k of n of the block; null outside the block. */
  block: { week: number; of: number; rampInWeeks: number } | null
  /** The session's planned minutes, a budget; the workout may finish sooner. */
  budgetMin: number
  /** False until the runner has saved the setup: the workout is then built for bodyweight only. */
  setupSaved: boolean
  lifts: WorkoutLift[]
  plyo: PlyoDose | null
  trunk: WorkoutLift[]
  rules: string[]
}

export interface WorkoutLift {
  exerciseId: string
  slot: Slot
  /** The equipment the load is for; null for bodyweight. */
  implement: EquipmentKind | null
  sets: number
  /** Reps, seconds or contacts, by the exercise's measure. */
  range: { min: number; max: number }
  /** The count to aim at in each set. */
  targets: number[]
  loadG: number | null
  /**
   * The loads the equipment can make, so a stepper and a suggestion stay on them. Present for any
   * implement that carries a load, also when the load starts at none (a movement that takes an
   * added load if any); null for bodyweight, a band and a hold.
   */
  steps: LoadSteps | null
  /** Reps in reserve to leave; null for exercises without an effort target. */
  rir: { min: number; max: number } | null
  change: 'start' | 'increase' | 'hold' | 'reduce' | 'return' | 'variation' | 'lighter-day'
  /** On a lighter day, the load the progression would otherwise have asked for. */
  usualLoadG: number | null
  basis: SuggestionBasis
  /**
   * What the rules read to give this load (design 10.5): the sessions of the exercise in the lift's
   * implement and window, and the estimate. An explanation names these and no other history, so it
   * cannot differ from the number beside it.
   */
  evidence: LiftEvidence
}

/**
 * Where the workout of a day was taken from (design 9.1): the planned strength session of that day,
 * else the next planned one, else a session of that day's week. Of that last one the design says "the
 * maintenance template of that week", read as the week's own template and budget: maintenance outside
 * a block, and the template of a block, taper or return week inside one.
 */
export type StrengthWorkoutSource = 'planned' | 'next-planned' | 'maintenance'

/**
 * The answer to `GET /api/strength/workout` (design 9.1, 7.3): the workout a log made on `date`
 * starts from, derived on read, and with `swap` the named exercise as a lift of that session.
 */
export interface StrengthDayWorkout {
  source: StrengthWorkoutSource
  /**
   * The workout as the rules give it now. For `next-planned` it is the next session's, with that
   * session's id and date; for `maintenance` its `sessionId` names no stored session.
   */
  workout: StrengthWorkout
  /**
   * With `swap`: that exercise in this session's place (a swap) or after its lifts (an added lift),
   * from the rules: its first session when it has no history (design 10.3), else its own. Null when
   * `swap` was not given or the runner cannot do the exercise with the saved equipment.
   */
  lift: WorkoutLift | null
}

/** One logged session of the lift's exercise, as the rules read it. */
export interface EvidenceSession {
  logId: string
  date: string
  mode: StrengthLogMode
  sets: number
  /** The greatest load, and of equals the most reps; null with no loaded set. */
  heaviest: { loadG: number; count: number } | null
  /** The most reps, seconds or contacts in any one set. */
  best: number
  /** Days from the session to the day the rules counted to: the viewed session's day, or today for a session ahead. */
  gapDays: number
}

/**
 * The history behind a load. A session of another implement is not in it (a change of equipment
 * starts the lift again, design 6.5), nor is one the rules do not read for this day.
 */
export interface LiftEvidence {
  /** The latest session of any mode: the gap of rule F8.2 counts from it. */
  latest: EvidenceSession | null
  /** The latest `normal` session, whose sets the rules judged; null when there is none. */
  judged: EvidenceSession | null
  /** The estimated maximum the share beside the load reads: that of `latest`, else the starting point's. */
  estimateG: number | null
}

export interface PlyoDose {
  contacts: number
  movements: string[]
}

/** The reason for a figure as data (ADR 0010): templates and slots, never prose. */
export interface SuggestionBasis {
  rule: 'F7' | 'F8' | 'F9'
  facts: Array<{ template: string; slots: Record<string, Quantity | string> }>
}

// ---- Strength setup, starting points and logs (phase 3b, sections 6 and 9; E14-5) ---------------
//
// The payloads of `server/routes/strength.ts`. Loads are integer grams everywhere; the weight unit
// is a display setting of the page (`UserSettings.weightUnit`). The server returns data and never
// prose.

/** The slots a runner can pin an exercise in: the lifts of a session (design 6.2). */
export type PinnedSlot = 'knee' | 'hip' | 'calf'

/**
 * The saved setup (`StrengthSettings`, design 9.3). Until `savedAt` is set every other field is the
 * default, and the workout is built for bodyweight only.
 */
export interface StrengthSettings {
  /** At most one item of each kind. Bodyweight needs no entry. */
  equipment: EquipmentConfig[]
  /** The runner's own account of their lifting history (design 6.2, part 3). */
  level: 'new' | 'some' | 'experienced'
  /** Lifted at least once a week in the last month. */
  currentlyLifting: boolean
  /** Exercise ids the runner left out. */
  avoid: string[]
  /** Slot to the exercise id the runner always uses there. */
  pinned: Partial<Record<PinnedSlot, string>>
  /** Stored so the runner sees it again; no rule reads it. */
  note: string | null
  /** When the setup was first saved; null until then (the app then offers "Set up strength"). */
  savedAt: string | null
}

/** A starting point the runner entered for one exercise (`StrengthLift`, design 6.3). */
export interface StrengthLift {
  exerciseId: string
  /** `set` is a recent set; `max` is a maximum the runner already knows (one rep). */
  kind: 'set' | 'max'
  loadG: number
  reps: number
  /** Reps left, 0 to 5; null when the runner gave no count (read as 0, the lowest estimate). */
  rir: number | null
  /** YYYY-MM-DD. */
  asOf: string
}

/** One logged set (`StrengthSet`). */
export interface StrengthSet {
  exerciseId: string
  /** Order within the session. */
  position: number
  /** Grams; null for a movement with no added load. */
  loadG: number | null
  /** Reps, seconds or contacts, by the exercise's measure. */
  count: number
  /** Reps left, 0 to 5 (5 is five or more); null when not recorded. */
  rir: number | null
}

/**
 * How a session was run (design 9.3, 10.4). Only a `normal` session moves the working load of a
 * lift; the others are lighter than the rules asked for, or came after a gap.
 */
export type StrengthLogMode = 'normal' | 'lighter-day' | 'lighter-week' | 'taper' | 'return'

/** What the sheet showed for one lift, as the log kept it (design 9.3). */
export interface StrengthSnapshotLift {
  exerciseId: string
  /** The equipment the load was for; null for bodyweight. */
  implement: EquipmentKind | null
  sets: number
  range: { min: number; max: number }
  rir: { min: number; max: number } | null
  /** The load the rules asked for before the mode changed it (design 10.2, 10.4). */
  baseLoadG: number | null
  /** The load the sheet displayed. */
  shownLoadG: number | null
  change: WorkoutLift['change']
  basis: SuggestionBasis
}

/**
 * The snapshot a log stores in `prescribed` (design 9.3): what the sheet showed. The client writes
 * it from the workout it displayed and the server keeps it as sent after checking its shape and
 * size, so a replayed offline save records what was shown, not what the rules say now.
 */
export interface StrengthSnapshot {
  template: StrengthTemplate
  variant: 'A' | 'B'
  /** The block week of the session (1 is the first); null outside the block. */
  week: number | null
  mode: StrengthLogMode
  lifts: StrengthSnapshotLift[]
}

/**
 * A strength log as the API serves it. The date, minutes, effort, pain and note are the fields of
 * the linked activity, repeated here so one read can reopen the sheet.
 */
export interface StrengthLog {
  /** Chosen by the client (a UUID); the save is an idempotent `PUT` keyed by it. */
  id: string
  activityId: string
  date: string
  durationMin: number
  rpe: number | null
  pain: number | null
  notes: string | null
  prescribed: StrengthSnapshot
  sets: StrengthSet[]
  createdAt: string
  updatedAt: string
}

/** The load now suggested for one lift of the session just saved (design 9.5). */
export interface StrengthNextLoad {
  exerciseId: string
  change: WorkoutLift['change']
  loadG: number | null
}

/** The answer to `PUT /api/strength/logs/:logId`. */
export interface StrengthLogResult {
  log: StrengthLog
  activity: Activity
  /**
   * For each exercise with sets in the log, the suggestion for the next planned strength session
   * as the rules give it now (design 9.5), so the client can say "Next time: back squat up to 115
   * lb" with a template. A lift the rules move to a harder movement names that movement. Empty
   * when the suggestions could not be worked out; the save is stored either way.
   */
  next: StrengthNextLoad[]
}

// ---- Strength reads (phase 3b, section 9.5; E14-6) ----------------------------------------------
//
// What `GET /api/strength`, `GET /api/strength/workouts` and `GET /api/strength/exercises/:id`
// answer. Everything is derived on read from the logs and the stored plan (design 12.1): nothing is
// stored, loads are grams and the server sends data, never prose.

/** Where the current week stands in its strength block (design 8.3, 11.3). */
export interface StrengthBlockView {
  /** Week k of n of the block. */
  week: number
  of: number
  /** The weeks of the ramp-in; zero when a regenerate skipped it (design 8.3). */
  rampInWeeks: number
  /** The template of the current week. */
  template: StrengthTemplate
}

/** One exercise of the Lifts list (design 11.3, part 4); its sessions are `StrengthExerciseView`. */
export interface StrengthLiftSummary {
  exerciseId: string
  /** The day of the latest session of any mode. */
  lastDate: string
  /** Days from that session to the server's day. */
  gapDays: number
  /** The working load of the latest `normal` session; null for a movement with no added load. */
  workingLoadG: number | null
  /** The estimated maximum: a label, never a test, and never shown on Today (design 6.3). */
  estimateG: number | null
  /** The last move of the working load between two `normal` sessions; null when it has not moved. */
  lastChange: LiftHistory['lastChange']
  /** How many sessions of the exercise are in the logs read (the last 26 weeks). */
  sessionCount: number
}

/**
 * Why the plan keeps heavy lifting off the day of a logged session (design 12.4, rule F4): the
 * long run is the next day, or a hard run (or the long run itself) is on that day.
 */
export type StrengthOffDay = 'day-before-long-run' | 'hard-run-day'

/**
 * A logged session in the page view's recent list: the log, and the fact the page's note reads. It
 * is derived on read from the stored plan and is not part of the log. The view always sends it; it
 * is optional in the type so that a log from another route (which carries none) still fits.
 */
export type StrengthRecentLog = StrengthLog & { offDay?: StrengthOffDay | null }

/** The answer to `GET /api/strength` (design 9.5, 11.3, 12.2). */
export interface StrengthView {
  /** The server's day the view is for. */
  asOf: string
  settings: StrengthSettings
  /** The starting points the runner entered. */
  anchors: StrengthLift[]
  /** False until the runner has saved the setup: the page then offers "Set up strength". */
  setupSaved: boolean
  /** Null in a week outside a block. */
  block: StrengthBlockView | null
  /**
   * The workouts of the next planned strength sessions (today's included while it is still to be
   * done), soonest first, each as the rules give it now: a future session is "as of today".
   */
  next: StrengthWorkout[]
  /** The logged sessions of the last 26 weeks, newest first, at most 30, with their sets. */
  recent: StrengthRecentLog[]
  /** The exercises with a logged set, the latest first. */
  lifts: StrengthLiftSummary[]
  /**
   * The weeks with a planned or a logged session from 11 weeks before this one to this one, oldest
   * first: the sessions planned and logged, the sets, and the lifts whose load moved (the weekly
   * review's lines, design 12.2).
   */
  weeks: WeekHistory[]
  /** Finished weeks in a row with fewer sessions logged than planned (design 12.4). */
  lowCountWeeks: number
  /** The page may ask whether to plan fewer a week (`f9.countPromptWeeks`). */
  countPrompt: boolean
  /**
   * The facts of the sentences that restate a Param (design 11.6): the benefit sentence and the
   * separation from a run. The page renders them with `renderFact`, in the runner's units.
   */
  facts: SuggestionBasis['facts']
}

/** The answer to `GET /api/strength/exercises/:id`: the history of one exercise (design 11.3, part 5). */
export interface StrengthExerciseView {
  exerciseId: string
  /** The starting point the runner entered for it, if any. */
  anchor: StrengthLift | null
  /** Null while the exercise has no logged set. */
  summary: StrengthLiftSummary | null
  /** Newest first, at most 60, each with its sets and its estimated maximum. */
  sessions: HistorySession[]
}
