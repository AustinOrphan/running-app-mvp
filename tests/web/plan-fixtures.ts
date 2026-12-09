import type { SessionBrief } from '../../shared/engine/types.ts'
import type {
  AthleteProfile,
  Availability,
  DisruptionView,
  GeneratePreview,
  Plan,
  PlanDiff,
  PlanPreview,
  PlanRevisionView,
  PlanSessionView,
  SessionDiffLine,
  UndoState,
  WeekDiffLine,
  PlanWeekView,
  PlanWithSessions,
  PlanWithWeeks,
  RebuildFacts,
  RebuildWeekFigures,
  UserSettings,
  Weekday,
} from '../../shared/types.ts'

export const settings: UserSettings = {
  email: 'runner@example.com',
  displayName: null,
  units: 'km',
  weightUnit: 'lb',
  showBodyWeight: false,
  hideMapEnds: true,
}

const WEEKDAYS: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']

/** An availability with the first `open` days of the week marked available. */
export function availabilityOf(open: number): Availability {
  return Object.fromEntries(
    WEEKDAYS.map((day, index) => [day, { available: index < open, maxMin: null }]),
  ) as Availability
}

/** The profile the Generate form reads the days open from: a runner with `open` days free. */
export function makeProfile(open = 7, over: Partial<AthleteProfile> = {}): AthleteProfile {
  return {
    birthYear: 1985,
    sex: 'unspecified',
    heightCm: null,
    weightKg: null,
    hrMax: null,
    hrMaxSource: null,
    hrRest: null,
    lthr: null,
    thresholdPaceSecPerKm: null,
    runningSinceYear: null,
    injuries: [],
    availability: availabilityOf(open),
    longRunDay: 'sat',
    terrain: { trail: false, hills: false, treadmill: false, track: false },
    strengthPreference: 2,
    timezone: 'UTC',
    homeLat: null,
    homeLng: null,
    useHomeWeather: false,
    ...over,
  }
}

export function makeSession(over: Partial<PlanSessionView> = {}): PlanSessionView {
  return {
    id: 's1',
    externalId: `ext-${over.id ?? 's1'}`,
    planId: 'p2',
    weekStart: '2027-01-11',
    date: '2027-01-13',
    order: 0,
    kind: 'threshold',
    title: 'Threshold intervals',
    durationMin: 55,
    distanceM: 9000,
    gainM: 60,
    structure: [
      { kind: 'warmup', reps: 1, durationSec: 900, distanceM: null, zone: 'z1' },
      { kind: 'work', reps: 3, durationSec: 480, distanceM: null, zone: 'z3' },
      { kind: 'recover', reps: 3, durationSec: 120, distanceM: null, zone: 'z1' },
      { kind: 'cooldown', reps: 1, durationSec: 600, distanceM: null, zone: 'z1' },
    ],
    target: {
      zone: 'z3',
      rpe: [6, 7],
      hr: [158, 168],
      paceSecPerKm: [330, 310],
      heatNote: 'Warm afternoon: start the work reps by feel.',
    },
    purpose: 'Raise the pace you can hold for a long stretch without adding distance.',
    rules: ['e-2', 'f-1'],
    flags: ['heat'],
    status: 'planned',
    activityId: null,
    linkSource: null,
    refusedActivityIds: [],
    execution: null,
    original: null,
    updatedAt: '2027-01-10T10:00:00.000Z',
    distanceEstimate: null,
    ...over,
  }
}

export function makeV2Week(index: number, over: Partial<PlanWeekView> = {}): PlanWeekView {
  const start = ['2027-01-04', '2027-01-11', '2027-01-18'][index] ?? '2027-01-25'
  return {
    id: `v2w${index}`,
    planId: 'p2',
    weekStart: start,
    index,
    phase: index === 0 ? 'base' : 'build',
    focus: `Week focus ${index}`,
    baselineRunMin: 300,
    targetRunMin: 300,
    plannedRunMin: over.targetRunMin ?? 300,
    overshoot: false,
    targetSource: 'baseline',
    longRunMin: 90,
    day2Min: null,
    runDays: 4,
    strengthSessions: 1,
    overrideNote: null,
    tid: { z1: 80, z2: 10, z3: 10 },
    flags: [],
    gainTargetM: null,
    qualitySessions: 0,
    isRecovery: false,
    updatedAt: '2027-01-01T10:00:00.000Z',
    distanceEstimateM: null,
    ...over,
  }
}

const basePlan: Plan = {
  id: 'p2',
  userId: 'u1',
  goalId: 'g1',
  name: 'Spring marathon plan',
  startDate: '2027-01-04',
  raceWeekStart: '2027-03-01',
  status: 'active',
  generatorVersion: 2,
  paramsVersion: '2026-10-22',
  createdAt: '2027-01-01T10:00:00.000Z',
  updatedAt: '2027-01-01T10:00:00.000Z',
}

/** A version-1 plan as the API returns it: weeks only, no sessions. */
export function makeV1Plan(): PlanWithWeeks {
  return {
    ...basePlan,
    generatorVersion: 1,
    paramsVersion: null,
    weeks: [makeV2Week(0), makeV2Week(1), makeV2Week(2)],
  }
}

export function makeV2Plan(over: Partial<PlanWithSessions> = {}): PlanWithSessions {
  return {
    ...basePlan,
    weeks: [makeV2Week(0), makeV2Week(1), makeV2Week(2)],
    sessions: [
      makeSession({ id: 'a', weekStart: '2027-01-04', date: '2027-01-05', title: 'Easy run' }),
      makeSession({
        id: 'b',
        weekStart: '2027-01-11',
        date: '2027-01-12',
        title: 'Steady long run',
      }),
      makeSession({ id: 'c', weekStart: '2027-01-11', date: '2027-01-14', title: 'Hill strides' }),
      makeSession({ id: 'd', weekStart: '2027-01-18', date: '2027-01-19', title: 'Recovery jog' }),
    ],
    feasibility: {
      label: 'tight',
      weeksNeeded: 14,
      weeksAvailable: 12,
      notes: [
        {
          code: 'short-runway',
          severity: 'info',
          message: 'Two fewer weeks than usual.',
          rules: ['d-1'],
        },
      ],
    },
    warnings: [
      {
        code: 'ramp-capped',
        severity: 'warn',
        message: 'Week of 18 Jan held at the weekly ramp limit.',
        rules: ['g-3'],
      },
    ],
    checklist: [
      {
        id: 'progression',
        ok: true,
        detail: 'Every week is within the ramp limit.',
        rules: ['g-3'],
      },
      { id: 'taper', ok: false, detail: 'Taper is one week long.', rules: ['k-1'] },
    ],
    zones: null,
    load: { requested: 'steady', position: 'steady', held: null, ageCapped: false },
    method: { requested: 'default', effective: 'default', reason: null },
    recoveryCycle: null,
    strengthSessions: null,
    ...over,
  }
}

/**
 * A revision as the API serves it: the legacy shape by default, written before the revision model
 * (no diff, no causes, nothing to undo, already seen), which shows its week-level `changes`.
 */
export function makeRevision(over: Partial<PlanRevisionView> = {}): PlanRevisionView {
  return {
    id: 'r1',
    planId: 'p2',
    createdAt: '2027-01-10T03:00:00.000Z',
    reason: 'weekly',
    summary: 'Held week 3 after an easier-than-expected long run.',
    changes: [
      { weekStart: '2027-01-18', field: 'targetRunMin', from: 330, to: 300, rules: ['j-5'] },
    ],
    auto: true,
    decision: null,
    diff: null,
    causes: null,
    undo: {
      available: false,
      reasons: [{ code: 'not-undoable', message: 'This update has nothing to restore.' }],
      undoneAt: null,
    },
    seenAt: '2027-01-10T03:00:00.000Z',
    undoOf: null,
    disruptionId: null,
    ...over,
  }
}

export const AVAILABLE: UndoState = { available: true, reasons: [], undoneAt: null }

export function makeBrief(over: Partial<SessionBrief> = {}): SessionBrief {
  return {
    date: '2027-01-14',
    kind: 'threshold',
    title: 'Threshold intervals',
    durationMin: 40,
    distanceM: 8000,
    gainM: null,
    ...over,
  }
}

/** A session line of a diff: a changed one by default, with its brief before and after. */
export function makeLine(over: Partial<SessionDiffLine> = {}): SessionDiffLine {
  const change = over.change ?? 'changed'
  const before = change === 'added' ? null : makeBrief()
  const after = change === 'removed' ? null : makeBrief({ durationMin: 30 })
  return {
    change,
    externalId: 'x1',
    sessionId: 's1',
    date: '2027-01-14',
    weekStart: '2027-01-11',
    before,
    after,
    fields: change === 'changed' ? ['durationMin'] : [],
    rules: ['f-1'],
    ...over,
  }
}

export function makeWeekLine(over: Partial<WeekDiffLine> = {}): WeekDiffLine {
  return {
    weekStart: '2027-01-11',
    runMinBefore: 300,
    runMinAfter: 270,
    flagsAdded: [],
    flagsRemoved: [],
    ...over,
  }
}

export function makeDiff(
  sessions: SessionDiffLine[],
  weeks: WeekDiffLine[] = [],
  holds: PlanDiff['holds'] = [],
): PlanDiff {
  return {
    v: 1,
    sessions,
    weeks,
    holds,
    totals: {
      added: sessions.filter((l) => l.change === 'added').length,
      removed: sessions.filter((l) => l.change === 'removed').length,
      changed: sessions.filter((l) => l.change === 'changed').length,
      weeksChanged: weeks.length,
      runMinBefore: weeks.reduce((n, w) => n + w.runMinBefore, 0),
      runMinAfter: weeks.reduce((n, w) => n + w.runMinAfter, 0),
    },
    empty: sessions.length === 0 && weeks.length === 0 && holds.length === 0,
  }
}

/** A window the way `GET /api/plan/disruptions` serves it: resting for illness, by default. */
export function makeWindow(over: Partial<DisruptionView> = {}): DisruptionView {
  return {
    id: 'w1',
    reason: 'illness-above-neck',
    mode: 'rest',
    startDate: '2027-01-11',
    endDate: '2027-01-14',
    maxRunMin: null,
    area: null,
    pain: null,
    gaitChange: false,
    note: null,
    status: 'active',
    createdAt: '2027-01-11T08:00:00.000Z',
    updatedAt: '2027-01-11T08:00:00.000Z',
    phase: 'resting',
    runFrom: '2027-01-16',
    qualityFrom: '2027-01-19',
    returnWeekMin: null,
    crossTraining: false,
    ...over,
  }
}

/** What `POST /api/plan/preview` answers: a re-plan that changes nothing, unless `over` says more. */
export function makePreview(over: Partial<PlanPreview> = {}): PlanPreview {
  return {
    action: { type: 'replan' },
    diff: makeDiff([]),
    runMin: null,
    summary: 'No changes to the plan.',
    warnings: [],
    blocked: false,
    guards: [],
    reasons: [],
    hash: 'a'.repeat(64),
    today: '2027-01-13',
    ...over,
  }
}

/** The figures of one week in a rebuild preview, a loading week of 4.5 hours by default. */
export function makeRebuildFigures(over: Partial<RebuildWeekFigures> = {}): RebuildWeekFigures {
  return {
    phase: 'build',
    isRecovery: false,
    targetRunMin: 270,
    longRunMin: 90,
    runDays: 4,
    qualitySessions: 1,
    strengthSessions: 2,
    strengthBlock: true,
    ...over,
  }
}

/**
 * What `POST /api/plan/preview` answers for `{ type: 'rebuild' }`: one week that turns into a
 * recovery week and a strength count that drops, three weeks left as they are, and nothing from new
 * runs. `rebuild` overrides the facts.
 */
/** What `POST /api/plan/generate/preview` answers: a new plan of two weeks, replacing nothing unless a test says so. */
export function makeGeneratePreview(over: Partial<GeneratePreview> = {}): GeneratePreview {
  return {
    goalId: 'g1',
    goalName: 'Spring half',
    summary: 'A new plan for Spring half: 2 weeks, 8 sessions.',
    weeks: [
      {
        weekStart: '2027-01-11',
        before: null,
        after: makeRebuildFigures({ targetRunMin: 240, longRunMin: 80 }),
      },
      {
        weekStart: '2027-01-18',
        before: null,
        after: makeRebuildFigures({ targetRunMin: 270, longRunMin: 90 }),
      },
    ],
    unchangedWeeks: 0,
    replaces: null,
    warnings: [],
    blocked: false,
    reasons: [],
    hash: 'a'.repeat(64),
    today: '2027-01-13',
    ...over,
  }
}

export function makeRebuildPreview(
  over: Partial<PlanPreview> = {},
  rebuild: Partial<RebuildFacts> = {},
): PlanPreview {
  return makePreview({
    action: { type: 'rebuild', settings: { strengthSessions: 1 } },
    diff: makeDiff(
      [],
      [makeWeekLine({ weekStart: '2027-01-18', runMinBefore: 300, runMinAfter: 210 })],
    ),
    summary: 'Strength sessions set to 1 a week from today. 1 change across 1 week.',
    rebuild: {
      changed: ['strengthSessions'],
      noop: false,
      weeks: [
        {
          weekStart: '2027-01-18',
          before: makeRebuildFigures({ targetRunMin: 300, longRunMin: 100 }),
          after: makeRebuildFigures({
            targetRunMin: 210,
            longRunMin: 70,
            isRecovery: true,
            strengthSessions: 1,
          }),
        },
      ],
      unchangedWeeks: 3,
      releasedTargets: [],
      fromData: { sessions: 0, weeks: 0 },
      ...rebuild,
    },
    ...over,
  })
}
