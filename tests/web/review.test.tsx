import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { assertCleanCopy } from '../../shared/copy/lint.ts'
import { addDays, weekStartsBetween } from '../../shared/dates.ts'
import { formatLoad } from '../../shared/domain/weight.ts'
import { P } from '../../shared/engine/params/index.ts'
import type { WeekHistory } from '../../shared/engine/strength.ts'
import type { OwnCeilingEvidence, WeeklyDecision } from '../../shared/engine/types.ts'
import type {
  Activity,
  AthleteProfile,
  PlanSessionView,
  PlanWeekView,
  PlanWithSessions,
  ReviewView,
  StrengthView,
  WeekRow,
  WeeklyReview,
  ZoneProposalView,
} from '../../shared/types.ts'
import { ToastProvider } from '../../web/components/Toast.tsx'
import { ReviewPage } from '../../web/pages/ReviewPage.tsx'
import { makeActivity, makeWeekRow } from '../factories.ts'
import {
  activityPage,
  delayResponses,
  expectCleanCopy,
  explainOf,
  mockApi,
  renderWithProviders,
  type MockRoutes,
} from './helpers.tsx'
import {
  AVAILABLE,
  makeBrief,
  makeDiff,
  makeLine,
  makeRevision,
  makeWeekLine,
} from './plan-fixtures.ts'
import { lb, makeView } from './strength-fixtures.ts'
import { PROFILE } from './strength-page-fixtures.ts'

// The real drawer is Task E14's; this stand-in shows which rules a Why button passes on.
vi.mock('../../web/components/WhyDrawer.tsx', () => ({
  WhyDrawer: ({ rules, explain, open }: { rules: string[]; explain?: unknown; open: boolean }) =>
    open ? (
      <div role="dialog" aria-label="Evidence" data-explain={JSON.stringify(explain ?? null)}>
        {rules.join(',')}
      </div>
    ) : null,
}))

// Wednesday 21 Oct 2026: the current week starts 19 Oct, the last finished week 12 Oct.
const W = '2026-10-12'
const CURRENT = '2026-10-19'
const TODAY = '2026-10-21'

const unreachable = {
  status: 503,
  body: { error: { code: 'internal', message: 'No connection.' } },
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-21T12:00:00'))
})

afterEach(() => {
  vi.useRealTimers()
})

function planWeek(weekStart: string, over: Partial<PlanWeekView> = {}): PlanWeekView {
  return {
    id: `pw-${weekStart}`,
    planId: 'p1',
    weekStart,
    index: 1,
    phase: 'base2',
    focus: null,
    baselineRunMin: 300,
    targetRunMin: 300,
    plannedRunMin: over.targetRunMin ?? 300,
    overshoot: false,
    targetSource: 'baseline',
    longRunMin: 90,
    day2Min: null,
    runDays: 4,
    strengthSessions: 2,
    overrideNote: null,
    tid: null,
    flags: [],
    gainTargetM: null,
    qualitySessions: 0,
    isRecovery: false,
    updatedAt: '2026-10-01T00:00:00.000Z',
    distanceEstimateM: null,
    ...over,
  }
}

function makePlan(weeks: PlanWeekView[], over: Partial<PlanWithSessions> = {}): PlanWithSessions {
  return {
    id: 'p1',
    userId: 'u1',
    goalId: 'g1',
    name: 'Autumn build',
    startDate: '2026-10-05',
    raceWeekStart: '2027-01-04',
    status: 'active',
    generatorVersion: 1,
    paramsVersion: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    weeks,
    sessions: [],
    feasibility: null,
    warnings: [],
    checklist: [],
    zones: null,
    load: null,
    method: null,
    recoveryCycle: null,
    strengthSessions: null,
    ...over,
  }
}

function makeSession(over: Partial<PlanSessionView> = {}): PlanSessionView {
  return {
    id: 's1',
    externalId: 'ext-s1',
    planId: 'p1',
    weekStart: W,
    date: '2026-10-13',
    order: 0,
    kind: 'easy',
    title: 'Easy run',
    durationMin: 45,
    distanceM: null,
    gainM: null,
    structure: [],
    target: { zone: 'z2', rpe: [3, 4], hr: null, paceSecPerKm: null, heatNote: null },
    purpose: 'Aerobic base.',
    rules: ['e-1'],
    flags: [],
    status: 'planned',
    activityId: null,
    linkSource: null,
    refusedActivityIds: [],
    execution: null,
    original: null,
    updatedAt: '2026-10-01T00:00:00.000Z',
    distanceEstimate: null,
    ...over,
  }
}

function makeProposal(over: Partial<ZoneProposalView> = {}): ZoneProposalView {
  return {
    id: 'zp1',
    boundary: 'thresholdPace',
    from: 330,
    to: 320,
    observations: 3,
    reason: 'The last 3 threshold sessions felt easier than expected.',
    rules: ['C8'],
    ...over,
  }
}

/** A version-2 plan: the server's weekly decision arrives on the review row. */
function v2Plan(sessions: PlanSessionView[] = []): PlanWithSessions {
  return makePlan(
    [planWeek(W, { tid: { z1: 80, z2: 12, z3: 8 } }), planWeek(CURRENT, { index: 2 })],
    { generatorVersion: 2, paramsVersion: '1', sessions },
  )
}

function makeReview(weekStart: string, over: Partial<ReviewView> = {}): ReviewView {
  return {
    id: '',
    userId: 'u1',
    weekStart,
    dataStatus: 'unconfirmed',
    fatigue: null,
    symptoms: null,
    recoveryConstrained: false,
    suggestedAction: null,
    suggestedReason: null,
    suggestedNextMin: null,
    finalDecision: null,
    finalNextMin: null,
    notes: null,
    reviewedAt: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...over,
  }
}

interface Fixture {
  plan?: PlanWithSessions | null
  proposals?: ZoneProposalView[]
  reviews?: Record<string, Partial<ReviewView>>
  weeks?: Record<string, Partial<WeekRow>>
  activities?: Activity[]
  /** Mark every week as reviewed. */
  allReviewed?: boolean
  /** The Strength view the Review page reads for its lines and its question; `null` fails the read. */
  strength?: StrengthView | null
  profile?: AthleteProfile
}

const defaultPlan = (): PlanWithSessions =>
  makePlan([planWeek(W), planWeek(CURRENT, { baselineRunMin: 400, targetRunMin: 400, index: 2 })])

function routes(fixture: Fixture = {}): MockRoutes {
  const plan = fixture.plan === undefined ? defaultPlan() : fixture.plan
  return {
    'GET /api/plan': () => plan,
    'GET /api/reviews': ({ query }) =>
      weekStartsBetween(query.get('from') ?? '', query.get('to') ?? '').map((weekStart) =>
        makeReview(weekStart, {
          ...(fixture.allReviewed === true
            ? { reviewedAt: '2026-10-20T00:00:00.000Z', finalDecision: 'hold', finalNextMin: 300 }
            : {}),
          ...fixture.reviews?.[weekStart],
        }),
      ),
    'GET /api/weeks': ({ query }) =>
      weekStartsBetween(query.get('from') ?? '', query.get('to') ?? '').map((weekStart) =>
        makeWeekRow({ weekStart, ...fixture.weeks?.[weekStart] }),
      ),
    'GET /api/activities': () => activityPage(fixture.activities ?? []),
    'GET /api/settings': () => ({ email: 'runner@example.com', displayName: null, units: 'km' }),
    'GET /api/zones/proposals': () => fixture.proposals ?? [],
    'GET /api/strength': () =>
      fixture.strength === null ? unreachable : (fixture.strength ?? makeView({ asOf: TODAY })),
    'GET /api/profile': () => fixture.profile ?? PROFILE,
  }
}

const fullWeek: Partial<WeekRow> = {
  runMin: 300,
  runM: 40000,
  runSessions: 4,
  runDays: 4,
  strengthSessions: 2,
  longestRunMin: 90,
  longRunShare: 0.3,
}

function renderReview(fixture: Fixture = {}, extra: MockRoutes = {}) {
  const api = mockApi({ ...routes(fixture), ...extra })
  renderWithProviders(
    <ToastProvider>
      <ReviewPage />
    </ToastProvider>,
  )
  return api
}

async function ready(label = 'Week of 12 Oct') {
  await screen.findByText(label)
}

describe('ReviewPage', () => {
  test('opens on the last finished week even when it was reviewed already', async () => {
    renderReview({
      reviews: { [W]: { reviewedAt: '2026-10-20T00:00:00.000Z', finalDecision: 'hold' } },
    })
    expect(await screen.findByRole('heading', { name: 'Review' })).toBeInTheDocument()
    expect(await screen.findByText('Week of 12 Oct')).toBeInTheDocument()
  })

  test('opens on the last finished week when every week is reviewed', async () => {
    renderReview({ allReviewed: true })
    expect(await screen.findByText('Week of 12 Oct')).toBeInTheDocument()
  })

  test.each([
    ['Monday', '2026-10-19T08:00:00', 'Week of 12 Oct'],
    ['Tuesday', '2026-10-20T08:00:00', 'Week of 12 Oct'],
    ['Wednesday', '2026-10-21T08:00:00', 'Week of 12 Oct'],
    ['Thursday', '2026-10-22T08:00:00', 'Week of 12 Oct'],
    ['Friday', '2026-10-23T08:00:00', 'Week of 12 Oct'],
    ['Saturday', '2026-10-24T23:30:00', 'Week of 12 Oct'],
    ['Sunday', '2026-10-25T23:30:00', 'Week of 12 Oct'],
    ['the next Monday', '2026-10-26T00:30:00', 'Week of 19 Oct'],
  ])('on %s the last finished week is the Monday before this week', async (_day, now, label) => {
    vi.setSystemTime(new Date(now))
    renderReview()
    expect(await screen.findByText(label)).toBeInTheDocument()
  })

  test('shows the week summary: run time against target with Meter, run days against target, longest run share, strength sessions', async () => {
    renderReview({ weeks: { [W]: fullWeek } })
    await ready()
    expect(screen.getByRole('meter', { name: 'Run time' })).toHaveAttribute('aria-valuenow', '300')
    expect(screen.getByText('4 of 4 run days')).toBeInTheDocument()
    expect(screen.getByText('Longest run is 30% of the week')).toBeInTheDocument()
    expect(screen.getByText('2 of 2 strength sessions')).toBeInTheDocument()
  })

  describe('a week run past its plan', () => {
    // The engine took the week as run: its stored target is the 300 minutes run, and the payload
    // states the 200 it was planned at.
    const overshotPlan = (over: Partial<PlanWeekView> = {}) =>
      makePlan([
        planWeek(W, {
          targetRunMin: 300,
          baselineRunMin: 300,
          plannedRunMin: 200,
          overshoot: true,
          flags: ['overshoot', 'planned-200'],
          ...over,
        }),
        planWeek(CURRENT, { baselineRunMin: 400, targetRunMin: 400, index: 2 }),
      ])

    test('sets the run time against the planned minutes and says how far it lies over them', async () => {
      renderReview({ plan: overshotPlan(), weeks: { [W]: fullWeek } })
      await ready()
      const meter = screen.getByRole('meter', { name: 'Run time' })
      expect(meter).toHaveAttribute('aria-valuenow', '300')
      expect(meter).toHaveAttribute('aria-valuetext', '5.0 of 3.3 hours')
      expect(screen.getByText('Ran 5.0 h of 3.3 h planned, 1.7 h over')).toBeInTheDocument()
      expect(screen.queryByText(/past target/)).not.toBeInTheDocument()
      expectCleanCopy(document.body)
    })

    test('keeps the usual caption when the run no longer lies over the plan', async () => {
      renderReview({ plan: overshotPlan(), weeks: { [W]: { ...fullWeek, runMin: 150 } } })
      await ready()
      expect(screen.getByText('2.5 h of 3.3 h target')).toBeInTheDocument()
      expect(screen.queryByText(/planned,/)).not.toBeInTheDocument()
    })

    test('leaves the suggestion to the stored target, as for any week', async () => {
      const user = userEvent.setup()
      renderReview({ plan: overshotPlan(), weeks: { [W]: fullWeek } })
      await ready()
      await user.click(screen.getByRole('radio', { name: 'Data complete' }))
      await user.click(screen.getByRole('radio', { name: '4' }))
      await user.click(screen.getByRole('radio', { name: 'None' }))
      const region = screen.getByRole('region', { name: 'Suggested action' })
      expect(within(region).getByText('Progress')).toBeInTheDocument()
      expect(within(region).getByText('Suggested next week: 330 min (5.5 h)')).toBeInTheDocument()
    })

    test('a week that was not run past its plan reads as before', async () => {
      renderReview({ weeks: { [W]: fullWeek } })
      await ready()
      expect(screen.getByRole('meter', { name: 'Run time' })).toHaveAttribute(
        'aria-valuetext',
        '5.0 of 5.0 hours',
      )
      expect(screen.queryByText(/planned,/)).not.toBeInTheDocument()
    })
  })

  test('the suggestion updates live from the form using suggestAction: fatigue 8 -> Reduce with 70% next minutes; fatigue 4 + symptoms None + 300 of 300 min -> Progress 330', async () => {
    const user = userEvent.setup()
    renderReview({ weeks: { [W]: fullWeek } })
    await ready()
    const region = screen.getByRole('region', { name: 'Suggested action' })
    expect(within(region).getByText('Waiting for data')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Data complete' }))
    await user.click(screen.getByRole('radio', { name: '8' }))
    await user.click(screen.getByRole('radio', { name: 'None' }))
    expect(within(region).getByText('Reduce')).toBeInTheDocument()
    expect(
      within(region).getByText('Fatigue, symptoms or recovery point to a lighter next week.'),
    ).toBeInTheDocument()
    expect(within(region).getByText('Suggested next week: 210 min (3.5 h)')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: '4' }))
    expect(within(region).getByText('Progress')).toBeInTheDocument()
    expect(within(region).getByText('Suggested next week: 330 min (5.5 h)')).toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: 'Recovery is constrained' }))
    expect(within(region).getByText('Reduce')).toBeInTheDocument()
  })

  test('final decision defaults to the suggested action and Next week minutes to the suggested minutes; both stay editable', async () => {
    const user = userEvent.setup()
    renderReview({ weeks: { [W]: fullWeek } })
    await ready()
    await user.click(screen.getByRole('radio', { name: 'Data complete' }))
    await user.click(screen.getByRole('radio', { name: '4' }))
    await user.click(screen.getByRole('radio', { name: 'None' }))

    const decision = screen.getByRole('radiogroup', { name: 'Final decision' })
    expect(within(decision).getByRole('radio', { name: 'Progress' })).toBeChecked()
    expect(screen.getByLabelText('Next week minutes')).toHaveValue('330')

    await user.click(within(decision).getByRole('radio', { name: 'Hold' }))
    await user.clear(screen.getByLabelText('Next week minutes'))
    await user.type(screen.getByLabelText('Next week minutes'), '300')
    expect(within(decision).getByRole('radio', { name: 'Hold' })).toBeChecked()
    expect(screen.getByLabelText('Next week minutes')).toHaveValue('300')

    // A later change to the form no longer overrides what was chosen.
    await user.click(screen.getByRole('radio', { name: '9' }))
    expect(within(decision).getByRole('radio', { name: 'Hold' })).toBeChecked()
    expect(screen.getByLabelText('Next week minutes')).toHaveValue('300')
  })

  test('choosing another Final decision prefills the minutes for that decision, and the number stays editable', async () => {
    const user = userEvent.setup()
    const api = renderReview(
      { weeks: { [W]: fullWeek } },
      { [`PUT /api/reviews/${W}`]: () => makeReview(W, { id: 'r1', dataStatus: 'complete' }) },
    )
    await ready()
    await user.click(screen.getByRole('radio', { name: 'Data complete' }))
    await user.click(screen.getByRole('radio', { name: '4' }))
    await user.click(screen.getByRole('radio', { name: 'None' }))
    const minutes = screen.getByLabelText('Next week minutes')
    expect(minutes).toHaveValue('330')

    const decision = screen.getByRole('radiogroup', { name: 'Final decision' })
    await user.click(within(decision).getByRole('radio', { name: 'Reduce' }))
    expect(minutes).toHaveValue('210')
    await user.click(within(decision).getByRole('radio', { name: 'Hold' }))
    expect(minutes).toHaveValue('300')
    await user.click(within(decision).getByRole('radio', { name: 'Reduce' }))
    expect(minutes).toHaveValue('210')

    await user.clear(minutes)
    await user.type(minutes, '200')
    await user.click(screen.getByRole('button', { name: 'Save review' }))
    await screen.findByText('Week of 12 Oct saved')
    expect(api.calls.find((c) => c.method === 'PUT')?.body).toMatchObject({
      finalDecision: 'reduce',
      finalNextMin: 200,
    })
    // The suggestion itself still reads Progress.
    expect(
      within(screen.getByRole('region', { name: 'Suggested action' })).getByText(
        'Suggested next week: 330 min (5.5 h)',
      ),
    ).toBeInTheDocument()
  })

  test('Save review PUTs { dataStatus: "complete", fatigue: 4, symptoms: "none", recoveryConstrained: false, finalDecision: "progress", finalNextMin: 330, notes } and toasts "Week of 12 Oct saved"', async () => {
    const user = userEvent.setup()
    const api = renderReview(
      { weeks: { [W]: fullWeek } },
      {
        [`PUT /api/reviews/${W}`]: () => makeReview(W, { id: 'r1', dataStatus: 'complete' }),
      },
    )
    await ready()
    await user.click(screen.getByRole('radio', { name: 'Data complete' }))
    await user.click(screen.getByRole('radio', { name: '4' }))
    await user.click(screen.getByRole('radio', { name: 'None' }))
    await user.type(screen.getByLabelText('Notes'), 'Legs felt fine.')
    await user.click(screen.getByRole('button', { name: 'Save review' }))

    expect(await screen.findByText('Week of 12 Oct saved')).toBeInTheDocument()
    const put = api.calls.find((c) => c.method === 'PUT')
    expect(put?.url).toBe(`/api/reviews/${W}`)
    expect(put?.body).toEqual({
      dataStatus: 'complete',
      fatigue: 4,
      symptoms: 'none',
      recoveryConstrained: false,
      finalDecision: 'progress',
      finalNextMin: 330,
      notes: 'Legs felt fine.',
    })
  })

  test('a server validation error stays in the form and nothing is toasted', async () => {
    const user = userEvent.setup()
    renderReview(
      { weeks: { [W]: fullWeek } },
      {
        [`PUT /api/reviews/${W}`]: () => ({
          status: 400,
          body: {
            error: {
              code: 'validation',
              message: 'Invalid request.',
              details: { issues: [{ path: 'notes', message: 'Use at most 2000 characters.' }] },
            },
          },
        }),
      },
    )
    await ready()
    await user.click(screen.getByRole('button', { name: 'Save review' }))
    expect(await screen.findByText('Use at most 2000 characters.')).toBeInTheDocument()
    expect(screen.queryByText('Week of 12 Oct saved')).not.toBeInTheDocument()
  })

  test('a validation issue without an inline field is stated in the alert', async () => {
    const user = userEvent.setup()
    renderReview(
      { weeks: { [W]: fullWeek } },
      {
        [`PUT /api/reviews/${W}`]: () => ({
          status: 400,
          body: {
            error: {
              code: 'validation',
              message: 'A decision can be recorded once the week has finished.',
              details: { issues: [{ path: 'finalDecision', message: 'Week not finished.' }] },
            },
          },
        }),
      },
    )
    await ready()
    await user.click(screen.getByRole('button', { name: 'Save review' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Review not saved. Week not finished.',
    )
  })

  test('a current or upcoming week shows its reason, disables Final decision and says it becomes available once the week is finished', async () => {
    const user = userEvent.setup()
    renderReview({ weeks: { [CURRENT]: { runMin: 120, runDays: 2 } } })
    await ready()
    await user.click(screen.getByRole('button', { name: 'Next week' }))
    await screen.findByText('Week of 19 Oct')

    const region = screen.getByRole('region', { name: 'Suggested action' })
    expect(within(region).getByText('This week is in progress.')).toBeInTheDocument()
    const decision = screen.getByRole('radiogroup', { name: 'Final decision' })
    for (const radio of within(decision).getAllByRole('radio')) expect(radio).toBeDisabled()
    expect(screen.getByLabelText('Next week minutes')).toBeDisabled()
    expect(
      screen.getByText('Final decision becomes available once the week is finished.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next week' })).toBeDisabled()
  })

  test('saving an unfinished week sends no decision', async () => {
    const user = userEvent.setup()
    const api = renderReview(
      {},
      { [`PUT /api/reviews/${CURRENT}`]: () => makeReview(CURRENT, { id: 'r2' }) },
    )
    await ready()
    await user.click(screen.getByRole('button', { name: 'Next week' }))
    await screen.findByText('Week of 19 Oct')
    await user.click(screen.getByRole('radio', { name: '3' }))
    await user.click(screen.getByRole('button', { name: 'Save review' }))
    await screen.findByText('Week of 19 Oct saved')
    expect(api.calls.find((c) => c.method === 'PUT')?.body).toEqual({
      dataStatus: 'unconfirmed',
      fatigue: 3,
      symptoms: null,
      recoveryConstrained: false,
      notes: null,
    })
  })

  test('possible duplicates in the week show review_duplicates guidance with a link to /activities?duplicates=1', async () => {
    const user = userEvent.setup()
    renderReview({
      weeks: { [W]: fullWeek },
      activities: [
        makeActivity({ date: '2026-10-14', source: 'manual', duplicateStatus: 'possible' }),
        makeActivity({ date: '2026-10-14', source: 'smashrun' }),
      ],
    })
    await ready()
    await user.click(screen.getByRole('radio', { name: 'Data complete' }))
    const region = screen.getByRole('region', { name: 'Suggested action' })
    expect(
      within(region).getByText('Resolve the possible duplicate runs before deciding.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Review possible duplicates' })).toHaveAttribute(
      'href',
      '/activities?duplicates=1',
    )
  })

  test('a duplicate outside the selected week does not trigger the guidance', async () => {
    renderReview({
      weeks: { [W]: fullWeek },
      activities: [makeActivity({ date: '2026-10-05', duplicateStatus: 'possible' })],
    })
    await ready()
    expect(screen.queryByRole('link', { name: 'Review possible duplicates' })).toBeNull()
  })

  test('a week outside the plan says there is no plan for it and offers no suggestion', async () => {
    const user = userEvent.setup()
    renderReview({ weeks: { [W]: fullWeek } })
    await ready()
    await user.click(screen.getByRole('button', { name: 'Previous week' }))
    await screen.findByText('Week of 5 Oct')
    expect(screen.getByText('There is no plan for this week.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Suggested action' })).toBeNull()
    expect(screen.queryByRole('meter')).toBeNull()
  })

  test('the subtitle explains a week before the plan starts', async () => {
    const user = userEvent.setup()
    renderReview({ weeks: { [W]: fullWeek } })
    await ready()
    expect(screen.getByText('Base 2')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Previous week' }))
    await screen.findByText('Week of 5 Oct')
    expect(
      screen.getByText("Before the plan starts. Suggestions begin with the plan's first week."),
    ).toBeInTheDocument()
    expect(screen.queryByText('Not in the plan')).toBeNull()
  })

  test('with no plan at all the subtitle says suggestions appear once a plan exists', async () => {
    renderReview({ plan: null, weeks: { [W]: fullWeek } })
    await ready()
    expect(
      screen.getByText('No plan yet. Suggestions appear once a plan exists.'),
    ).toBeInTheDocument()
  })

  test('empty states: no plan and no runs shows "Nothing to review. Last week is closed." and the no-plan message, never NaN', async () => {
    renderReview({ plan: null })
    expect(await screen.findByText('Nothing to review. Last week is closed.')).toBeInTheDocument()
    expect(
      screen.getByText('No plan yet. Choose a goal race, then generate weekly targets.'),
    ).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined|null/)
  })

  test('a plan with no runs renders the week without NaN', async () => {
    renderReview()
    await ready()
    expect(screen.getByText('0 of 4 run days')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined|null/)
  })

  test('history lists reviewed weeks with decision and next minutes', async () => {
    renderReview({
      reviews: {
        '2026-10-05': {
          reviewedAt: '2026-10-12T00:00:00.000Z',
          finalDecision: 'progress',
          finalNextMin: 330,
        },
        [W]: {
          reviewedAt: '2026-10-20T00:00:00.000Z',
          finalDecision: 'hold',
          finalNextMin: 300,
        },
        '2026-09-28': { finalDecision: 'reduce', finalNextMin: 100 },
      },
    })
    const heading = await screen.findByRole('heading', { name: 'Reviewed weeks' })
    const list = within(heading.parentElement as HTMLElement).getByRole('list')
    const items = within(list).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('12 Oct')
    expect(items[0]).toHaveTextContent('Hold')
    expect(items[0]).toHaveTextContent('300 min next week')
    expect(items[1]).toHaveTextContent('5 Oct')
    expect(items[1]).toHaveTextContent('Progress')
    expect(items[1]).toHaveTextContent('330 min next week')
  })

  test('history shows each week suggested action and signals beside the decision', async () => {
    renderReview({
      reviews: {
        [W]: {
          reviewedAt: '2026-10-20T00:00:00.000Z',
          suggestedAction: 'hold',
          finalDecision: 'progress',
          finalNextMin: 330,
          signals: [
            { code: 'sleep-warning', detail: 'Sleep averaged 6.2 h.', rules: ['J5'] },
            { code: 'completion-low', detail: '210 of 300 minutes.', rules: ['J5', 'G-6'] },
          ],
        },
        '2026-10-05': {
          reviewedAt: '2026-10-12T00:00:00.000Z',
          suggestedAction: 'progress',
          finalDecision: 'progress',
          finalNextMin: 330,
          signals: [],
        },
      },
    })
    const heading = await screen.findByRole('heading', { name: 'Reviewed weeks' })
    // The rows are the outer list's children; each may hold a list of signals.
    const rows = within(heading.parentElement as HTMLElement).getAllByRole('list')[0] as HTMLElement
    const items = Array.from(rows.children)
    const held = items[0] as HTMLElement
    expect(held).toHaveTextContent('Suggested Hold')
    expect(held).toHaveTextContent('Decided Progress')
    const signals = within(held).getByRole('list', { name: 'Signals for the suggestion' })
    expect(
      within(signals)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Short sleep', 'Fewer of the planned minutes run'])
    // A week that progressed with nothing behind it lists no signals.
    expect(items[1]).toHaveTextContent('Suggested Progress')
    expect(within(items[1] as HTMLElement).queryByRole('list')).not.toBeInTheDocument()
    expectCleanCopy(heading.parentElement as HTMLElement)
  })

  test('a week with no stored signal or suggestion shows only the decision', async () => {
    renderReview({
      reviews: {
        [W]: {
          reviewedAt: '2026-10-20T00:00:00.000Z',
          suggestedAction: null,
          finalDecision: 'hold',
          finalNextMin: 300,
        },
      },
    })
    const heading = await screen.findByRole('heading', { name: 'Reviewed weeks' })
    const item = within(within(heading.parentElement as HTMLElement).getByRole('list')).getByRole(
      'listitem',
    )
    expect(item).toHaveTextContent('Hold')
    expect(item).toHaveTextContent('300 min next week')
    expect(item).not.toHaveTextContent('Suggested')
    // The decision keeps its label, so a bare value never reads as a suggestion.
    expect(item).toHaveTextContent('Decided Hold')
    expect(within(item).queryByRole('list')).not.toBeInTheDocument()
  })

  test('the week picker spans the 12 finished weeks and the current one', async () => {
    const user = userEvent.setup()
    const api = renderReview({ allReviewed: true })
    await ready()
    const reviewsCall = api.calls.find((c) => c.url.startsWith('/api/reviews'))
    expect(reviewsCall?.url).toBe(`/api/reviews?from=${addDays(CURRENT, -84)}&to=${CURRENT}`)
    for (let i = 0; i < 11; i += 1) {
      await user.click(screen.getByRole('button', { name: 'Previous week' }))
    }
    await waitFor(() => {
      expect(screen.getByText('Week of 27 Jul')).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Previous week' })).toBeDisabled()
  })

  describe('version-2 plans', () => {
    const decision: WeeklyDecision = {
      decision: 'hold',
      signals: [
        {
          code: 'completion-low',
          detail: '210 of 300 planned minutes were run (70%). Volume holds.',
          rules: ['J5', 'G-6'],
        },
        {
          code: 'sleep-warning',
          detail: 'Sleep averaged 6.2 h over the last 7 nights.',
          rules: ['J5'],
        },
      ],
      nextWeekTargetMin: 280,
    }
    const decided: Partial<WeeklyReview> & { signals: WeeklyDecision['signals'] } = {
      suggestedAction: 'hold',
      suggestedReason: 'Signals ask for a steady week.',
      suggestedNextMin: decision.nextWeekTargetMin,
      signals: decision.signals,
    }

    test("shows the server's weekly decision with each signal, and the Why button passes the signals' rules", async () => {
      const user = userEvent.setup()
      renderReview({ plan: v2Plan(), weeks: { [W]: fullWeek }, reviews: { [W]: decided } })
      await ready()

      const region = screen.getByRole('region', { name: 'Suggested action' })
      expect(within(region).getByText('Hold')).toBeInTheDocument()
      expect(within(region).getByText('Signals ask for a steady week.')).toBeInTheDocument()
      expect(within(region).getByText('Suggested next week: 280 min (4.7 h)')).toBeInTheDocument()
      const signals = within(region).getByRole('list', { name: 'Signals' })
      expect(within(signals).getAllByRole('listitem')).toHaveLength(2)
      expect(within(signals).getByText(/210 of 300 planned minutes/)).toBeInTheDocument()

      await user.click(within(region).getByRole('button', { name: 'Why: weekly decision' }))
      const drawer = await screen.findByRole('dialog', { name: 'Evidence' })
      expect(drawer).toHaveTextContent('J5,G-6')
      expect(explainOf(drawer)).toEqual({ subject: 'decision', weekStart: W })
    })

    test("puts the signals' dates and distances in the reader's words, as the plan page does", async () => {
      const postRace: typeof decided = {
        ...decided,
        signals: [
          {
            code: 'post-race',
            detail: 'After the race: rest, no running until 2027-05-23. Longest run 16 km.',
            rules: ['H12'],
          },
        ],
      }
      renderReview(
        { plan: v2Plan(), weeks: { [W]: fullWeek }, reviews: { [W]: postRace } },
        {
          'GET /api/settings': () => ({
            email: 'runner@example.com',
            displayName: null,
            units: 'mi',
          }),
        },
      )
      await ready()

      const signals = within(screen.getByRole('region', { name: 'Suggested action' })).getByRole(
        'list',
        { name: 'Signals' },
      )
      await waitFor(() => {
        expect(signals).toHaveTextContent(
          'After the race: rest, no running until 23 May. Longest run 9.9 mi.',
        )
      })
      expect(signals.textContent).not.toMatch(/2027-05-23/)
    })

    test('the suggestion does not change live with the form; the final decision defaults to it and has no Repeat', async () => {
      const user = userEvent.setup()
      renderReview({ plan: v2Plan(), weeks: { [W]: fullWeek }, reviews: { [W]: decided } })
      await ready()
      await user.click(screen.getByRole('radio', { name: '9' }))
      const region = screen.getByRole('region', { name: 'Suggested action' })
      expect(within(region).getByText('Hold')).toBeInTheDocument()
      expect(within(region).getByText(/updates when the review is saved/)).toBeInTheDocument()

      const decisionGroup = screen.getByRole('radiogroup', { name: 'Final decision' })
      expect(within(decisionGroup).getByRole('radio', { name: 'Hold' })).toBeChecked()
      expect(within(decisionGroup).queryByRole('radio', { name: 'Repeat' })).not.toBeInTheDocument()
      expect(screen.getByLabelText('Next week minutes')).toHaveValue('280')
    })

    test('saving shows what changed in the plan, with the changes the re-plan made', async () => {
      const user = userEvent.setup()
      renderReview(
        { plan: v2Plan(), weeks: { [W]: fullWeek }, reviews: { [W]: decided } },
        {
          [`PUT /api/reviews/${W}`]: () => ({
            ...makeReview(W, { id: 'r1', dataStatus: 'complete', ...decided }),
            // A revision from before the revision model has no diff: its stored changes show.
            revision: makeRevision({
              id: 'rev1',
              planId: 'p1',
              createdAt: '2026-10-21T12:00:00.000Z',
              reason: 'review',
              auto: false,
              summary:
                "2 changes across 1 week. Last week's decision: hold, next week up to 280 min.",
              changes: [
                { weekStart: CURRENT, field: 'targetRunMin', from: 320, to: 280, rules: ['J5'] },
                { weekStart: CURRENT, field: 'longRunMin', from: 90, to: 80, rules: ['G-6'] },
              ],
            }),
          }),
        },
      )
      await ready()
      expect(screen.queryByRole('region', { name: 'What changed' })).not.toBeInTheDocument()
      await user.click(screen.getByRole('radio', { name: 'Data complete' }))
      await user.click(screen.getByRole('button', { name: 'Save review' }))

      const region = await screen.findByRole('region', { name: 'What changed' })
      expect(
        within(region).getByText(
          "2 changes across 1 week. Last week's decision: hold, next week up to 280 min.",
        ),
      ).toBeInTheDocument()
      const changes = within(
        within(region).getByRole('list', { name: 'Changes in this update' }),
      ).getAllByRole('listitem')
      expect(changes).toHaveLength(2)
      expect(changes[0]).toHaveTextContent('Week of 19 Oct: Weekly running time 5.3 h to 4.7 h')
      expect(changes[1]).toHaveTextContent('Week of 19 Oct: Long run 90 min to 80 min')

      await user.click(within(region).getByRole('button', { name: 'Why this update' }))
      expect(explainOf(await screen.findByRole('dialog', { name: 'Evidence' }))).toEqual({
        subject: 'rules',
        rules: ['J5', 'G-6'],
      })
    })

    test('saving shows the revision through the shared diff and undo components', async () => {
      const user = userEvent.setup()
      const diff = makeDiff(
        [
          makeLine({
            externalId: 'x1',
            date: '2026-10-22',
            weekStart: CURRENT,
            before: makeBrief({ date: '2026-10-22', durationMin: 40 }),
            after: makeBrief({
              date: '2026-10-22',
              kind: 'easy',
              title: 'Easy run',
              durationMin: 30,
            }),
            fields: ['kind', 'durationMin'],
          }),
        ],
        [makeWeekLine({ weekStart: CURRENT, runMinBefore: 320, runMinAfter: 280 })],
      )
      const calls = renderReview(
        { plan: v2Plan(), weeks: { [W]: fullWeek }, reviews: { [W]: decided } },
        {
          [`PUT /api/reviews/${W}`]: () => ({
            ...makeReview(W, { id: 'r1', dataStatus: 'complete', ...decided }),
            revision: makeRevision({
              id: 'rev1',
              planId: 'p1',
              createdAt: '2026-10-21T12:00:00.000Z',
              reason: 'review',
              auto: false,
              summary:
                "1 change across 1 week. Last week's decision: hold, next week up to 280 min.",
              changes: [
                { weekStart: CURRENT, field: 'targetRunMin', from: 320, to: 280, rules: ['J5'] },
              ],
              diff,
              causes: {
                sessions: { x1: ['decision-hold'] },
                weeks: { [CURRENT]: ['decision-hold'] },
              },
              undo: AVAILABLE,
              seenAt: '2026-10-21T12:00:00.000Z',
            }),
          }),
        },
      )
      await ready()
      await user.click(screen.getByRole('radio', { name: 'Data complete' }))
      await user.click(screen.getByRole('button', { name: 'Save review' }))

      const region = await screen.findByRole('region', { name: 'What changed' })
      expect(within(region).getByText('After a review')).toBeInTheDocument()
      expect(
        within(region).getByText('Week of 19 Oct: running time 5.3 h to 4.7 h'),
      ).toBeInTheDocument()
      expect(
        within(region).getByText('Thu 22 Oct: Threshold intervals 40 min to Easy run 30 min'),
      ).toBeInTheDocument()
      // The runner just made this revision: no marker, one cause sentence, an Undo, a Why.
      expect(within(region).queryByText('New')).not.toBeInTheDocument()
      expect(
        within(region).getByText(
          'Last week called for holding steady, so the plan did not step up.',
        ),
      ).toBeInTheDocument()
      expect(within(region).getByRole('button', { name: 'Undo update' })).toBeInTheDocument()
      await user.click(within(region).getByRole('button', { name: 'Why this update' }))
      expect(await screen.findByRole('dialog', { name: 'Evidence' })).toHaveTextContent('J5')
      expectCleanCopy(region)
      expect(calls.calls.some((c) => c.url.includes('/seen'))).toBe(false)
    })

    test('a re-plan that could not run is said plainly and the review stays saved', async () => {
      const user = userEvent.setup()
      renderReview(
        { plan: v2Plan(), weeks: { [W]: fullWeek }, reviews: { [W]: decided } },
        {
          [`PUT /api/reviews/${W}`]: () => ({
            ...makeReview(W, { id: 'r1', dataStatus: 'complete', ...decided }),
            revision: null,
            replanError: 'The goal date has passed. Move the date or choose another goal.',
          }),
        },
      )
      await ready()
      await user.click(screen.getByRole('radio', { name: 'Data complete' }))
      await user.click(screen.getByRole('button', { name: 'Save review' }))

      expect(await screen.findByText('Week of 12 Oct saved')).toBeInTheDocument()
      const region = await screen.findByRole('region', { name: 'What changed' })
      expect(within(region).getByText(/The plan was not re-planned/)).toBeInTheDocument()
      expect(
        within(region).getByText(/The goal date has passed. Move the date or choose another goal./),
      ).toBeInTheDocument()
    })

    test('a save that did not re-plan shows no What changed section', async () => {
      const user = userEvent.setup()
      renderReview(
        { plan: v2Plan(), weeks: { [W]: fullWeek }, reviews: { [W]: decided } },
        {
          [`PUT /api/reviews/${W}`]: () => ({
            ...makeReview(W, { id: 'r1', dataStatus: 'missing', ...decided }),
            revision: null,
          }),
        },
      )
      await ready()
      await user.click(screen.getByRole('radio', { name: 'Missing data' }))
      await user.click(screen.getByRole('button', { name: 'Save review' }))
      expect(await screen.findByText('Week of 12 Oct saved')).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'What changed' })).not.toBeInTheDocument()
    })

    test('with no decision from the server yet, the page says so and still saves', async () => {
      renderReview({ plan: v2Plan(), weeks: { [W]: fullWeek } })
      await ready()
      expect(screen.getByText('The weekly decision is not ready yet.')).toBeInTheDocument()
    })

    test('a pain sentence of a session links to the Warning signs page', async () => {
      renderReview({
        plan: v2Plan([
          makeSession({
            id: 's1',
            status: 'completed',
            activityId: 'a1',
            execution: {
              completion: 'completed',
              intensity: 'on',
              effort: {
                score: 1,
                confidence: 'low',
                parts: { rpeDelta: null, feel: null, hrResidualZ: 1.4, paceResidualPct: null },
              },
              conditions: { wbgtC: null, heatAdjusted: false, gradeAdjusted: false },
              flags: [],
              lines: ['Pain 6 of 10 reported. See Warning signs before the next run.'],
            },
          }),
        ]),
        weeks: { [W]: fullWeek },
      })
      await ready()
      const section = screen.getByRole('region', { name: 'Planned sessions' })
      expect(within(section).getByRole('link', { name: 'Warning signs' })).toHaveAttribute(
        'href',
        '/warning-signs',
      )
    })

    test('leaves out an effort verdict that no rating of the runner supports', async () => {
      renderReview({
        plan: v2Plan([
          makeSession({
            id: 's1',
            status: 'completed',
            activityId: 'a1',
            execution: {
              completion: 'completed',
              intensity: 'on',
              effort: {
                score: 1,
                confidence: 'low',
                parts: { rpeDelta: null, feel: null, hrResidualZ: 1.4, paceResidualPct: null },
              },
              conditions: { wbgtC: null, heatAdjusted: false, gradeAdjusted: false },
              flags: [],
              lines: [
                '45 min against 45 planned (100%).',
                'Intensity stayed in the target range.',
                'Effort felt harder than expected.',
              ],
            },
          }),
        ]),
        weeks: { [W]: fullWeek },
      })
      await ready()
      const section = screen.getByRole('region', { name: 'Planned sessions' })
      expect(within(section).getByText('45 min against 45 planned (100%).')).toBeInTheDocument()
      expect(within(section).getByText('Intensity stayed in the target range.')).toBeInTheDocument()
      expect(within(section).queryByText(/^Effort felt/)).not.toBeInTheDocument()
    })

    test('lists the sessions of the week with what happened, in words that never say missed or behind', async () => {
      const user = userEvent.setup()
      renderReview({
        plan: v2Plan([
          makeSession({
            id: 's1',
            status: 'completed',
            activityId: 'a1',
            execution: {
              completion: 'completed',
              intensity: 'on',
              effort: {
                score: 0,
                confidence: 'moderate',
                parts: { rpeDelta: 0, feel: 3, hrResidualZ: null, paceResidualPct: null },
              },
              conditions: { wbgtC: null, heatAdjusted: false, gradeAdjusted: false },
              flags: [],
              lines: [
                '45 min against 45 planned (100%).',
                'Intensity stayed in the target range.',
                'Effort matched expectation.',
              ],
            },
          }),
          makeSession({
            id: 's2',
            date: '2026-10-15',
            title: 'Threshold intervals',
            status: 'skipped',
          }),
          makeSession({
            id: 's3',
            date: '2026-10-17',
            title: 'Long run',
            status: 'partial',
            execution: {
              completion: 'partial',
              intensity: 'below',
              effort: {
                score: 2,
                confidence: 'low',
                parts: { rpeDelta: 2, feel: null, hrResidualZ: null, paceResidualPct: null },
              },
              conditions: { wbgtC: 24, heatAdjusted: true, gradeAdjusted: false },
              flags: ['heat'],
              lines: [
                '70 min against 100 planned (70%).',
                'Effort felt much harder than expected.',
                'Warm conditions (WBGT about 24 C): the heart-rate expectation was raised and pace was not judged.',
              ],
            },
          }),
          makeSession({ id: 's4', weekStart: CURRENT, date: '2026-10-20', title: 'Later run' }),
        ]),
        weeks: { [W]: fullWeek },
      })
      await ready()

      const section = screen.getByRole('region', { name: 'Planned sessions' })
      const items = within(section).getAllByRole('listitem')
      expect(items).toHaveLength(3)
      expect(within(items[0] as HTMLElement).getByText('Easy run')).toBeInTheDocument()
      expect(within(items[0] as HTMLElement).getByText('Completed')).toBeInTheDocument()
      expect(
        within(items[0] as HTMLElement).getByText('Effort matched expectation.'),
      ).toBeInTheDocument()
      // The engine's lines are the summary; the page adds no second wording of the same facts.
      expect(within(items[0] as HTMLElement).getAllByText(/target range|target zone/)).toHaveLength(
        1,
      )
      expect(within(items[0] as HTMLElement).queryByText(/^Felt /)).not.toBeInTheDocument()
      expect(within(items[1] as HTMLElement).getByText('Skipped')).toBeInTheDocument()
      expect(within(items[2] as HTMLElement).getByText('Partly done')).toBeInTheDocument()
      expect(within(items[2] as HTMLElement).getAllByText(/harder than expected/)).toHaveLength(1)
      expect(within(items[2] as HTMLElement).getByText(/WBGT about 24 C/)).toBeInTheDocument()
      expect(section.textContent).not.toMatch(/missed|behind/i)

      await user.click(
        within(items[0] as HTMLElement).getByRole('button', { name: 'Why: Easy run' }),
      )
      const drawer = await screen.findByRole('dialog', { name: 'Evidence' })
      expect(drawer).toHaveTextContent('e-1')
      expect(explainOf(drawer)).toEqual({ subject: 'session', id: expect.any(String) as string })
    })

    test('a session linked to a run with a track shows the run’s route drawing, read in one request', async () => {
      const api = renderReview(
        {
          plan: v2Plan([
            makeSession({ id: 's1', status: 'completed', activityId: 'a1' }),
            makeSession({ id: 's2', date: '2026-10-14', title: 'Second run', activityId: 'a2' }),
          ]),
          weeks: { [W]: fullWeek },
          activities: [
            makeActivity({ id: 'a1', date: W }),
            makeActivity({ id: 'a2', date: '2026-10-14' }),
          ],
        },
        { 'GET /api/activities/glyphs': () => ({ glyphs: { a1: { d: 'M0 0L100 100' } } }) },
      )
      await ready()
      const section = screen.getByRole('region', { name: 'Planned sessions' })
      await waitFor(() => {
        expect(section.querySelectorAll('svg')).toHaveLength(1)
      })
      expect(section.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
      const items = within(section).getAllByRole('listitem')
      expect(items[0]!.querySelector('svg')).not.toBeNull()
      expect(items[1]!.querySelector('svg')).toBeNull()
      expect(api.calls.filter((c) => c.url.startsWith('/api/activities/glyphs'))).toHaveLength(1)
    })

    test('a version-1 plan still uses the live suggestion and has no sessions section', async () => {
      renderReview({ weeks: { [W]: fullWeek } })
      await ready()
      expect(screen.queryByRole('region', { name: 'Planned sessions' })).not.toBeInTheDocument()
      expect(screen.getByRole('radio', { name: 'Repeat' })).toBeInTheDocument()
    })
  })

  describe('zone proposals', () => {
    test('no proposals, no section', async () => {
      renderReview({ plan: v2Plan(), weeks: { [W]: fullWeek } })
      await ready()
      expect(screen.queryByRole('region', { name: 'Zone proposals' })).not.toBeInTheDocument()
    })

    test('shows the change, its reason and observations; Accept posts and toasts', async () => {
      const user = userEvent.setup()
      let proposals = [makeProposal()]
      const api = renderReview(
        { plan: v2Plan(), weeks: { [W]: fullWeek } },
        {
          'GET /api/zones/proposals': () => proposals,
          'POST /api/zones/proposals/zp1/accept': () => {
            proposals = []
            return {}
          },
        },
      )
      await ready()

      const region = await screen.findByRole('region', { name: 'Zone proposals' })
      expect(within(region).getByText('Threshold pace')).toBeInTheDocument()
      expect(within(region).getByText('5:30 /km to 5:20 /km')).toBeInTheDocument()
      expect(
        within(region).getByText('The last 3 threshold sessions felt easier than expected.'),
      ).toBeInTheDocument()
      expect(within(region).getByText('Based on 3 sessions.')).toBeInTheDocument()

      await user.click(within(region).getByRole('button', { name: 'Why: Threshold pace change' }))
      const drawer = await screen.findByRole('dialog', { name: 'Evidence' })
      expect(drawer).toHaveTextContent('C8')
      expect(explainOf(drawer)).toEqual({ subject: 'zone', boundary: 'thresholdPace' })
      await user.keyboard('{Escape}')

      await user.click(within(region).getByRole('button', { name: 'Accept Threshold pace change' }))
      expect(await screen.findByText('Zones updated')).toBeInTheDocument()
      expect(
        api.calls.some((c) => c.method === 'POST' && c.url === '/api/zones/proposals/zp1/accept'),
      ).toBe(true)
      await waitFor(() => {
        expect(screen.queryByRole('region', { name: 'Zone proposals' })).not.toBeInTheDocument()
      })
    })

    test('Decline posts and toasts; zones stay as they were', async () => {
      const user = userEvent.setup()
      let proposals = [makeProposal()]
      const api = renderReview(
        { plan: v2Plan(), weeks: { [W]: fullWeek } },
        {
          'GET /api/zones/proposals': () => proposals,
          'POST /api/zones/proposals/zp1/decline': () => {
            proposals = []
            return undefined
          },
        },
      )
      await ready()
      await user.click(await screen.findByRole('button', { name: 'Decline Threshold pace change' }))
      expect(await screen.findByText('Proposal declined. Zones are unchanged.')).toBeInTheDocument()
      expect(api.calls.some((c) => c.url === '/api/zones/proposals/zp1/decline')).toBe(true)
    })

    test('a failed accept is stated and the proposal stays', async () => {
      const user = userEvent.setup()
      renderReview(
        { plan: v2Plan(), weeks: { [W]: fullWeek }, proposals: [makeProposal()] },
        {
          'POST /api/zones/proposals/zp1/accept': () => ({
            status: 409,
            body: { error: { code: 'conflict', message: 'The proposal is out of date.' } },
          }),
        },
      )
      await ready()
      await user.click(await screen.findByRole('button', { name: 'Accept Threshold pace change' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Zone change not saved. The proposal is out of date.',
      )
      expect(screen.getByRole('region', { name: 'Zone proposals' })).toBeInTheDocument()
    })

    test("a critical speed proposal is shown as a pace, in the runner's units", async () => {
      renderReview({
        plan: v2Plan(),
        weeks: { [W]: fullWeek },
        proposals: [makeProposal({ boundary: 'cs', from: 4, to: 4.1, reason: 'Efforts agree.' })],
      })
      await ready()
      expect(await screen.findByText('Critical speed')).toBeInTheDocument()
      expect(screen.getByText('4:10 /km to 4:04 /km')).toBeInTheDocument()
    })

    describe('the own easy ceiling (rules C4, C8)', () => {
      const evidence = (direction: 'lower' | 'higher'): OwnCeilingEvidence => ({
        direction,
        lt1SpeedMps: 3,
        estimates: direction === 'lower' ? [131, 132, 131] : [150, 151, 150],
        runs: [
          { date: '2026-10-05', speedMps: 2.8, avgHr: 128 },
          { date: '2026-10-07', speedMps: 3.1, avgHr: 134 },
        ],
        maxWbgtC: 15,
      })

      test('a lower ceiling shows the readings and the runs, with neutral wording', async () => {
        renderReview({
          plan: v2Plan(),
          weeks: { [W]: fullWeek },
          proposals: [
            makeProposal({
              boundary: 'lt1Hr',
              from: 144,
              to: 132,
              reason:
                'On 10 cool runs with clean heart-rate data, the line of heart rate against pace gives 131 bpm at the easy pace limit, against the current 144 bpm. Moving the easy heart-rate limit down to 132 bpm would match the line; confirm or decline.',
              rules: ['C8', 'C4', 'A8'],
              evidence: evidence('lower'),
            }),
          ],
        })
        await ready()
        const region = await screen.findByRole('region', { name: 'Zone proposals' })
        expect(within(region).getByText('Easy heart rate limit')).toBeInTheDocument()
        expect(within(region).getByText('144 bpm to 132 bpm')).toBeInTheDocument()
        expect(within(region).getByText(/down to 132 bpm would match the line/)).toBeInTheDocument()
        expect(
          within(region).getByText(
            /Read at the easy pace limit, 5:33 \/km, the line gave 131 bpm, 132 bpm, 131 bpm over the last three cool runs\. Only runs at or below 15 C/,
          ),
        ).toBeInTheDocument()
        expect(within(region).getByText('The 2 runs')).toBeInTheDocument()
        expect(within(region).getByText(/5 Oct: 5:57 \/km, 128 bpm average/)).toBeInTheDocument()
        expect(within(region).queryByText(/^Based on/)).not.toBeInTheDocument()
        expect(
          within(region).getByRole('button', { name: 'Accept Easy heart rate limit change' }),
        ).toBeInTheDocument()
        expect(
          within(region).getByRole('button', { name: 'Decline Easy heart rate limit change' }),
        ).toBeInTheDocument()
        assertCleanCopy(region.textContent ?? '')
      })

      test('a higher ceiling says what it allows and what it needed', async () => {
        renderReview({
          plan: v2Plan(),
          weeks: { [W]: fullWeek },
          proposals: [
            makeProposal({
              boundary: 'lt1Hr',
              from: 144,
              to: 149,
              reason:
                'On 14 cool runs with clean heart-rate data, the line of heart rate against pace gives 150 bpm at the easy pace limit, against the current 144 bpm. A higher limit allows more intensity on every easy step, so this offer needed more runs and a closer agreement than a lower one, and moves the limit by at most 5 bpm. Moving it to 149 bpm would match the line as far as that allows; confirm or decline.',
              rules: ['C8', 'C4', 'A8'],
              evidence: evidence('higher'),
            }),
          ],
        })
        await ready()
        const region = await screen.findByRole('region', { name: 'Zone proposals' })
        expect(within(region).getByText('144 bpm to 149 bpm')).toBeInTheDocument()
        expect(within(region).getByText(/more intensity on every easy step/)).toBeInTheDocument()
        assertCleanCopy(region.textContent ?? '')
      })
    })
  })
})

describe('ReviewPage: strength (design 12.2 and 12.4)', () => {
  const week = (weekStart: string, over: Partial<WeekHistory> = {}): WeekHistory => ({
    weekStart,
    planned: 2,
    logged: 2,
    sets: 9,
    moved: [],
    ...over,
  })
  const squatUp = { exerciseId: 'back-squat', fromG: lb(110), toG: lb(115) }
  const rdlDown = { exerciseId: 'dumbbell-rdl', fromG: lb(40), toG: lb(35) }
  const lines = () => screen.queryByRole('list', { name: 'Lifts that moved' })

  describe('the lines for the lifts that moved', () => {
    test('shows one line for each lift that moved under a week with a logged session, with a link to its history', async () => {
      renderReview({
        weeks: { [W]: fullWeek },
        strength: makeView({
          asOf: TODAY,
          weeks: [week(W, { moved: [squatUp, rdlDown] })],
        }),
      })
      await ready()
      const list = await screen.findByRole('list', { name: 'Lifts that moved' })
      const items = within(list).getAllByRole('listitem')
      expect(items.map((item) => item.firstChild?.textContent)).toEqual([
        'Back squat 110 lb to 115 lb',
        'Dumbbell Romanian deadlift 40 lb to 35 lb',
      ])
      // the line sits under the week's own "N of M strength sessions"
      expect(screen.getByText('2 of 2 strength sessions').compareDocumentPosition(list)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      )
      // the link names the lift, and the Strength page opens its history on arrival
      const link = within(items[0]!).getByRole('link', { name: 'History of Back squat' })
      expect(link).toHaveAttribute('href', '/strength?lift=back-squat')
      expect(link).toHaveTextContent('History')
      expect(
        within(items[1]!).getByRole('link', { name: 'History of Dumbbell Romanian deadlift' }),
      ).toHaveAttribute('href', '/strength?lift=dumbbell-rdl')
      expectCleanCopy(document.body)
    })

    test("reads the loads in the runner's weight unit", async () => {
      renderReview(
        {
          weeks: { [W]: fullWeek },
          strength: makeView({ asOf: TODAY, weeks: [week(W, { moved: [squatUp] })] }),
        },
        {
          'GET /api/settings': () => ({
            email: 'runner@example.com',
            displayName: null,
            units: 'km',
            weightUnit: 'kg',
          }),
        },
      )
      await ready()
      const list = await screen.findByRole('list', { name: 'Lifts that moved' })
      expect(
        within(list).getByText(
          `Back squat ${formatLoad(lb(110), 'kg')} to ${formatLoad(lb(115), 'kg')}`,
        ),
      ).toBeInTheDocument()
      expect(list.textContent).toContain(' kg')
      expect(list.textContent).not.toContain(' lb')
    })

    test('shows nothing for a week in which no lift moved, and for a week the view does not hold', async () => {
      renderReview({
        weeks: { [W]: fullWeek },
        strength: makeView({
          asOf: TODAY,
          weeks: [week(W), week('2026-10-05', { moved: [squatUp] })],
        }),
      })
      await ready()
      await waitFor(() => {
        expect(screen.getByText('2 of 2 strength sessions')).toBeInTheDocument()
      })
      expect(lines()).not.toBeInTheDocument()
      cleanup()

      renderReview({
        weeks: { [W]: fullWeek },
        strength: makeView({ asOf: TODAY, weeks: [week('2026-10-05', { moved: [squatUp] })] }),
      })
      await ready()
      expect(lines()).not.toBeInTheDocument()
    })

    test('shows nothing for a week with no logged session', async () => {
      renderReview({
        weeks: { [W]: fullWeek },
        strength: makeView({
          asOf: TODAY,
          weeks: [week(W, { logged: 0, sets: 0, moved: [squatUp] })],
        }),
      })
      await ready()
      expect(lines()).not.toBeInTheDocument()
    })

    test('follows the week the picker chooses', async () => {
      const user = userEvent.setup()
      renderReview({
        weeks: { [W]: fullWeek },
        strength: makeView({
          asOf: TODAY,
          weeks: [
            week('2026-10-05', {
              moved: [{ exerciseId: 'back-squat', fromG: lb(105), toG: lb(110) }],
            }),
            week(W, { moved: [squatUp] }),
          ],
        }),
      })
      await ready()
      expect(await screen.findByText('Back squat 110 lb to 115 lb')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Previous week' }))
      await ready('Week of 5 Oct')
      expect(await screen.findByText('Back squat 105 lb to 110 lb')).toBeInTheDocument()
      expect(screen.queryByText('Back squat 110 lb to 115 lb')).not.toBeInTheDocument()
    })

    test('makes no request beyond the one Strength read, and leaves the review as it was', async () => {
      const api = renderReview({
        weeks: { [W]: fullWeek },
        strength: makeView({ asOf: TODAY, weeks: [week(W, { moved: [squatUp] })] }),
      })
      await ready()
      await screen.findByRole('list', { name: 'Lifts that moved' })
      const strengthCalls = api.calls.filter((call) => call.url.startsWith('/api/strength'))
      expect(new Set(strengthCalls.map((call) => `${call.method} ${call.url}`))).toEqual(
        new Set(['GET /api/strength']),
      )
      // a read only: nothing is written by looking at a week
      expect(api.calls.filter((call) => call.method !== 'GET')).toEqual([])
    })

    test('leaves the review whole when the Strength view cannot be read', async () => {
      renderReview({ weeks: { [W]: fullWeek }, strength: null })
      await ready()
      expect(screen.getByText('2 of 2 strength sessions')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Save review' })).toBeInTheDocument()
      expect(lines()).not.toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  describe('the question about a lower weekly count', () => {
    const QUESTION = 'Two a week is the plan; one fits a busy stretch too. Plan one a week?'
    // three finished weeks with one session of two logged, and the week in progress
    const low = (over: Partial<ReturnType<typeof makeView>> = {}) =>
      makeView({
        asOf: TODAY,
        weeks: [
          week('2026-09-28', { logged: 1 }),
          week('2026-10-05', { logged: 1 }),
          week(W, { logged: 1 }),
          week(CURRENT, { logged: 0 }),
        ],
        lowCountWeeks: P.f9.countPromptWeeks.value,
        countPrompt: true,
        ...over,
      })

    test('is asked on the Review page too, after the week form', async () => {
      renderReview({ weeks: { [W]: fullWeek }, strength: low() })
      await ready()
      const group = await screen.findByRole('group', { name: QUESTION })
      expect(group).toHaveTextContent(QUESTION)
      expect(
        screen.getByRole('button', { name: 'Save review' }).compareDocumentPosition(group),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      expect(
        group.compareDocumentPosition(screen.getByRole('heading', { name: 'Reviewed weeks' })),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      expectCleanCopy(document.body)
    })

    test('is not asked, and the Profile is not read, while the server does not call for it', async () => {
      const api = renderReview({ weeks: { [W]: fullWeek } })
      await ready()
      await waitFor(() => {
        expect(api.calls.map((call) => call.url)).toContain('/api/strength')
      })
      expect(screen.queryByRole('group', { name: QUESTION })).not.toBeInTheDocument()
      expect(api.calls.map((call) => call.url)).not.toContain('/api/profile')
    })

    test('"Plan 1 a week" changes the Profile choice and nothing else', async () => {
      const user = userEvent.setup()
      const api = renderReview(
        { weeks: { [W]: fullWeek }, strength: low() },
        {
          'PUT /api/profile': ({ body }) => ({ ...PROFILE, ...(body as object) }),
        },
      )
      await ready()
      const group = await screen.findByRole('group', { name: QUESTION })
      expect(api.calls.filter((call) => call.method !== 'GET')).toEqual([])

      await user.click(within(group).getByRole('button', { name: 'Plan 1 a week' }))

      expect(
        await screen.findByText(
          'From the next weekly update the plan asks for one strength session a week.',
        ),
      ).toBeInTheDocument()
      expect(screen.queryByRole('group', { name: QUESTION })).not.toBeInTheDocument()
      // one field: the rest of the Profile is the route's to keep
      expect(api.calls.filter((call) => call.method !== 'GET')).toEqual([
        { method: 'PUT', url: '/api/profile', body: { strengthPreference: 1 } },
      ])
    })

    test('keeps the question on screen until the line that answers it is there', async () => {
      const user = userEvent.setup()
      renderReview(
        { weeks: { [W]: fullWeek }, strength: low() },
        { 'PUT /api/profile': ({ body }) => ({ ...PROFILE, ...(body as object) }) },
      )
      await ready()
      const group = await screen.findByRole('group', { name: QUESTION })
      const line = 'From the next weekly update the plan asks for one strength session a week.'

      // the save lands, and the plan the Review page shows is read again before the call settles
      delayResponses(150)
      const frames: Array<{ question: boolean; answer: boolean }> = []
      const observer = new MutationObserver(() => {
        frames.push({
          question: screen.queryByRole('group', { name: QUESTION }) !== null,
          answer: screen.queryByText(line) !== null,
        })
      })
      observer.observe(document.body, { childList: true, subtree: true, characterData: true })
      await user.click(within(group).getByRole('button', { name: 'Plan 1 a week' }))
      await screen.findByText(line)
      observer.disconnect()

      expect(frames.length).toBeGreaterThan(0)
      // at no point is there neither the question nor its answer
      expect(frames.filter((frame) => !frame.question && !frame.answer)).toEqual([])
    })
  })
})

describe('the answers filled in from the week check-ins', () => {
  const prefill = {
    checkinDays: 5,
    fatigue: 7,
    fatigueAverage: 4,
    fatigueDays: 5,
    symptoms: 'mild' as const,
    symptomsBasis: 'soreness' as const,
  }
  const CARD = "From this week's check-ins"

  test('shows what the check-ins say, with the basis, and leaves the form as it is', async () => {
    renderReview({ reviews: { [W]: { prefill } } })
    await ready()
    const card = screen.getByRole('region', { name: CARD })
    expect(
      within(card).getByText('Fatigue 7 of 10, from an average of 4 of 5 over 5 days.'),
    ).toBeInTheDocument()
    expect(within(card).getByText(/^Symptoms: mild\. Soreness of 4 or more/)).toBeInTheDocument()
    expect(within(card).getByText(/^Taken from 5 days of check-ins/)).toBeInTheDocument()
    // nothing is chosen until the runner confirms
    expect(screen.getByRole('radio', { name: '7', checked: false })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Mild', checked: false })).toBeInTheDocument()
    expectCleanCopy(card)
  })

  test('Looks right fills fatigue and symptoms, says so, and the save sends them', async () => {
    const user = userEvent.setup()
    const api = renderReview(
      { reviews: { [W]: { prefill } } },
      { [`PUT /api/reviews/${W}`]: () => makeReview(W, { id: 'r1' }) },
    )
    await ready()
    await user.click(screen.getByRole('button', { name: 'Looks right' }))
    expect(
      await screen.findByText(/^Fatigue and symptoms are filled in from the check-ins/),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Filled in/ })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '7', checked: true })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Mild', checked: true })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save review' }))
    expect(await screen.findByText('Week of 12 Oct saved')).toBeInTheDocument()
    expect(api.calls.find((c) => c.method === 'PUT')?.body).toMatchObject({
      fatigue: 7,
      symptoms: 'mild',
    })
  })

  test('a change below replaces the answer and the button offers it again', async () => {
    const user = userEvent.setup()
    renderReview({ reviews: { [W]: { prefill } } })
    await ready()
    await user.click(screen.getByRole('button', { name: 'Looks right' }))
    await user.click(screen.getByRole('radio', { name: '4' }))
    expect(screen.getByRole('button', { name: 'Looks right' })).toBeInTheDocument()
    expect(screen.queryByText(/^Fatigue and symptoms are filled in/)).toBeNull()
  })

  test('offers only the answers it has, and nothing for a reviewed week or no check-ins', async () => {
    renderReview({
      reviews: {
        [W]: {
          prefill: {
            ...prefill,
            checkinDays: 1,
            fatigue: null,
            fatigueAverage: null,
            fatigueDays: 1,
          },
        },
      },
    })
    await ready()
    expect(screen.getByText(/^Fatigue: too few answers this week/)).toBeInTheDocument()
    cleanup()
    renderReview({
      reviews: { [W]: { prefill, reviewedAt: '2026-10-20T00:00:00.000Z', finalDecision: 'hold' } },
    })
    await ready()
    expect(screen.queryByRole('region', { name: CARD })).toBeNull()
    cleanup()
    renderReview()
    await ready()
    expect(screen.queryByRole('button', { name: 'Looks right' })).toBeNull()
  })
})

describe('ReviewPage: a failed load', () => {
  test('says so, and Try again reads the reviews again and shows the week', async () => {
    const user = userEvent.setup()
    const base = routes()
    let reads = 0
    const api = renderReview(
      {},
      {
        'GET /api/reviews': (request) =>
          ++reads === 1
            ? { status: 500, body: { error: { code: 'internal', message: 'Boom' } } }
            : base['GET /api/reviews']!(request),
      },
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('The review did not load.')
    const retry = screen.getByRole('button', { name: 'Try again' })
    delayResponses(100)
    await user.click(retry)
    expect(retry).toHaveFocus()
    expect(retry).toHaveAttribute('aria-busy', 'true')
    expect(await screen.findByText('Week of 12 Oct')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(api.calls.filter((call) => call.url.startsWith('/api/reviews'))).toHaveLength(2)
  })
})

describe('ReviewPage: the offer to raise the plan to match (rule E7)', () => {
  const offer = { weekStart: W, fromWeek: CURRENT, currentMin: 300, raisedMin: 345 }
  const QUESTION = 'Your recent weeks were above plan. Raise the plan to match?'

  test('asks the question with both weekly figures and how much it rises', async () => {
    renderReview({ reviews: { [W]: { raise: offer } } })
    await ready()
    expect(await screen.findByRole('heading', { name: QUESTION })).toBeInTheDocument()
    expect(
      screen.getByText(
        'From the week of Mon 19 Oct, the weekly target would be 5 h 45 min instead of 5 h, 45 min more.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Raise' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Not now' })).toBeEnabled()
    expectCleanCopy(document.body)
  })

  test('is not there when the server made no offer', async () => {
    renderReview()
    await ready()
    expect(screen.queryByRole('heading', { name: QUESTION })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Raise' })).not.toBeInTheDocument()
  })

  test('Raise sends the week and figure shown and then lists what changed', async () => {
    const user = userEvent.setup()
    const api = renderReview(
      { reviews: { [W]: { raise: offer } } },
      {
        'POST /api/plan/raise': () => ({
          revision: makeRevision({
            reason: 'raise-to-match',
            auto: false,
            summary:
              'Raised to match recent weeks: 5 h 45 min a week from Mon 19 Oct, 45 min more than the 5 h planned.',
            changes: [],
          }),
        }),
      },
    )
    await ready()
    await user.click(await screen.findByRole('button', { name: 'Raise' }))
    expect(await screen.findByRole('heading', { name: 'What changed' })).toBeInTheDocument()
    expect(
      await screen.findByText(/Raised to match recent weeks: 5 h 45 min a week/),
    ).toBeInTheDocument()
    const posts = api.calls.filter((c) => c.method === 'POST' && c.url === '/api/plan/raise')
    expect(posts).toHaveLength(1)
    expect(posts[0]!.body).toEqual({
      weekStart: W,
      fromWeek: CURRENT,
      currentMin: 300,
      raisedMin: 345,
    })
  })

  test('Not now is sent once, changes nothing in the plan and says so', async () => {
    const user = userEvent.setup()
    const api = renderReview(
      { reviews: { [W]: { raise: offer } } },
      { [`PUT /api/reviews/${W}/raise`]: () => ({ status: 204, body: undefined }) },
    )
    await ready()
    await user.click(await screen.findByRole('button', { name: 'Not now' }))
    expect((await screen.findAllByText('Plan left as it is')).length).toBeGreaterThan(0)
    const puts = api.calls.filter((c) => c.method === 'PUT' && c.url === `/api/reviews/${W}/raise`)
    expect(puts).toHaveLength(1)
    expect(puts[0]!.body).toEqual({ answer: 'declined' })
    expect(api.calls.some((c) => c.url === '/api/plan/raise')).toBe(false)
  })

  test('a refused Raise reads the reviews and the plan again and says nothing was raised', async () => {
    const user = userEvent.setup()
    let offered = true
    const api = renderReview(
      { reviews: { [W]: { raise: offer } } },
      {
        'GET /api/reviews': ({ query }) =>
          weekStartsBetween(query.get('from') ?? '', query.get('to') ?? '').map((weekStart) =>
            makeReview(weekStart, weekStart === W && offered ? { raise: offer } : {}),
          ),
        'POST /api/plan/raise': () => {
          offered = false
          return {
            status: 409,
            body: { error: { code: 'conflict', message: 'This preview is out of date.' } },
          }
        },
      },
    )
    await ready()
    const reads = () =>
      api.calls.filter((c) => c.method === 'GET' && c.url.startsWith('/api/reviews'))
    const before = reads().length
    await user.click(await screen.findByRole('button', { name: 'Raise' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The plan changed since this was shown; nothing was raised.',
    )
    await waitFor(() => {
      expect(reads().length).toBeGreaterThan(before)
    })
    // the offer was read again and is gone; the reason stays
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Raise' })).not.toBeInTheDocument()
    })
    expect(screen.getByRole('alert')).toHaveTextContent('nothing was raised')
  })

  test('a stale Not now says nothing was changed and reads the reviews again', async () => {
    const user = userEvent.setup()
    const api = renderReview(
      { reviews: { [W]: { raise: offer } } },
      {
        [`PUT /api/reviews/${W}/raise`]: () => ({
          status: 409,
          body: { error: { code: 'conflict', message: 'The plan changed.' } },
        }),
      },
    )
    await ready()
    const before = api.calls.filter((c) => c.url.startsWith('/api/reviews')).length
    await user.click(await screen.findByRole('button', { name: 'Not now' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The plan changed since this was shown; nothing was changed.',
    )
    await waitFor(() => {
      expect(api.calls.filter((c) => c.url.startsWith('/api/reviews')).length).toBeGreaterThan(
        before,
      )
    })
  })

  test('keeps focus on the result line after an answer', async () => {
    const user = userEvent.setup()
    renderReview(
      { reviews: { [W]: { raise: offer } } },
      { [`PUT /api/reviews/${W}/raise`]: () => ({ status: 204, body: undefined }) },
    )
    await ready()
    await user.click(await screen.findByRole('button', { name: 'Not now' }))
    const line = (await screen.findAllByText('Plan left as it is')).find(
      (el) => el.tagName === 'P',
    )!
    expect(line).toHaveAttribute('aria-live', 'polite')
    await waitFor(() => {
      expect(line).toHaveFocus()
    })
  })

  test('says the plan was not changed when the server refuses', async () => {
    const user = userEvent.setup()
    renderReview(
      { reviews: { [W]: { raise: offer } } },
      {
        'POST /api/plan/raise': () => ({
          status: 409,
          body: { error: { code: 'conflict', message: 'This preview is out of date.' } },
        }),
      },
    )
    await ready()
    await user.click(await screen.findByRole('button', { name: 'Raise' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The plan changed since this was shown; nothing was raised.',
    )
    expect(screen.getByRole('button', { name: 'Not now' })).toBeEnabled()
  })
})
