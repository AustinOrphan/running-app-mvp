import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { addDays, todayIso } from '../../shared/dates.ts'
import { GoalsPage } from '../../web/pages/GoalsPage.tsx'
import { ToastProvider } from '../../web/components/Toast.tsx'
import type {
  ArchivedPlanView,
  Goal,
  PlanWithSessions,
  PredictionView,
  UserSettings,
} from '../../shared/types.ts'
import {
  expectCleanCopy,
  explainOf,
  mockApi,
  renderWithProviders,
  type MockRoutes,
} from './helpers.tsx'
import { makeRace, makeRecord } from './track-record-fixtures.ts'

// The real drawer is Task E14's; this stand-in shows which rules a Why button passes on.
vi.mock('../../web/components/WhyDrawer.tsx', () => ({
  WhyDrawer: ({ rules, explain, open }: { rules: string[]; explain?: unknown; open: boolean }) =>
    open ? (
      <div role="dialog" aria-label="Evidence" data-explain={JSON.stringify(explain ?? null)}>
        {rules.join(',')}
      </div>
    ) : null,
}))

const miUser: UserSettings = {
  email: 'runner@example.com',
  displayName: null,
  units: 'mi',
  weightUnit: 'lb',
  showBodyWeight: false,
  hideMapEnds: true,
}
const kmUser: UserSettings = { ...miUser, units: 'km' }

function makeGoal(over: Partial<Goal> = {}): Goal {
  return {
    id: 'g1',
    userId: 'u1',
    name: 'Spring half',
    priority: 'A',
    status: 'target',
    targetDate: '2027-05-09',
    dateProvisional: false,
    distanceM: 21098,
    location: null,
    successCriteria: null,
    notes: null,
    url: null,
    isActive: false,
    gainM: null,
    lossM: null,
    surface: 'road',
    goalType: 'time',
    targetTimeSec: null,
    startTime: null,
    raceLat: null,
    raceLng: null,
    supportLevel: 'aided',
    createdAt: '2026-10-01T10:00:00.000Z',
    updatedAt: '2026-10-01T10:00:00.000Z',
    ...over,
  }
}

function routes(goals: Goal[], user: UserSettings, extra: MockRoutes = {}): MockRoutes {
  return {
    'GET /api/goals': () => goals,
    'GET /api/settings': () => user,
    'GET /api/plan': () => null,
    'GET /api/plan/archived': () => [],
    'GET /api/predictions': () => ({ prediction: null, log: [] }),
    'GET /api/predictions/record': () => makeRecord(),
    ...extra,
  }
}

function makePlan(over: Partial<PlanWithSessions> = {}): PlanWithSessions {
  return {
    id: 'p1',
    userId: 'u1',
    goalId: 'g1',
    name: 'Spring half',
    startDate: '2026-10-05',
    raceWeekStart: '2027-05-03',
    status: 'active',
    generatorVersion: 2,
    paramsVersion: '1',
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    weeks: [],
    sessions: [],
    feasibility: null,
    warnings: [],
    checklist: [],
    zones: null,
    load: { requested: 'steady', position: 'steady', held: null, ageCapped: false },
    method: { requested: 'default', effective: 'default', reason: null },
    recoveryCycle: null,
    strengthSessions: null,
    ...over,
  }
}

type User = ReturnType<typeof userEvent.setup>

async function openAddSheet(user: User) {
  await user.click(await screen.findByRole('button', { name: 'Add goal' }))
  return screen.findByRole('dialog', { name: 'Add goal' })
}

async function fillBasics(user: User, dialog: HTMLElement, name: string) {
  await user.type(within(dialog).getByLabelText('Name'), name)
  await user.type(within(dialog).getByLabelText('Race date'), '2027-10-17')
}

describe('Goals page', () => {
  test('empty state "No goals yet." with an Add goal action', async () => {
    mockApi(routes([], miUser))
    renderWithProviders(<GoalsPage />)

    expect(await screen.findByText('No goals yet.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Goals', level: 1 })).toBeInTheDocument()
    const add = screen.getAllByRole('button', { name: 'Add goal' })
    expect(add).toHaveLength(1)

    await userEvent.setup().click(add[0] as HTMLElement)
    expect(await screen.findByRole('dialog', { name: 'Add goal' })).toBeInTheDocument()
  })

  test('the priority choice shows its name and says what A, B and C mean', async () => {
    mockApi(routes([], miUser))
    renderWithProviders(<GoalsPage />)
    const dialog = await openAddSheet(userEvent.setup())

    const group = within(dialog).getByRole('radiogroup', { name: 'Priority' })
    expect(
      within(group)
        .getAllByRole('radio')
        .map((r) => r.textContent),
    ).toEqual(['A', 'B', 'C'])
    // the label is visible, not only read out, because the control carries help
    expect(within(dialog).getByText('Priority')).toBeVisible()
    const help = within(dialog).getByText(/A is the race the training builds toward/)
    expect(help).toBeVisible()
    expect(group).toHaveAccessibleDescription(/the letter is a label on the list/)
    expectCleanCopy(help)
    expectCleanCopy(within(dialog).getByText(/The plan follows the goal marked active/))
  })

  test('the status and the race details read as one line with no stray full stop', async () => {
    mockApi(routes([makeGoal({ status: 'target' })], miUser))
    renderWithProviders(<GoalsPage />)
    const line = await screen.findByText(/^Target · /)
    expect(line.textContent).not.toMatch(/Target\./)
  })

  test('creating a goal posts metres: Marathon preset -> distanceM 42195; custom 10 mi -> 16093; km user custom 12 -> 12000; the date is not shifted by timezone', async () => {
    const user = userEvent.setup()
    const mi = mockApi(
      routes([], miUser, { 'POST /api/goals': () => ({ status: 201, body: makeGoal() }) }),
    )
    const first = renderWithProviders(<GoalsPage />)

    let dialog = await openAddSheet(user)
    await fillBasics(user, dialog, 'Autumn marathon')
    await user.click(within(dialog).getByRole('button', { name: 'Marathon' }))
    expect(within(dialog).getByRole('button', { name: 'Marathon' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }))

    await waitFor(() => {
      expect(mi.calls.filter((c) => c.method === 'POST')).toHaveLength(1)
    })
    expect(mi.calls.find((c) => c.method === 'POST')?.body).toMatchObject({
      name: 'Autumn marathon',
      priority: 'A',
      status: 'target',
      targetDate: '2027-10-17',
      dateProvisional: false,
      distanceM: 42195,
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    dialog = await openAddSheet(user)
    await fillBasics(user, dialog, 'Hill 10')
    await user.type(within(dialog).getByLabelText('Distance (mi)'), '10')
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }))
    await waitFor(() => {
      expect(mi.calls.filter((c) => c.method === 'POST')).toHaveLength(2)
    })
    expect(mi.calls.filter((c) => c.method === 'POST')[1]?.body).toMatchObject({
      distanceM: 16093,
    })
    first.unmount()

    const km = mockApi(
      routes([], kmUser, { 'POST /api/goals': () => ({ status: 201, body: makeGoal() }) }),
    )
    renderWithProviders(<GoalsPage />)
    dialog = await openAddSheet(user)
    await fillBasics(user, dialog, 'River 12')
    await user.type(within(dialog).getByLabelText('Distance (km)'), '12')
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }))
    await waitFor(() => {
      expect(km.calls.some((c) => c.method === 'POST')).toBe(true)
    })
    expect(km.calls.find((c) => c.method === 'POST')?.body).toMatchObject({
      distanceM: 12000,
      targetDate: '2027-10-17',
    })
  })

  test('invalid link shows the server error under Link; Make active posts /activate and only one badge shows; delete asks for confirmation and surfaces a 409 message', async () => {
    const user = userEvent.setup()
    let goals = [
      makeGoal({ id: 'g1', name: 'Spring half', isActive: true }),
      makeGoal({ id: 'g2', name: 'Autumn marathon', priority: 'B', distanceM: 42195 }),
    ]
    const linkMessage = 'Enter a web address starting with http:// or https://'
    const { calls } = mockApi(
      routes([], miUser, {
        'GET /api/goals': () => goals,
        'PUT /api/goals/g1': () => ({
          status: 400,
          body: {
            error: {
              code: 'validation',
              message: 'Request body is invalid.',
              details: { issues: [{ path: 'url', message: linkMessage }] },
            },
          },
        }),
        'POST /api/goals/g2/activate': () => {
          goals = goals.map((g) => ({ ...g, isActive: g.id === 'g2' }))
          return goals[1]
        },
        'DELETE /api/goals/g2': () => ({
          status: 409,
          body: {
            error: {
              code: 'conflict',
              message: 'This goal has an active plan. Archive the plan first.',
            },
          },
        }),
      }),
    )
    renderWithProviders(<GoalsPage />)

    expect(await screen.findAllByText('Active goal')).toHaveLength(1)
    expect(
      within(screen.getByRole('article', { name: 'Spring half' })).getByText(/Sun 9 May 2027/),
    ).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Make active' })).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Edit Spring half' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit goal' })
    await user.type(within(dialog).getByLabelText('Link'), 'javascript:alert(1)')
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }))
    expect(await within(dialog).findByText(linkMessage)).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Link')).toHaveAttribute('aria-invalid', 'true')
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))

    await user.click(screen.getByRole('button', { name: 'Make active' }))
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.url === '/api/goals/g2/activate')).toBe(
        true,
      )
    })
    await waitFor(() => {
      expect(
        within(screen.getByRole('article', { name: 'Autumn marathon' })).getByText('Active goal'),
      ).toBeInTheDocument()
    })
    expect(screen.getAllByText('Active goal')).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Delete Autumn marathon' }))
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(screen.getByText('Delete Autumn marathon?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete goal' }))
    expect(
      await screen.findByText('This goal has an active plan. Archive the plan first.'),
    ).toBeInTheDocument()
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1)
  })

  test('renaming a goal with a custom distance keeps the stored metres instead of re-parsing the rounded text', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi(
      routes([makeGoal({ distanceM: 15000 })], miUser, {
        'PUT /api/goals/g1': () => makeGoal({ distanceM: 15000, name: 'Renamed' }),
      }),
    )
    renderWithProviders(<GoalsPage />)

    await user.click(await screen.findByRole('button', { name: 'Edit Spring half' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit goal' })
    expect(within(dialog).getByLabelText('Distance (mi)')).toHaveValue('9.32')
    await user.clear(within(dialog).getByLabelText('Name'))
    await user.type(within(dialog).getByLabelText('Name'), 'Renamed')
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }))

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'PUT')).toBe(true)
    })
    expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({
      name: 'Renamed',
      distanceM: 15000,
    })
  })

  test('editing the active goal reads its prediction again, so the card never keeps the old time', async () => {
    const user = userEvent.setup()
    let goal = makeGoal({ isActive: true, distanceM: 15000 })
    // The server predicts from the goal as it is stored: a longer race, a longer time.
    const predictionOf = (g: Goal): PredictionView => {
      const sec = g.distanceM === 15000 ? 4500 : 7200
      return {
        prediction: {
          method: 'Critical speed',
          predictedSec: sec,
          lowSec: sec - 300,
          highSec: sec + 300,
          conditions: [],
          rules: ['L1'],
        },
        log: [],
      }
    }
    const { calls } = mockApi(
      routes([], miUser, {
        'GET /api/goals': () => [goal],
        'GET /api/predictions': () => predictionOf(goal),
        'PUT /api/goals/g1': (req) => {
          goal = makeGoal({ ...goal, ...(req.body as Partial<Goal>) })
          return goal
        },
      }),
    )
    renderWithProviders(<GoalsPage />)

    const card = await screen.findByRole('article', { name: 'Spring half' })
    expect(await within(card).findByText('1 h 15 min')).toBeInTheDocument()
    const predictionReads = () =>
      calls.filter((c) => c.method === 'GET' && c.url.startsWith('/api/predictions?')).length
    const before = predictionReads()

    await user.click(within(card).getByRole('button', { name: 'Edit Spring half' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit goal' })
    await user.clear(within(dialog).getByLabelText('Distance (mi)'))
    await user.type(within(dialog).getByLabelText('Distance (mi)'), '13.1')
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }))

    expect(await within(card).findByText('2 h')).toBeInTheDocument()
    expect(within(card).queryByText('1 h 15 min')).not.toBeInTheDocument()
    expect(predictionReads()).toBeGreaterThan(before)
  })

  test('the form carries the race descriptors and posts them: gain, loss, surface, finish goal, start time, support', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi(
      routes([], kmUser, { 'POST /api/goals': () => ({ status: 201, body: makeGoal() }) }),
    )
    renderWithProviders(<GoalsPage />)

    const dialog = await openAddSheet(user)
    await fillBasics(user, dialog, 'Mountain 50')
    await user.click(within(dialog).getByRole('button', { name: '50K' }))
    await user.type(within(dialog).getByLabelText('Elevation gain (m)'), '2400')
    await user.type(within(dialog).getByLabelText('Elevation loss (m)'), '2350')
    await user.selectOptions(within(dialog).getByLabelText('Surface'), 'trail')
    await user.click(within(dialog).getByRole('radio', { name: 'Finish' }))
    await user.type(within(dialog).getByLabelText('Start time'), '06:30')
    await user.click(within(dialog).getByRole('radio', { name: 'Self-supported' }))
    await user.type(within(dialog).getByLabelText('Race latitude'), '46.8123')
    await user.type(within(dialog).getByLabelText('Race longitude'), '8.2271')
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }))

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST')).toBe(true)
    })
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
      distanceM: 50000,
      gainM: 2400,
      lossM: 2350,
      surface: 'trail',
      goalType: 'finish',
      targetTimeSec: null,
      startTime: '06:30',
      supportLevel: 'self',
      raceLat: 46.81,
      raceLng: 8.23,
    })
  })

  test('the race coordinates and the target time ask for the plain keyboard and take a negative', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi(
      routes([], kmUser, { 'POST /api/goals': () => ({ status: 201, body: makeGoal() }) }),
    )
    renderWithProviders(<GoalsPage />)

    const dialog = await openAddSheet(user)
    await fillBasics(user, dialog, 'Southern 10K')
    for (const label of ['Race latitude', 'Race longitude', 'Target time (h:mm:ss)']) {
      expect(within(dialog).getByLabelText(label)).toHaveAttribute('inputmode', 'text')
    }
    await user.type(within(dialog).getByLabelText('Race latitude'), '−33.87')
    await user.type(within(dialog).getByLabelText('Race longitude'), '-87.63')
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }))
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST')).toBe(true)
    })
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
      raceLat: -33.87,
      raceLng: -87.63,
    })
  })

  test('a searched place fills the race coordinates and posts them only on save (PL2)', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi(
      routes([], kmUser, {
        'POST /api/goals': () => ({ status: 201, body: makeGoal() }),
        'POST /api/places/search': () => ({
          places: [
            {
              name: 'Exampleton',
              region: 'Sample County',
              country: 'Testland',
              lat: 46.81,
              lng: 8.23,
            },
          ],
        }),
      }),
    )
    renderWithProviders(<GoalsPage />)

    const dialog = await openAddSheet(user)
    await fillBasics(user, dialog, 'Mountain 50')
    await user.type(within(dialog).getByLabelText('Town or postcode'), 'Exampleton')
    const search = within(dialog).getByRole('button', { name: 'Search' })
    await user.click(search)
    const pick = await within(dialog).findByRole('button', {
      name: 'Exampleton, Sample County, Testland',
    })
    expect(search).toHaveFocus()
    await user.click(pick)
    expect(pick).toHaveAttribute('aria-pressed', 'true')
    expect(within(dialog).getByLabelText('Race latitude')).toHaveFocus()
    expect(within(dialog).getByLabelText('Race latitude')).toHaveValue('46.81')
    expect(within(dialog).getByLabelText('Race longitude')).toHaveValue('8.23')
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/goals')).toBe(false)
    expect(calls.find((c) => c.url === '/api/places/search')?.body).toEqual({ query: 'Exampleton' })
  })

  test('a time goal asks for a target time and posts it in seconds; a distance above 42.2 km defaults to a finish goal', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi(
      routes([], miUser, { 'POST /api/goals': () => ({ status: 201, body: makeGoal() }) }),
    )
    renderWithProviders(<GoalsPage />)

    const dialog = await openAddSheet(user)
    await fillBasics(user, dialog, 'Autumn half')
    await user.click(within(dialog).getByRole('button', { name: 'Half' }))
    expect(within(dialog).getByRole('radio', { name: 'Time' })).toBeChecked()
    await user.type(within(dialog).getByLabelText('Target time (h:mm:ss)'), '1:45:30')
    await user.click(within(dialog).getByRole('button', { name: '100K' }))
    expect(within(dialog).getByRole('radio', { name: 'Finish' })).toBeChecked()
    expect(within(dialog).queryByLabelText('Target time (h:mm:ss)')).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Half' }))
    await user.click(within(dialog).getByRole('radio', { name: 'Time' }))
    await user.type(within(dialog).getByLabelText('Target time (h:mm:ss)'), 'abc')
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }))
    expect(await within(dialog).findByText('Enter a time like 1:45:30.')).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)

    await user.clear(within(dialog).getByLabelText('Target time (h:mm:ss)'))
    await user.type(within(dialog).getByLabelText('Target time (h:mm:ss)'), '1:45:30')
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }))
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST')).toBe(true)
    })
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
      goalType: 'time',
      targetTimeSec: 6330,
    })
  })

  test('a two-part target time on a half marathon reads as hours and minutes, and the field says so', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi(
      routes([], miUser, { 'POST /api/goals': () => ({ status: 201, body: makeGoal() }) }),
    )
    renderWithProviders(<GoalsPage />)

    const dialog = await openAddSheet(user)
    await fillBasics(user, dialog, 'Autumn half')
    await user.click(within(dialog).getByRole('button', { name: 'Half' }))
    const target = within(dialog).getByLabelText('Target time (h:mm:ss)')
    await user.type(target, '1:45')
    expect(within(dialog).getByText(/Read as 1 h 45 min\./)).toBeInTheDocument()
    expect(target).toHaveAccessibleDescription(/Read as 1 h 45 min\./)
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }))
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST')).toBe(true)
    })
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
      goalType: 'time',
      targetTimeSec: 6300,
    })
  })

  test('a two-part target time on a 5K stays minutes and seconds', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi(
      routes([], miUser, { 'POST /api/goals': () => ({ status: 201, body: makeGoal() }) }),
    )
    renderWithProviders(<GoalsPage />)

    const dialog = await openAddSheet(user)
    await fillBasics(user, dialog, 'Spring 5K')
    await user.click(within(dialog).getByRole('button', { name: '5K' }))
    await user.click(within(dialog).getByRole('radio', { name: 'Time' }))
    await user.type(within(dialog).getByLabelText('Target time (h:mm:ss)'), '24:30')
    expect(within(dialog).getByText(/Read as 24 min 30 s\./)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }))
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST')).toBe(true)
    })
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ targetTimeSec: 1470 })
  })

  test('a time goal the runner chose needs a target; one that only follows the distance posts without a type', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi(
      routes([], miUser, { 'POST /api/goals': () => ({ status: 201, body: makeGoal() }) }),
    )
    renderWithProviders(<GoalsPage />)

    const dialog = await openAddSheet(user)
    await fillBasics(user, dialog, 'Autumn half')
    await user.click(within(dialog).getByRole('button', { name: 'Half' }))
    await user.click(within(dialog).getByRole('radio', { name: 'Time' }))
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }))
    expect(
      await within(dialog).findByText('Enter a target time like 1:45:30, or choose a finish goal.'),
    ).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  test('editing shows the stored descriptors', async () => {
    const user = userEvent.setup()
    mockApi(
      routes(
        [
          makeGoal({
            gainM: 800,
            lossM: 790,
            surface: 'mixed',
            goalType: 'time',
            targetTimeSec: 7200,
            startTime: '08:00',
            supportLevel: 'self',
          }),
        ],
        miUser,
      ),
    )
    renderWithProviders(<GoalsPage />)
    await user.click(await screen.findByRole('button', { name: 'Edit Spring half' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit goal' })
    expect(within(dialog).getByLabelText('Elevation gain (m)')).toHaveValue('800')
    expect(within(dialog).getByLabelText('Elevation loss (m)')).toHaveValue('790')
    expect(within(dialog).getByLabelText('Surface')).toHaveValue('mixed')
    expect(within(dialog).getByLabelText('Target time (h:mm:ss)')).toHaveValue('2:00:00')
    expect(within(dialog).getByLabelText('Start time')).toHaveValue('08:00')
    expect(within(dialog).getByRole('radio', { name: 'Self-supported' })).toBeChecked()
  })

  test('the active goal shows its feasibility label, prediction range and method, and race-day heat, each with a Why button', async () => {
    const user = userEvent.setup()
    const prediction: PredictionView = {
      prediction: {
        method: 'Critical speed with a half-marathon anchor',
        predictedSec: 6300,
        lowSec: 6000,
        highSec: 6700,
        conditions: ['Race-day WBGT 21.0 C adds 2.1% to the time.', 'No gain counted.'],
        rules: ['L1', 'L2'],
      },
      log: [],
    }
    mockApi(
      routes([makeGoal({ isActive: true })], miUser, {
        'GET /api/plan': () =>
          makePlan({
            feasibility: {
              label: 'tight',
              weeksNeeded: 18,
              weeksAvailable: 16,
              notes: [
                {
                  code: 'heat-acclimation',
                  severity: 'info',
                  message:
                    'Race-day WBGT is 21.0 C, so the plan includes a heat acclimation block.',
                  rules: ['D6'],
                },
              ],
            },
          }),
        'GET /api/predictions': () => prediction,
      }),
    )
    renderWithProviders(<GoalsPage />)

    const card = await screen.findByRole('article', { name: 'Spring half' })
    expect(await within(card).findByText('Tight')).toBeInTheDocument()
    expect(within(card).getByText(/18 weeks needed, 16 available/)).toBeInTheDocument()
    expect(within(card).getByText('1 h 45 min')).toBeInTheDocument()
    expect(
      within(card).getByText(
        'Finish estimate 1 h 40 min to 1 h 52 min, most likely about 1 h 45 min.',
      ),
    ).toBeInTheDocument()
    // The method stays in the Explain drawer, not on the card.
    expect(within(card).queryByText(/Critical speed with a half-marathon anchor/)).toBeNull()
    expect(
      within(card).getByText('Race-day WBGT 21.0 C adds 2.1% to the time.'),
    ).toBeInTheDocument()
    expect(within(card).getByText(/heat acclimation block/)).toBeInTheDocument()

    // Each button passes the subject of its figure: the prediction of this goal, or the rules.
    const drawers = () => screen.getAllByRole('dialog', { name: 'Evidence' })
    const drawerWith = (text: string) => {
      const found = drawers().find((d) => d.textContent === text)
      if (found === undefined) throw new Error(`No drawer with ${text}`)
      return found
    }
    await user.click(within(card).getByRole('button', { name: 'Why: predicted time' }))
    expect(await screen.findByRole('dialog', { name: 'Evidence' })).toHaveTextContent('L1,L2')
    expect(explainOf(drawerWith('L1,L2'))).toEqual({ subject: 'prediction', goalId: 'g1' })

    await user.click(within(card).getByRole('button', { name: 'Why: race-day heat' }))
    expect(explainOf(drawerWith('D6'))).toEqual({ subject: 'rules', rules: ['D6'] })

    await user.click(within(card).getByRole('button', { name: 'Why: feasibility' }))
    expect(explainOf(drawerWith('D4'))).toEqual({ subject: 'rules', rules: ['D4'] })
  })

  test('a 100-mile estimate reads in the shared text: rounded, the at-most wording, no method id and no second training sentence (PF1)', async () => {
    mockApi(
      routes([makeGoal({ isActive: true, distanceM: 160934 })], miUser, {
        'GET /api/predictions': () => ({
          prediction: {
            method: 'cs-fraction',
            predictedSec: 32 * 3600 + 20 * 60 + 31,
            lowSec: 27 * 3600 + 41 * 60 + 30,
            highSec: 36 * 3600 + 18 * 60 + 5,
            trainingSince: '2026-08-11',
            conditions: [
              'Critical speed comes from the best efforts in training since 2026-08-11, not from races or a short test, so it is a floor and the time is at most this.',
              'Trail course: road models explain trail performance less well.',
            ],
            rules: ['A6', 'L1'],
          },
          log: [],
        }),
      }),
    )
    renderWithProviders(<GoalsPage />)

    const card = await screen.findByRole('article', { name: 'Spring half' })
    expect(await within(card).findByText('32 h 20 min')).toBeInTheDocument()
    expect(
      within(card).getByText(
        'At most about 32 h 20 min. Finish estimate 27 h 40 min to 36 h 20 min.',
      ),
    ).toBeInTheDocument()
    expect(
      within(card).getByText(/^The estimate rests on your best efforts in training since 11 Aug/),
    ).toBeVisible()
    expect(within(card).queryByText('cs-fraction')).toBeNull()
    expect(within(card).queryByText(/32:20:31/)).toBeNull()
    expect(within(card).queryByText(/^Critical speed comes from/)).toBeNull()
    expect(within(card).getByText(/^Trail course/)).toBeVisible()
  })

  test('a goal that is not reachable within default limits says so and offers options, with no prediction text when none exists', async () => {
    mockApi(
      routes([makeGoal({ isActive: true })], miUser, {
        'GET /api/plan': () =>
          makePlan({
            feasibility: {
              label: 'not-reachable',
              weeksNeeded: 40,
              weeksAvailable: 12,
              notes: [
                {
                  code: 'not-reachable',
                  severity: 'warn',
                  message:
                    'Within the default limits this goal needs about 40 weeks and 12 are available. The plan keeps every limit; a later race, a shorter distance or a finish-first goal would fit better.',
                  rules: ['D4'],
                },
              ],
            },
          }),
      }),
    )
    renderWithProviders(<GoalsPage />)
    const card = await screen.findByRole('article', { name: 'Spring half' })
    expect(await within(card).findByText('Not reachable within default limits')).toBeInTheDocument()
    // The engine's note carries the options; the page shows it once, without adding its own.
    expect(within(card).getAllByText(/a later race, a shorter distance/)).toHaveLength(1)
    expect(within(card).getByText(/No prediction yet/)).toBeInTheDocument()
  })

  test('a plan for another goal does not lend its feasibility to the active one', async () => {
    mockApi(
      routes([makeGoal({ isActive: true })], miUser, {
        'GET /api/plan': () =>
          makePlan({
            goalId: 'other',
            feasibility: { label: 'tight', weeksNeeded: 1, weeksAvailable: 1, notes: [] },
          }),
      }),
    )
    renderWithProviders(<GoalsPage />)
    const card = await screen.findByRole('article', { name: 'Spring half' })
    expect(await within(card).findByText(/No prediction yet/)).toBeInTheDocument()
    expect(within(card).queryByText('Tight')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------------------------
// Make active while a plan follows another goal, and restoring an archived plan (design 5.7)
// ---------------------------------------------------------------------------------------------

function archivedPlan(over: Partial<ArchivedPlanView> = {}): ArchivedPlanView {
  return {
    id: 'p2',
    goalId: 'g2',
    goalName: 'Autumn 10K',
    raceWeekStart: '2026-12-28',
    archivedAt: '2026-10-22T12:00:00.000Z',
    restorable: true,
    reason: null,
    ...over,
  }
}

const mustReplace = {
  status: 409,
  body: {
    error: {
      code: 'conflict',
      message: 'The plan follows Spring half. Making Autumn 10K active builds a new plan for it.',
      details: { requires: 'replacePlan', planGoalId: 'g1', planGoalName: 'Spring half' },
    },
  },
}

function renderWithToasts(runnerZone?: string) {
  return renderWithProviders(
    <ToastProvider>
      <GoalsPage />
    </ToastProvider>,
    { runnerZone },
  )
}

/** The question that "Make active" opens, found by its text. */
const confirmText = () =>
  screen.findByText(/^The plan follows Spring half\. Making Autumn 10K active builds a new plan/)

describe('Make active while a plan follows another goal', () => {
  function twoGoals(extra: MockRoutes = {}, nextName = 'Autumn 10K') {
    let goals = [
      makeGoal({ id: 'g1', name: 'Spring half', isActive: true }),
      makeGoal({ id: 'g2', name: nextName, priority: 'B', distanceM: 10_000 }),
    ]
    const mock = mockApi(
      routes([], miUser, {
        'GET /api/goals': () => goals,
        'GET /api/plan': () => makePlan({ goalId: 'g1' }),
        'POST /api/goals/g2/activate': ({ body }) => {
          if ((body as { replacePlan?: boolean } | undefined)?.replacePlan !== true) {
            return mustReplace
          }
          goals = goals.map((g) => ({ ...g, isActive: g.id === 'g2' }))
          return goals[1]
        },
        ...extra,
      }),
    )
    return mock
  }

  test('opens a question with focus on its text; Cancel and Escape close it and return focus', async () => {
    const user = userEvent.setup()
    const { calls } = twoGoals()
    renderWithToasts()

    await user.click(await screen.findByRole('button', { name: 'Make active' }))
    const text = await confirmText()
    expect(text).toHaveTextContent(
      'The plan follows Spring half. Making Autumn 10K active builds a new plan for it. The current plan is archived, not deleted, and targets you set by hand do not carry over.',
    )
    expect(text).toHaveFocus()
    // The group is named by the text, and the 409 that opened it is not shown as an error.
    expect(
      screen.getByRole('group', { name: /^The plan follows Spring half\./ }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Make active' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Build plan for Autumn 10K' })).toBeEnabled()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText(/The plan follows Spring half/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Make active' })).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Make active' }))
    expect(await confirmText()).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByText(/The plan follows Spring half/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Make active' })).toHaveFocus()

    // Closing the question built nothing.
    const posts = calls.filter((c) => c.method === 'POST')
    expect(posts.map((c) => c.body)).toEqual([undefined, undefined])
  })

  test('Build plan asks again with replacePlan, then says so and moves focus to the goal', async () => {
    const user = userEvent.setup()
    const { calls } = twoGoals()
    renderWithToasts()

    await user.click(await screen.findByRole('button', { name: 'Make active' }))
    await confirmText()
    await user.click(screen.getByRole('button', { name: 'Build plan for Autumn 10K' }))

    expect(await screen.findByText('Plan built for Autumn 10K.')).toBeInTheDocument()
    expect(screen.queryByText(/The plan follows Spring half/)).not.toBeInTheDocument()
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([
      undefined,
      { replacePlan: true },
    ])
    const card = await screen.findByRole('article', { name: 'Autumn 10K' })
    await waitFor(() => {
      expect(within(card).getByText('Active goal')).toBeInTheDocument()
    })
    expect(within(card).getByRole('heading', { name: 'Autumn 10K' })).toHaveFocus()
    expect(screen.getAllByText('Active goal')).toHaveLength(1)
  })

  test('a plan that cannot be built keeps the question open with the server s words', async () => {
    const user = userEvent.setup()
    twoGoals({
      'POST /api/goals/g2/activate': ({ body }) =>
        (body as { replacePlan?: boolean } | undefined)?.replacePlan === true
          ? {
              status: 400,
              body: {
                error: { code: 'validation', message: 'Add a distance to this goal first.' },
              },
            }
          : mustReplace,
    })
    renderWithToasts()

    await user.click(await screen.findByRole('button', { name: 'Make active' }))
    await confirmText()
    await user.click(screen.getByRole('button', { name: 'Build plan for Autumn 10K' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Add a distance to this goal first.')
    expect(screen.getByText(/The plan follows Spring half/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
    expect(screen.queryByText('Plan built for Autumn 10K.')).not.toBeInTheDocument()
    // Cancelling clears the message.
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('a goal with no plan to move is made active at once, with no question', async () => {
    const user = userEvent.setup()
    let goals = [makeGoal({ id: 'g2', name: 'Autumn 10K' })]
    const { calls } = mockApi(
      routes([], miUser, {
        'GET /api/goals': () => goals,
        'POST /api/goals/g2/activate': () => {
          goals = goals.map((g) => ({ ...g, isActive: true }))
          return goals[0]
        },
      }),
    )
    renderWithToasts()

    await user.click(await screen.findByRole('button', { name: 'Make active' }))
    expect(await screen.findByText('Active goal')).toBeInTheDocument()
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1)
  })

  test('the question and its buttons read cleanly', async () => {
    const user = userEvent.setup()
    twoGoals()
    const { container } = renderWithToasts()
    await user.click(await screen.findByRole('button', { name: 'Make active' }))
    await confirmText()
    expectCleanCopy(container)
  })

  test('a goal name of the longest length reaches the question and the build button whole, and reads cleanly', async () => {
    const user = userEvent.setup()
    // 200 characters is the longest name the server takes; the last word has no break in it.
    const stem = 'Autumn 10K around the reservoir and back along the river path '
    const nextName =
      stem + 'Supercalifragilisticexpialidocious'.repeat(5).slice(0, 200 - stem.length)
    expect(nextName).toHaveLength(200)
    twoGoals({}, nextName)
    const { container } = renderWithToasts()

    await user.click(await screen.findByRole('button', { name: 'Make active' }))
    const question = await screen.findByRole('group', { name: /^The plan follows Spring half\./ })
    expect(question).toHaveTextContent(`Making ${nextName} active builds a new plan`)
    expect(
      within(question).getByRole('button', { name: `Build plan for ${nextName}` }),
    ).toBeEnabled()
    expect(within(question).getByRole('button', { name: 'Cancel' })).toBeEnabled()
    expectCleanCopy(container)
  })
})

describe('Restore this plan', () => {
  function withArchive(archived: ArchivedPlanView[], extra: MockRoutes = {}) {
    const goals = [
      makeGoal({ id: 'g1', name: 'Spring half', isActive: false }),
      makeGoal({ id: 'g2', name: 'Autumn 10K', isActive: true, priority: 'B' }),
    ]
    return mockApi(
      routes([], miUser, {
        'GET /api/goals': () => goals,
        'GET /api/plan': () => makePlan({ id: 'p2', goalId: 'g2' }),
        'GET /api/plan/archived': () => archived,
        ...extra,
      }),
    )
  }

  test('notes the archive under the goal it belongs to, in the runner s words', async () => {
    withArchive([archivedPlan({ id: 'p1', goalId: 'g1', goalName: 'Spring half' })])
    // The day is the runner's, so a device zone a day ahead of UTC does not move it.
    const { container } = renderWithToasts('UTC')

    const card = await screen.findByRole('article', { name: 'Spring half' })
    expect(
      await within(card).findByText('The plan for Spring half was archived on 22 Oct.'),
    ).toBeInTheDocument()
    expect(
      within(card).getByRole('button', { name: 'Restore this plan' }),
    ).toHaveAccessibleDescription('The plan for Spring half was archived on 22 Oct.')
    // The goal that has the plan now offers nothing to restore.
    const active = screen.getByRole('article', { name: 'Autumn 10K' })
    expect(within(active).queryByRole('button', { name: 'Restore this plan' })).toBeNull()
    expectCleanCopy(container)
  })

  test('offers nothing for a plan that cannot come back', async () => {
    withArchive([
      archivedPlan({
        id: 'p1',
        goalId: 'g1',
        restorable: false,
        reason: 'The race date has passed.',
      }),
    ])
    renderWithToasts()
    await screen.findByRole('article', { name: 'Spring half' })
    await waitFor(() => {
      expect(screen.getByRole('article', { name: 'Autumn 10K' })).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: 'Restore this plan' })).not.toBeInTheDocument()
    expect(screen.queryByText(/was archived on/)).not.toBeInTheDocument()
    expect(screen.queryByText(/can be brought back/)).not.toBeInTheDocument()
  })

  const REPLACED_NOTE =
    'An earlier plan for this goal, archived on 22 Oct, can be brought back. The current plan is kept as archived.'

  test('offers the plan a same-goal regenerate replaced, in words for that case', async () => {
    withArchive([archivedPlan({ id: 'p3', goalId: 'g2', goalName: 'Autumn 10K' })])
    const { container } = renderWithToasts('UTC')

    const card = await screen.findByRole('article', { name: 'Autumn 10K' })
    expect(await within(card).findByText(REPLACED_NOTE)).toBeInTheDocument()
    expect(
      within(card).getByRole('button', { name: 'Restore this plan' }),
    ).toHaveAccessibleDescription(REPLACED_NOTE)
    // The goal switch wording is for a goal whose plan is gone.
    expect(screen.queryByText(/was archived on/)).not.toBeInTheDocument()
    expectCleanCopy(container)
  })

  test('offers the plan that was replaced in turn, so the runner can go back and forth', async () => {
    const user = userEvent.setup()
    // p3 is the plan the current one (p2) replaced; a restore swaps them.
    let activeId = 'p2'
    const archivedAt = { p2: '2026-10-25T12:00:00.000Z', p3: '2026-10-22T12:00:00.000Z' }
    const { calls } = withArchive([], {
      'GET /api/plan': () => makePlan({ id: activeId, goalId: 'g2' }),
      'GET /api/plan/archived': () => {
        const other = activeId === 'p2' ? 'p3' : 'p2'
        return [archivedPlan({ id: other, goalId: 'g2', archivedAt: archivedAt[other] })]
      },
      'POST /api/plan/archived/p2/restore': () => {
        activeId = 'p2'
        return { planId: 'p2', goalId: 'g2', replanned: true, message: null }
      },
      'POST /api/plan/archived/p3/restore': () => {
        activeId = 'p3'
        return { planId: 'p3', goalId: 'g2', replanned: true, message: null }
      },
    })
    renderWithToasts('UTC')

    const card = await screen.findByRole('article', { name: 'Autumn 10K' })
    expect(await within(card).findByText(REPLACED_NOTE)).toBeInTheDocument()
    await user.click(within(card).getByRole('button', { name: 'Restore this plan' }))
    expect(await screen.findByText('Plan restored.')).toBeInTheDocument()

    // The plan that was just replaced is now the one offered, dated the day it was archived.
    expect(
      await within(card).findByText(
        'An earlier plan for this goal, archived on 25 Oct, can be brought back. The current plan is kept as archived.',
      ),
    ).toBeInTheDocument()
    await user.click(within(card).getByRole('button', { name: 'Restore this plan' }))
    await waitFor(() => {
      expect(within(card).getByText(REPLACED_NOTE)).toBeInTheDocument()
    })
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual([
      '/api/plan/archived/p3/restore',
      '/api/plan/archived/p2/restore',
    ])
  })

  test('restores the plan and says so', async () => {
    const user = userEvent.setup()
    const { calls } = withArchive(
      [archivedPlan({ id: 'p1', goalId: 'g1', goalName: 'Spring half' })],
      {
        'POST /api/plan/archived/p1/restore': () => ({
          planId: 'p1',
          goalId: 'g1',
          replanned: true,
          message: null,
        }),
      },
    )
    renderWithToasts()

    await user.click(await screen.findByRole('button', { name: 'Restore this plan' }))
    expect(await screen.findByText('Plan restored.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Spring half' })).toHaveFocus()
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual([
      '/api/plan/archived/p1/restore',
    ])
  })

  test('says when the restored plan could not be brought up to date', async () => {
    const user = userEvent.setup()
    withArchive([archivedPlan({ id: 'p1', goalId: 'g1', goalName: 'Spring half' })], {
      'POST /api/plan/archived/p1/restore': () => ({
        planId: 'p1',
        goalId: 'g1',
        replanned: false,
        message: 'The plan did not pass the quality checklist (G-1), so it was not published.',
      }),
    })
    renderWithToasts()

    await user.click(await screen.findByRole('button', { name: 'Restore this plan' }))
    expect(
      await screen.findByText(
        'Plan restored as it was archived. Bringing it up to date did not pass the plan checks.',
      ),
    ).toBeInTheDocument()
  })

  test('shows the server s refusal when the plan can no longer come back', async () => {
    const user = userEvent.setup()
    withArchive([archivedPlan({ id: 'p1', goalId: 'g1', goalName: 'Spring half' })], {
      'POST /api/plan/archived/p1/restore': () => ({
        status: 409,
        body: {
          error: {
            code: 'conflict',
            message: 'The race date has passed, so this plan cannot be restored.',
          },
        },
      }),
    })
    renderWithToasts()

    await user.click(await screen.findByRole('button', { name: 'Restore this plan' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The race date has passed, so this plan cannot be restored.',
    )
  })
})

// ---------------------------------------------------------------------------------------------
// Record result on the goal row, and the predictions logged so far (design 11.6)
// ---------------------------------------------------------------------------------------------

describe('Record result on a goal', () => {
  const today = todayIso()
  const past = addDays(today, -10)
  const future = addDays(today, 30)

  test('is offered once the race day has come, named for its goal, and not before', async () => {
    mockApi(
      routes(
        [
          makeGoal({ id: 'g1', name: 'Spring half', targetDate: past }),
          makeGoal({ id: 'g2', name: 'Autumn 10K', targetDate: future }),
          makeGoal({ id: 'g3', name: 'Race day', targetDate: today }),
        ],
        miUser,
      ),
    )
    renderWithToasts()

    expect(
      await screen.findByRole('button', { name: 'Record result for Spring half' }),
    ).toHaveTextContent('Record result')
    expect(screen.getByRole('button', { name: 'Record result for Race day' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Record result for Autumn 10K/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Edit result for/ })).toBeNull()
  })

  test('is not offered while the track record is unread, so a recorded result is not shadowed', async () => {
    mockApi(
      routes([makeGoal({ targetDate: past })], miUser, {
        'GET /api/predictions/record': () => ({
          status: 400,
          body: { error: { code: 'validation', message: 'Not today.' } },
        }),
      }),
    )
    renderWithToasts()

    expect(await screen.findByRole('article', { name: 'Spring half' })).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The track record did not load. Reload the page to try again.',
    )
    expect(screen.queryByRole('button', { name: /Record result/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Edit result/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Edit Spring half' })).toBeInTheDocument()
  })

  test('becomes Edit result when the goal has a result, even before its listed date', async () => {
    mockApi(
      routes([makeGoal({ id: 'g1', targetDate: future })], miUser, {
        'GET /api/predictions/record': () => makeRecord([makeRace({ goalId: 'g1' })]),
      }),
    )
    renderWithToasts()

    expect(
      await screen.findByRole('button', { name: 'Edit result for Spring half' }),
    ).toHaveTextContent('Edit result')
    expect(screen.queryByRole('button', { name: /Record result/ })).toBeNull()
  })

  const logEntry = (n: number) => ({
    id: `l${String(n)}`,
    goalId: 'g1',
    createdAt: '2026-10-01T10:00:00.000Z',
    weekStart: '2026-09-28',
    loggedOn: '2026-09-29',
    method: 'Critical speed',
    predictedSec: 6300,
    lowSec: 6000,
    highSec: 6700,
    actualSec: null,
  })

  test('the active goal says how many predictions are logged, until its result is recorded', async () => {
    const logged = {
      'GET /api/predictions': () => ({ prediction: null, log: [1, 2, 3].map(logEntry) }),
    }
    mockApi(routes([makeGoal({ isActive: true, targetDate: future })], miUser, logged))
    const first = renderWithToasts()
    expect(
      await screen.findByText(
        '3 predictions logged so far, one a week. After the race, add the result to see how they compared.',
      ),
    ).toBeInTheDocument()
    expectCleanCopy(first.container)
    first.unmount()

    mockApi(
      routes([makeGoal({ isActive: true, targetDate: past })], miUser, {
        ...logged,
        'GET /api/predictions/record': () => makeRecord([makeRace({ goalId: 'g1' })]),
      }),
    )
    renderWithToasts()
    expect(await screen.findByText(/No prediction yet/)).toBeInTheDocument()
    expect(screen.queryByText(/predictions logged so far/)).toBeNull()
  })

  test('says "1 prediction" for one, and nothing for none', async () => {
    mockApi(
      routes([makeGoal({ isActive: true, targetDate: future })], miUser, {
        'GET /api/predictions': () => ({ prediction: null, log: [logEntry(1)] }),
      }),
    )
    renderWithToasts()
    expect(
      await screen.findByText(
        '1 prediction logged so far. After the race, add the result to see how it compared.',
      ),
    ).toBeInTheDocument()
  })
})
