import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Goal, PlanWithSessions, PlanWithWeeks, WeekRow } from '../../shared/types.ts'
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
  AVAILABLE,
  makeDiff,
  makeProfile,
  makeRebuildFigures,
  makeRebuildPreview,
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

const tenKGoal = { ...halfGoal, name: 'Spring 10 km', distanceM: 10_000 } as Goal

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-13T12:00:00'))
})

afterEach(() => {
  vi.useRealTimers()
})

function routes(
  plan: PlanWithSessions | PlanWithWeeks | null,
  extra: MockRoutes = {},
  goal: Goal = halfGoal,
): MockRoutes {
  return {
    'GET /api/plan': () => plan,
    'GET /api/goals': () => [goal],
    'GET /api/settings': () => settings,
    'GET /api/profile': () => makeProfile(),
    'GET /api/weeks': () => [] as WeekRow[],
    'GET /api/plan/revisions': () => [makeRevision()],
    'GET /api/today': () => makeToday({ date: '2027-01-13' }),
    'GET /api/plan/disruptions': () => [],
    'GET /api/activities': () => activityPage([]),
    ...sheetRoutes(plan !== null && 'sessions' in plan ? plan.sessions : []),
    ...extra,
  }
}

async function openRebuild(plan: PlanWithSessions, extra: MockRoutes = {}, goal?: Goal) {
  const user = userEvent.setup()
  const { calls } = mockApi(routes(plan, extra, goal))
  renderWithProviders(
    <ToastProvider>
      <PlanPage />
    </ToastProvider>,
  )
  await user.click(await screen.findByRole('button', { name: 'Rebuild from today' }))
  const dialog = await screen.findByRole('dialog', { name: 'Rebuild from today' })
  return { user, calls, dialog }
}

const rebuilt = (over = {}) =>
  makeRevision({
    id: 'r5',
    reason: 'rebuild',
    auto: false,
    summary: 'Strength sessions set to 1 a week from today; the strength block keeps its place.',
    undo: AVAILABLE,
    seenAt: '2027-01-13T12:00:00.000Z',
    ...over,
  })

const checked = (group: HTMLElement, name: string) =>
  expect(within(group).getByRole('radio', { name })).toHaveAttribute('aria-checked', 'true')

describe('Rebuild from today, the settings', () => {
  test('replaces Regenerate plan on a plan with sessions, and names what stays', async () => {
    const { dialog } = await openRebuild(makeV2Plan())
    expect(screen.queryByRole('button', { name: 'Regenerate plan' })).not.toBeInTheDocument()
    expect(within(dialog).getByText(/Nothing is written until you apply it/)).toBeInTheDocument()
    expect(
      within(dialog).getByText(/Past weeks, your history, the place in the strength block/),
    ).toBeInTheDocument()
    expectCleanCopy(dialog)
  })

  test('every setting starts from the plan', async () => {
    const { dialog } = await openRebuild(
      makeV2Plan({
        recoveryCycle: '2:1',
        strengthSessions: 1,
        strengthSessionsInUse: 1,
        load: { requested: 'standard', position: 'standard', held: null, ageCapped: false },
        method: { requested: 'longer-base', effective: 'longer-base', reason: null },
      }),
    )
    checked(within(dialog).getByRole('radiogroup', { name: 'Easier week' }), 'Every 3rd week')
    checked(within(dialog).getByRole('radiogroup', { name: 'Strength sessions a week' }), '1')
    checked(within(dialog).getByRole('radiogroup', { name: 'Load' }), 'Standard')
    expect(within(dialog).getByRole('radio', { name: 'A longer base' })).toBeChecked()
  })

  test('the strength sessions the plan reads now start the field when it stored no choice', async () => {
    const { dialog } = await openRebuild(
      makeV2Plan({ strengthSessions: null, strengthSessionsInUse: 1 }),
    )
    checked(within(dialog).getByRole('radiogroup', { name: 'Strength sessions a week' }), '1')
  })

  test('Preview stays off while nothing differs from the plan, and sends only what does', async () => {
    const { user, calls, dialog } = await openRebuild(makeV2Plan({ strengthSessionsInUse: 2 }), {
      'POST /api/plan/preview': () => makeRebuildPreview(),
    })
    const preview = within(dialog).getByRole('button', { name: 'Preview' })
    expect(preview).toBeDisabled()
    const strength = within(dialog).getByRole('radiogroup', { name: 'Strength sessions a week' })
    await user.click(within(strength).getByRole('radio', { name: '1' }))
    expect(preview).toBeEnabled()
    // choosing the plan's own value again leaves nothing to preview
    await user.click(within(strength).getByRole('radio', { name: '2' }))
    expect(preview).toBeDisabled()
    await user.click(within(strength).getByRole('radio', { name: '1' }))
    await user.click(within(dialog).getByRole('radio', { name: 'Every 3rd week' }))
    await user.click(preview)
    await within(dialog).findByRole('button', { name: 'Apply to my plan' })
    expect(calls.filter((c) => c.url === '/api/plan/preview').map((c) => c.body)).toEqual([
      { type: 'rebuild', settings: { recoveryCycle: '2:1', strengthSessions: 1 } },
    ])
    expect(calls.some((c) => c.url === '/api/plan/rebuild')).toBe(false)
  })

  test('a 5 or 10 km goal offers the polarized phase and sends the model asked for', async () => {
    const { user, calls, dialog } = await openRebuild(
      makeV2Plan({ tidModel: 'polarized' }),
      { 'POST /api/plan/preview': () => makeRebuildPreview() },
      tenKGoal,
    )
    const group = await within(dialog).findByRole('radiogroup', {
      name: 'Polarized specific phase',
    })
    checked(group, 'On')
    await user.click(within(group).getByRole('radio', { name: 'Off' }))
    await user.click(within(dialog).getByRole('button', { name: 'Preview' }))
    await within(dialog).findByRole('button', { name: 'Apply to my plan' })
    expect(calls.find((c) => c.url === '/api/plan/preview')?.body).toEqual({
      type: 'rebuild',
      settings: { tidModel: 'pyramidal' },
    })
  })

  test('a half marathon has no polarized choice', async () => {
    const { dialog } = await openRebuild(makeV2Plan())
    expect(
      within(dialog).queryByRole('radiogroup', { name: 'Polarized specific phase' }),
    ).not.toBeInTheDocument()
  })
})

describe('Rebuild from today, the preview', () => {
  async function previewed(
    preview = makeRebuildPreview(),
    extra: MockRoutes = {},
    plan = makeV2Plan({ strengthSessionsInUse: 2 }),
  ) {
    const opened = await openRebuild(plan, {
      'POST /api/plan/preview': () => preview,
      ...extra,
    })
    const strength = within(opened.dialog).getByRole('radiogroup', {
      name: 'Strength sessions a week',
    })
    await opened.user.click(within(strength).getByRole('radio', { name: '1' }))
    await opened.user.click(within(opened.dialog).getByRole('button', { name: 'Preview' }))
    await within(opened.dialog).findByRole('button', { name: 'Change settings' })
    return opened
  }

  test('shows each week that changes as before and after, and counts the weeks that do not', async () => {
    const { dialog } = await previewed()
    const table = within(dialog).getByRole('region', {
      name: 'Weeks that change with these settings',
    })
    const row = within(table).getByRole('row', { name: /18 Jan/ })
    const cells = within(row)
      .getAllByRole('cell')
      .map((cell) => cell.textContent)
    expect(cells).toEqual([
      '5.0 h to 3.5 h',
      '100 min to 70 min',
      '4 runs, 1 quality',
      'Loading to Recovery',
      '2 in the block to 1 in the block',
    ])
    expect(within(dialog).getByText('3 other weeks stay as they are.')).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        'No change here comes from new runs; all of it comes from your settings.',
      ),
    ).toBeInTheDocument()
    expectCleanCopy(dialog)
  })

  test('names a taper week, and shows the run days, quality sessions and strength block that change', async () => {
    const { dialog } = await previewed(
      makeRebuildPreview(
        {},
        {
          weeks: [
            {
              weekStart: '2027-01-18',
              before: makeRebuildFigures({ phase: 'taper', runDays: 5, strengthBlock: true }),
              after: makeRebuildFigures({
                phase: 'taper',
                runDays: 4,
                qualitySessions: 0,
                strengthBlock: false,
              }),
            },
            {
              weekStart: '2027-01-25',
              before: makeRebuildFigures({ phase: 'race', targetRunMin: 200 }),
              after: makeRebuildFigures({ phase: 'race', targetRunMin: 180 }),
            },
          ],
        },
      ),
    )
    const taper = within(dialog).getByRole('row', { name: /18 Jan/ })
    expect(
      within(taper)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual([
      '4.5 h',
      '90 min',
      '5 runs, 1 quality to 4 runs, 0 quality',
      'Taper',
      '2 in the block to 2',
    ])
    expect(
      within(within(dialog).getByRole('row', { name: /25 Jan/ })).getAllByRole('cell')[3],
    ).toHaveTextContent('Race week')
  })

  test('says that stored settings change no week or session, and words the button for it', async () => {
    const { dialog } = await previewed(
      makeRebuildPreview(
        { diff: makeDiff([], []) },
        { weeks: [], unchangedWeeks: 4, changed: ['strengthSessions'] },
      ),
    )
    expect(
      within(dialog).getByText(/These settings are stored but change no week or session/),
    ).toBeInTheDocument()
    expect(within(dialog).queryByText(/No week changes its figures/)).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Save the settings' })).toBeEnabled()
  })

  test('words a released target by the week it lands on', async () => {
    const { dialog } = await previewed(
      makeRebuildPreview(
        {},
        {
          weeks: [
            {
              weekStart: '2027-01-18',
              before: makeRebuildFigures({ targetRunMin: 330 }),
              after: makeRebuildFigures({ targetRunMin: 270 }),
            },
          ],
          releasedTargets: [{ weekStart: '2027-01-18', askedMin: 330, nowMin: 270 }],
        },
      ),
    )
    expect(
      within(dialog).getByText(
        'The target of 5.5 h you set for the week of 18 Jan is not kept: the new settings set that week at 4.5 h. Undo gives it back.',
      ),
    ).toBeInTheDocument()
    expect(within(dialog).queryByText(/a recovery week now falls there/)).not.toBeInTheDocument()
  })

  test('moves focus to the preview heading when the preview opens', async () => {
    const { dialog } = await previewed()
    expect(
      within(dialog).getByRole('heading', { name: 'What these settings change' }),
    ).toHaveFocus()
  })

  test('says how much an update from new runs alone would change', async () => {
    const { dialog } = await previewed(
      makeRebuildPreview({}, { fromData: { sessions: 3, weeks: 2 } }),
    )
    expect(
      within(dialog).getByText(
        'Updating from your latest runs alone would change 3 sessions in 2 weeks; the rest of this comes from your settings.',
      ),
    ).toBeInTheDocument()
  })

  test('lists a target of the runner that the new settings take back', async () => {
    const { dialog } = await previewed(
      makeRebuildPreview(
        {},
        { releasedTargets: [{ weekStart: '2027-01-18', askedMin: 330, nowMin: 210 }] },
      ),
    )
    expect(
      within(dialog).getByText(
        'The target of 5.5 h you set for the week of 18 Jan is not kept: a recovery week now falls there, at 3.5 h. Undo gives it back.',
      ),
    ).toBeInTheDocument()
  })

  test('Change settings goes back to the settings, which keep what was chosen', async () => {
    const { user, dialog } = await previewed()
    await user.click(within(dialog).getByRole('button', { name: 'Change settings' }))
    const strength = within(dialog).getByRole('radiogroup', { name: 'Strength sessions a week' })
    checked(strength, '1')
    expect(within(dialog).getByRole('button', { name: 'Preview' })).toBeEnabled()
  })

  test('settings that already hold show nothing to apply', async () => {
    const { dialog } = await previewed(
      makeRebuildPreview(
        { summary: "These settings are already the plan's; nothing to rebuild." },
        { noop: true, changed: [], weeks: [], unchangedWeeks: 0 },
      ),
    )
    expect(
      within(dialog).getByText(
        'This plan already has these settings, so there is nothing to apply.',
      ),
    ).toBeInTheDocument()
    expect(
      within(dialog).queryByRole('button', { name: 'Apply to my plan' }),
    ).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('region')).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Done' })).toBeEnabled()
  })

  test('a rebuild the plan checks refuse says why and cannot be applied', async () => {
    const { dialog } = await previewed(
      makeRebuildPreview({
        blocked: true,
        reasons: [{ code: 'checklist', message: 'The plan did not pass the plan checks.' }],
      }),
    )
    expect(within(dialog).getByText('The plan did not pass the plan checks.')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Apply to my plan' })).toBeDisabled()
  })
})

describe('Rebuild from today, applying it', () => {
  test('sends the preview with its hash, then shows the revision with its undo', async () => {
    const { user, calls, dialog } = await openRebuild(makeV2Plan({ strengthSessionsInUse: 2 }), {
      'POST /api/plan/preview': () => makeRebuildPreview({ hash: 'c'.repeat(64) }),
      'POST /api/plan/rebuild': () => ({ revision: rebuilt() }),
    })
    const strength = within(dialog).getByRole('radiogroup', { name: 'Strength sessions a week' })
    await user.click(within(strength).getByRole('radio', { name: '1' }))
    await user.click(within(dialog).getByRole('button', { name: 'Preview' }))
    await user.click(await within(dialog).findByRole('button', { name: 'Apply to my plan' }))

    const heading = await within(dialog).findByRole('heading', { name: 'Plan rebuilt from today' })
    expect(calls.find((c) => c.url === '/api/plan/rebuild')?.body).toEqual({
      settings: { strengthSessions: 1 },
      expectHash: 'c'.repeat(64),
    })
    await waitFor(() => {
      expect(heading).toHaveFocus()
    })
    expect(
      within(dialog).getByText(/Strength sessions set to 1 a week from today/),
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /undo/i })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog', { name: 'Rebuild from today' })).not.toBeInTheDocument()
  })

  test('a stale preview is replaced by the new one, which says so, before it is applied', async () => {
    let commits = 0
    const newer = makeRebuildPreview(
      { hash: 'b'.repeat(64), summary: 'Strength sessions set to 1 a week from today. 2 changes.' },
      { unchangedWeeks: 2 },
    )
    const { user, calls, dialog } = await openRebuild(makeV2Plan({ strengthSessionsInUse: 2 }), {
      'POST /api/plan/preview': () => makeRebuildPreview(),
      'POST /api/plan/rebuild': () => {
        commits += 1
        return commits === 1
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
          : { revision: rebuilt() }
      },
    })
    const strength = within(dialog).getByRole('radiogroup', { name: 'Strength sessions a week' })
    await user.click(within(strength).getByRole('radio', { name: '1' }))
    await user.click(within(dialog).getByRole('button', { name: 'Preview' }))
    await user.click(await within(dialog).findByRole('button', { name: 'Apply to my plan' }))

    expect(
      await within(dialog).findByText(
        'The plan changed while you were reading. This is the new preview.',
      ),
    ).toBeInTheDocument()
    expect(within(dialog).getByText('2 other weeks stay as they are.')).toBeInTheDocument()
    expect(within(dialog).queryByRole('heading', { name: 'Plan rebuilt from today' })).toBeNull()

    await user.click(within(dialog).getByRole('button', { name: 'Apply to my plan' }))
    await within(dialog).findByRole('heading', { name: 'Plan rebuilt from today' })
    expect(
      calls
        .filter((c) => c.url === '/api/plan/rebuild')
        .map((c) => (c.body as { expectHash: string }).expectHash),
    ).toEqual(['a'.repeat(64), 'b'.repeat(64)])
  })

  test('a rebuild that wrote nothing says so', async () => {
    const { user, dialog } = await openRebuild(makeV2Plan({ strengthSessionsInUse: 2 }), {
      'POST /api/plan/preview': () => makeRebuildPreview(),
      'POST /api/plan/rebuild': () => ({ revision: null }),
    })
    const strength = within(dialog).getByRole('radiogroup', { name: 'Strength sessions a week' })
    await user.click(within(strength).getByRole('radio', { name: '1' }))
    await user.click(within(dialog).getByRole('button', { name: 'Preview' }))
    await user.click(await within(dialog).findByRole('button', { name: 'Apply to my plan' }))
    expect(await within(dialog).findByText('Nothing was changed.')).toBeInTheDocument()
  })

  test('a refusal that is not a stale preview is shown in the sheet and keeps the preview', async () => {
    const { user, dialog } = await openRebuild(makeV2Plan({ strengthSessionsInUse: 2 }), {
      'POST /api/plan/preview': () => makeRebuildPreview(),
      'POST /api/plan/rebuild': () => ({
        status: 422,
        body: { error: { code: 'unprocessable', message: 'The plan checks refuse this plan.' } },
      }),
    })
    const strength = within(dialog).getByRole('radiogroup', { name: 'Strength sessions a week' })
    await user.click(within(strength).getByRole('radio', { name: '1' }))
    await user.click(within(dialog).getByRole('button', { name: 'Preview' }))
    await user.click(await within(dialog).findByRole('button', { name: 'Apply to my plan' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The plan checks refuse this plan.',
    )
    expect(within(dialog).getByRole('button', { name: 'Apply to my plan' })).toBeEnabled()
  })
})

describe('Rebuild from today, a new plan', () => {
  test('is one quiet step away, says the current plan is kept, and opens the new-plan form', async () => {
    const { user, calls, dialog } = await openRebuild(
      makeV2Plan({ strengthSessions: 2, strengthSessionsInUse: 1 }),
      { 'POST /api/plan/generate': () => ({ status: 201, body: makeV2Plan() }) },
    )
    expect(
      within(dialog).getByText(/The current plan is kept and can be brought back from Goals/),
    ).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Start a new plan' }))
    expect(screen.queryByRole('dialog', { name: 'Rebuild from today' })).not.toBeInTheDocument()
    const form = await screen.findByRole('dialog', { name: 'Start a new plan' })
    expect(within(form).getByRole('link', { name: 'Goals' })).toHaveAttribute('href', '/goals')
    // the form starts from what the plan reads now, as the rebuild does
    checked(within(form).getByRole('radiogroup', { name: 'Strength sessions a week' }), '1')
    await user.click(within(form).getByRole('button', { name: 'Generate plan' }))
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.url === '/api/plan/generate')).toBe(true)
    })
    expect(calls.some((c) => c.url === '/api/plan/rebuild')).toBe(false)
  })
})
