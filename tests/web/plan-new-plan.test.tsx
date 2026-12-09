// The new-plan form: a preview step before the plan is generated, the line that says what it
// replaces, the swap of a stale preview, and the toast with Undo that brings the replaced plan back.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type {
  ArchivedPlanView,
  GeneratePreview,
  Goal,
  PlanWithSessions,
  WeekRow,
} from '../../shared/types.ts'
import { ToastProvider } from '../../web/components/Toast.tsx'
import { PlanPage } from '../../web/pages/PlanPage.tsx'
import {
  activityPage,
  expectCleanCopy,
  mockApi,
  renderWithProviders,
  type MockRoutes,
} from './helpers.tsx'
import {
  makeGeneratePreview,
  makeProfile,
  makeRevision,
  makeV2Plan,
  settings,
} from './plan-fixtures.ts'
import { makeToday } from './today-fixtures.ts'
import { sheetRoutes } from './wrist-fixtures.ts'

vi.mock('../../web/components/WhyDrawer.tsx', () => ({
  WhyDrawer: () => null,
}))

const halfGoal = {
  id: 'g1',
  name: 'Spring half',
  status: 'target',
  isActive: true,
  targetDate: '2027-03-07',
  distanceM: 21098,
} as Goal

/** The toast of a plan that can be brought back: it holds with Undo until dismissed. */
const UNDO_TOAST = 'New plan built. The old plan can also be brought back later from Goals.'
const HASH = 'a'.repeat(64)
const NEWER = 'b'.repeat(64)

type Replaces = NonNullable<GeneratePreview['replaces']>

const replaces = (over: Partial<Replaces> = {}): Replaces => ({
  planId: 'p0',
  goalName: 'Spring half',
  sameGoal: true,
  weeks: 10,
  restorable: true,
  restoreReason: null,
  runsLinked: 0,
  editedWeeks: 0,
  editedSessions: 0,
  ...over,
})

const archived = (over: Partial<ArchivedPlanView> = {}): ArchivedPlanView => ({
  id: 'p0',
  goalId: 'g1',
  goalName: 'Spring half',
  raceWeekStart: '2027-03-01',
  archivedAt: '2027-01-13T12:00:00.000Z',
  restorable: true,
  reason: null,
  ...over,
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-13T12:00:00'))
})

afterEach(() => {
  vi.useRealTimers()
})

function routes(plan: PlanWithSessions | null, extra: MockRoutes = {}): MockRoutes {
  return {
    'GET /api/plan': () => plan,
    'GET /api/goals': () => [halfGoal],
    'GET /api/settings': () => settings,
    'GET /api/profile': () => makeProfile(),
    'GET /api/weeks': () => [] as WeekRow[],
    'GET /api/plan/revisions': () => [makeRevision()],
    'GET /api/today': () => makeToday({ date: '2027-01-13' }),
    'GET /api/plan/disruptions': () => [],
    'GET /api/activities': () => activityPage([]),
    ...sheetRoutes(plan !== null ? plan.sessions : []),
    ...extra,
  }
}

function renderPage() {
  renderWithProviders(
    <ToastProvider>
      <PlanPage />
    </ToastProvider>,
  )
}

/** A plan in force, with "Start a new plan" opened from the Rebuild sheet and Preview asked for. */
async function previewOverPlan(extra: MockRoutes) {
  const user = userEvent.setup()
  const { calls } = mockApi(routes(makeV2Plan(), extra))
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'Rebuild from today' }))
  const rebuild = await screen.findByRole('dialog', { name: 'Rebuild from today' })
  await user.click(within(rebuild).getByRole('button', { name: 'Start a new plan' }))
  const dialog = await screen.findByRole('dialog', { name: 'Start a new plan' })
  await user.click(within(dialog).getByRole('button', { name: 'Preview' }))
  await within(dialog).findByRole('heading', { name: 'What this plan changes' })
  return { user, calls, dialog }
}

describe('The new-plan form, the preview', () => {
  test('a first plan: names what the plan is, replaces nothing, and generates with the hash', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi(
      routes(null, { 'POST /api/plan/generate': () => ({ status: 201, body: makeV2Plan() }) }),
    )
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Preview' }))
    expect(
      await screen.findByRole('heading', { name: 'What this plan changes' }),
    ).toBeInTheDocument()
    expect(screen.getByText('A new plan for Spring half: 2 weeks, 8 sessions.')).toBeInTheDocument()
    expect(screen.getByText('This is the first plan, so nothing is replaced.')).toBeInTheDocument()
    const table = screen.getByRole('region', { name: 'Weeks that change with these settings' })
    expect(within(table).getAllByRole('row')).toHaveLength(3)
    // nothing is written by the preview
    expect(calls.some((c) => c.url === '/api/plan/generate')).toBe(false)
    expectCleanCopy(document.body)

    await user.click(screen.getByRole('button', { name: 'Generate plan' }))
    expect(await screen.findByText('New plan built')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
    expect(calls.find((c) => c.url === '/api/plan/generate')?.body).toMatchObject({
      goalId: 'g1',
      expectHash: HASH,
    })
  })

  test('Change settings goes back to the form with the choices kept', async () => {
    const { user, dialog } = await previewOverPlan({
      'POST /api/plan/generate/preview': () => makeGeneratePreview({ replaces: replaces() }),
    })
    await user.click(within(dialog).getByRole('button', { name: 'Change settings' }))
    expect(within(dialog).getByRole('button', { name: 'Preview' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Generate plan' })).toBeNull()
  })

  test('the same goal: the current plan is replaced by a new one and kept', async () => {
    const { dialog } = await previewOverPlan({
      'POST /api/plan/generate/preview': () => makeGeneratePreview({ replaces: replaces() }),
    })
    expect(
      within(dialog).getByText(
        'This replaces the current plan for Spring half (10 weeks) with a new one for the same goal.',
      ),
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText('The current plan is kept, and Undo or Goals brings it back.'),
    ).toBeInTheDocument()
    expect(within(dialog).queryByText(/already linked/)).toBeNull()
    expect(within(dialog).queryByText(/Not carried over/)).toBeNull()
    expectCleanCopy(dialog)
  })

  test('another goal: says so, and the runs linked to the old plan stay with it', async () => {
    const { dialog } = await previewOverPlan({
      'POST /api/plan/generate/preview': () =>
        makeGeneratePreview({
          goalName: 'Autumn marathon',
          replaces: replaces({ sameGoal: false, runsLinked: 3 }),
        }),
    })
    expect(
      within(dialog).getByText(
        'This replaces the current plan for Spring half (10 weeks) with one for another goal.',
      ),
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText('Runs already linked to the current plan stay with it: 3.'),
    ).toBeInTheDocument()
  })

  test('edited weeks and sessions are named as not carried over', async () => {
    const { dialog } = await previewOverPlan({
      'POST /api/plan/generate/preview': () =>
        makeGeneratePreview({
          replaces: replaces({ runsLinked: 1, editedWeeks: 2, editedSessions: 1 }),
        }),
    })
    expect(
      within(dialog).getByText('Runs already linked to the current plan stay with it: 1.'),
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText('Not carried over: 2 edited weeks and 1 edited session.'),
    ).toBeInTheDocument()
    expectCleanCopy(dialog)
  })

  test('a replaced plan that cannot be restored is kept but not offered back, with the reason', async () => {
    const reason = 'The goal is finished or dropped, so its plan cannot be restored.'
    const { dialog } = await previewOverPlan({
      'POST /api/plan/generate/preview': () =>
        makeGeneratePreview({
          replaces: replaces({ restorable: false, restoreReason: reason }),
        }),
    })
    expect(
      within(dialog).getByText(
        `The current plan is kept as archived, but it cannot be brought back. ${reason}`,
      ),
    ).toBeInTheDocument()
    expect(within(dialog).queryByText(/Undo or Goals brings it back/)).toBeNull()
    expectCleanCopy(dialog)
  })

  test('a draft the plan checks refuse shows the reason and cannot be generated', async () => {
    const { dialog } = await previewOverPlan({
      'POST /api/plan/generate/preview': () =>
        makeGeneratePreview({
          replaces: replaces(),
          blocked: true,
          reasons: [{ code: 'checklist', message: 'The plan checks refuse this plan.' }],
        }),
    })
    expect(within(dialog).getByRole('alert')).toHaveTextContent('The plan checks refuse this plan.')
    expect(within(dialog).getByRole('button', { name: 'Generate plan' })).toBeDisabled()
  })
})

describe('The new-plan form, a stale preview', () => {
  test('a newer preview replaces the one on screen, says so, and the next generate sends its hash', async () => {
    let sent = 0
    const newer = makeGeneratePreview({
      hash: NEWER,
      summary: 'A new plan for Spring half: 3 weeks, 12 sessions.',
      replaces: replaces(),
    })
    const { user, calls, dialog } = await previewOverPlan({
      'POST /api/plan/generate/preview': () => makeGeneratePreview({ replaces: replaces() }),
      'GET /api/plan/archived': () => [archived()],
      'POST /api/plan/generate': () => {
        sent += 1
        return sent === 1
          ? {
              status: 409,
              body: {
                error: {
                  code: 'conflict',
                  message: 'This preview is out of date. Review the new one before applying it.',
                  details: { code: 'stale-preview', preview: newer },
                },
              },
            }
          : { status: 201, body: makeV2Plan() }
      },
    })

    await user.click(within(dialog).getByRole('button', { name: 'Generate plan' }))
    // the notice is announced, and focus moves to the step heading
    const notice = await within(dialog).findByText(
      'The plan changed while you were reading. This is the new preview.',
    )
    expect(notice).toHaveAttribute('role', 'status')
    expect(within(dialog).getByRole('heading', { name: 'What this plan changes' })).toHaveFocus()
    expect(
      within(dialog).getByText('A new plan for Spring half: 3 weeks, 12 sessions.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/New plan built/)).not.toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Generate plan' }))
    expect(await screen.findByText(UNDO_TOAST)).toBeInTheDocument()
    const generates = calls.filter((c) => c.url === '/api/plan/generate')
    expect(generates.map((c) => (c.body as { expectHash: string }).expectHash)).toEqual([
      HASH,
      NEWER,
    ])
  })
})

describe('The new-plan form, Undo', () => {
  test('the toast offers Undo, which restores the plan that was replaced', async () => {
    let restored = false
    const { user, calls, dialog } = await previewOverPlan({
      'POST /api/plan/generate/preview': () =>
        makeGeneratePreview({ replaces: replaces({ planId: 'p0' }) }),
      'GET /api/plan/archived': () => [archived({ id: 'p0' })],
      'POST /api/plan/generate': () => ({ status: 201, body: makeV2Plan() }),
      'POST /api/plan/archived/p0/restore': () => {
        restored = true
        return { planId: 'p0', goalId: 'g1', replanned: true, message: null }
      },
    })

    await user.click(within(dialog).getByRole('button', { name: 'Generate plan' }))
    expect(await screen.findByText(UNDO_TOAST)).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Start a new plan' })).not.toBeInTheDocument()
    })

    // the toast holds until it is dismissed, and Dismiss is a button the keyboard reaches
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeEnabled()
    await user.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(await screen.findByText('Previous plan restored')).toBeInTheDocument()
    expect(restored).toBe(true)
    expect(calls.filter((c) => c.url === '/api/plan/archived/p0/restore')).toHaveLength(1)
  })

  test('a plan that cannot be restored gets no Undo', async () => {
    const { user, calls, dialog } = await previewOverPlan({
      'POST /api/plan/generate/preview': () =>
        makeGeneratePreview({ replaces: replaces({ planId: 'p0' }) }),
      'GET /api/plan/archived': () => [archived({ id: 'p0', restorable: false })],
      'POST /api/plan/generate': () => ({ status: 201, body: makeV2Plan() }),
    })

    await user.click(within(dialog).getByRole('button', { name: 'Generate plan' }))
    expect(await screen.findByText('New plan built')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
    expect(calls.some((c) => c.url.endsWith('/restore'))).toBe(false)
  })

  test('a restore the server refuses says so', async () => {
    const { user, dialog } = await previewOverPlan({
      'POST /api/plan/generate/preview': () =>
        makeGeneratePreview({ replaces: replaces({ planId: 'p0' }) }),
      'GET /api/plan/archived': () => [archived({ id: 'p0' })],
      'POST /api/plan/generate': () => ({ status: 201, body: makeV2Plan() }),
      'POST /api/plan/archived/p0/restore': () => ({
        status: 409,
        body: { error: { code: 'conflict', message: 'No.' } },
      }),
    })

    await user.click(within(dialog).getByRole('button', { name: 'Generate plan' }))
    await user.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(
      await screen.findByText(
        'The previous plan could not be brought back from here. Goals lists it if it can still be restored.',
      ),
    ).toBeInTheDocument()
  })
})
