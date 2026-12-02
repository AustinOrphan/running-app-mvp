// Rebuild from today [owner decision 2026-12-02, ADR 0007 addendum]: a change of the plan's options
// (strength sessions, recovery cycle, intensity model, load, method) for the same goal is a re-plan of
// the weeks from today on the plan in force, never a new plan. The engine half of that promise, on
// the twelve athletes of the matrix, on the day the plan was made and on the Wednesday after four
// weeks of running it exactly as planned:
//   - a rebuild with the options unchanged is a fixed point: a second rebuild changes nothing;
//   - a change of strength sessions keeps the strength block where it stands (the same weeks carry
//     `strength-block`), keeps every past week and moves no run;
//   - a change of the recovery cycle keeps every past week and never leaves more loading weeks in a
//     row than the new cycle allows;
//   - a regenerate, by contrast, restarts the block and the cadence (the numbers an owner reads in
//     the notes: `REBUILD_REPORT=1 npx vitest run tests/unit/engine/rebuild-in-place.test.ts
//     --silent=false` prints them).
import { describe, expect, it } from 'vitest'
import { addDays, mondayOf } from '../../../shared/dates.ts'
import { buildPlan, replan } from '../../../shared/engine/index.ts'
import { isProgrammeWeek } from '../../../shared/engine/startWeeks.ts'
import type {
  EngineInput,
  PlanDraft,
  RecoveryCycle,
  SessionKind,
  WeekDraft,
} from '../../../shared/engine/types.ts'
import { activity } from './e8-fixtures.ts'
import { athletes } from './matrix-fixtures.ts'

const NOT_RUNS: ReadonlySet<SessionKind> = new Set<SessionKind>([
  'strength',
  'race',
  'mobility',
  'rest',
  'cross',
  'hike',
])

const REPORT = process.env.REBUILD_REPORT !== undefined

/** The activities of the running sessions of `draft` dated from `from` up to, not including, `to`. */
function ran(draft: PlanDraft, from: string, to: string) {
  return draft.sessions
    .filter((s) => s.date >= from && s.date < to && !NOT_RUNS.has(s.kind))
    .map((s) =>
      activity(s.date, {
        id: `done-${s.date}-${String(s.order)}`,
        durationSec: s.durationMin * 60,
        distanceM: s.distanceM ?? s.durationMin * 170,
      }),
    )
}

/** The stored plan of a draft on `today`: what is dated before it was run, the rest is planned. */
function stored(draft: PlanDraft, today: string): NonNullable<EngineInput['existing']> {
  return {
    weeks: draft.weeks,
    sessions: draft.sessions.map((s, i) => ({
      ...s,
      id: `s${String(i)}`,
      status: s.date < today ? 'completed' : 'planned',
      activityId: null,
    })),
  }
}

interface Moment {
  /** The input a rebuild is decided from: today, the runs so far and the plan in force. */
  input: EngineInput
  /** The plan in force. */
  draft: PlanDraft
}

/**
 * The plan of `first` run exactly as planned for `weeks` Mondays (a re-plan each Monday), then the
 * Wednesday of the week after: the runner opens the rebuild sheet there. With no weeks it is the day
 * the plan was made.
 */
function momentAfter(first: EngineInput, weeks: number): Moment {
  let draft = buildPlan(first)
  let activities = first.activities
  let monday = mondayOf(first.today)
  const race = mondayOf(first.goal.date)
  for (let step = 1; step <= weeks && addDays(monday, 7) <= race; step += 1) {
    const next = addDays(monday, 7)
    activities = [...activities, ...ran(draft, monday, next)]
    draft = replan({ ...first, today: next, activities, existing: stored(draft, next) }).draft
    monday = next
  }
  const today = weeks === 0 ? first.today : addDays(monday, 2)
  activities = [...activities, ...ran(draft, weeks === 0 ? first.today : monday, today)]
  return { draft, input: { ...first, today, activities, existing: stored(draft, today) } }
}

const sessionKey = (s: PlanDraft['sessions'][number]): string =>
  JSON.stringify([s.date, s.order, s.kind, s.title, s.durationMin, s.distanceM, s.gainM, s.rules])

const weekKey = (w: WeekDraft): string =>
  JSON.stringify([
    w.weekStart,
    w.phase,
    w.isRecovery,
    w.targetRunMin,
    w.longRunMin,
    w.runDays,
    w.qualitySessions,
    w.strengthSessions,
    [...w.flags].sort(),
  ])

/** The weeks and sessions of a draft from `from` on, as comparable text. */
function fromDay(draft: PlanDraft, from: string) {
  return {
    weeks: draft.weeks.filter((w) => addDays(w.weekStart, 6) >= from).map(weekKey),
    sessions: draft.sessions.filter((s) => s.date >= from).map(sessionKey),
  }
}

const pastWeeks = (draft: PlanDraft, today: string): string[] =>
  draft.weeks.filter((w) => w.weekStart < mondayOf(today)).map(weekKey)

const strengthBlockWeeks = (draft: PlanDraft): string[] =>
  draft.weeks.filter((w) => w.flags.includes('strength-block')).map((w) => w.weekStart)

const runSessions = (draft: PlanDraft, from: string): string[] =>
  draft.sessions.filter((s) => s.date >= from && !NOT_RUNS.has(s.kind)).map(sessionKey)

const nextRecovery = (draft: PlanDraft, today: string): string | null =>
  draft.weeks.find((w) => w.isRecovery && w.weekStart >= mondayOf(today))?.weekStart ?? null

/**
 * The longest run of loading weeks (no recovery week, no start programme week) in a row before the
 * taper, among the runs that reach `from` or lie after it. A run that ended before `from` was drawn
 * under the cycle of its day and is no part of what a rebuild draws.
 */
function longestLoadingRun(weeks: readonly WeekDraft[], from: string): number {
  let longest = 0
  let run = 0
  for (const w of weeks) {
    if (w.isTaper || w.phase === 'race' || w.phase === 'taper') break
    run = w.isRecovery || isProgrammeWeek(w.flags) ? 0 : run + 1
    if (w.weekStart >= from) longest = Math.max(longest, run)
  }
  return longest
}

const WEEKS_RUN = [0, 4] as const

describe.each(athletes())('rebuild from today: $id', (athlete) => {
  for (const weeks of WEEKS_RUN) {
    const label = weeks === 0 ? 'on the day the plan was made' : `after ${String(weeks)} weeks`
    const { input, draft } = momentAfter(athlete.input, weeks)
    const today = input.today
    // the plan in force is the plan of the last re-plan; a rebuild is decided from the same rows
    const rebuilt = (options: Partial<EngineInput['options']>) =>
      replan({ ...input, options: { ...input.options, ...options } })

    it(`is a fixed point with the options unchanged, ${label}`, () => {
      const once = replan(input).draft
      const again = replan({ ...input, existing: stored(once, today) }).draft
      // a second rebuild changes nothing the first did not
      expect(fromDay(again, today)).toEqual(fromDay(once, today))
      if (REPORT) {
        // what the first rebuild moved against the plan in force: the data since its last re-plan
        const inForce = new Set(fromDay(draft, today).sessions)
        const total = once.sessions.filter((s) => s.date >= today).length
        const moved = fromDay(once, today).sessions.filter((s) => !inForce.has(s)).length
        console.log(`DRIFT ${athlete.id} ${label}: ${String(moved)} of ${String(total)} sessions`)
      }
    })

    it(`keeps every past week and the strength block when strength sessions change, ${label}`, () => {
      const before = rebuilt({})
      for (const strengthSessions of [0, 1, 2] as const) {
        const after = rebuilt({ strengthSessions })
        expect(pastWeeks(after.draft, today)).toEqual(pastWeeks(before.draft, today))
        // the block stands where the plan in force has it, whatever the sessions a week asks for
        expect(strengthBlockWeeks(after.draft)).toEqual(strengthBlockWeeks(draft))
        // the runs do not move: strength is placed around them
        expect(runSessions(after.draft, today)).toEqual(runSessions(before.draft, today))
      }
    })

    for (const cycle of ['3:1', '2:1'] as const satisfies readonly RecoveryCycle[]) {
      it(`keeps the past and the cadence bound when the cycle is ${cycle}, ${label}`, () => {
        const after = rebuilt({ recoveryCycle: cycle })
        expect(pastWeeks(after.draft, today)).toEqual(pastWeeks(draft, today))
        const bound = cycle === '2:1' ? 2 : 3
        // one week over the cycle is allowed before the first recovery week of a plan
        expect(longestLoadingRun(after.draft.weeks, mondayOf(today))).toBeLessThanOrEqual(bound + 1)
      })
    }

    it(`contrast: a regenerate moves the block or the cadence, a rebuild does not, ${label}`, () => {
      const regenerated = buildPlan({ ...input, existing: null })
      const rebuiltDraft = rebuilt({ strengthSessions: 1 }).draft
      const span = (d: PlanDraft) => strengthBlockWeeks(d).join(',')
      if (REPORT) {
        const blocks = (d: PlanDraft) => {
          const b = strengthBlockWeeks(d)
          return `${b.at(0) ?? '-'}..${b.at(-1) ?? '-'}`
        }
        console.log(
          `CONTRAST ${athlete.id} ${label}: block ${blocks(draft)} -> regenerated ${blocks(regenerated)}; next recovery week ${nextRecovery(draft, today) ?? '-'} -> ${nextRecovery(regenerated, today) ?? '-'}`,
        )
      }
      // the rebuild keeps both, with the strength option changed
      expect(span(rebuiltDraft)).toBe(span(draft))
      expect(nextRecovery(rebuiltDraft, today)).toBe(nextRecovery(draft, today))
    })
  }
})

describe('rebuild from today: what a regenerate loses', () => {
  it('moves the strength block or the next recovery week of most athletes after four weeks', () => {
    let moved = 0
    const all = athletes()
    for (const athlete of all) {
      const { input, draft } = momentAfter(athlete.input, 4)
      const regenerated = buildPlan({ ...input, existing: null })
      const same =
        strengthBlockWeeks(regenerated).join(',') === strengthBlockWeeks(draft).join(',') &&
        nextRecovery(regenerated, input.today) === nextRecovery(draft, input.today)
      if (!same) moved += 1
    }
    // measured 2026-12-02: 11 of 12 (only the post-marathon athlete, who has no block, is unmoved)
    expect(moved).toBeGreaterThanOrEqual(8)
    expect(all.length).toBe(12)
  })
})
