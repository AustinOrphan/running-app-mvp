import { expect, test } from '@playwright/test'
import type { PlanWithSessions } from '../../shared/types.ts'
import { runsOn, s3Runs } from '../unit/engine/history-fixtures.ts'
import { relativeDates, resetData, signedInApi, toast } from './helpers.ts'

// A new plan for the same goal, the low-key start over (ADR 0007, addendum 2026-12-02): Preview says
// what the new plan is and what it replaces before anything is written, Generate builds it, the
// toast says so, and its Undo brings the replaced plan back. The runner is the synthetic one of the
// load-setting spec.

test('start a new plan, preview it, generate it, then undo it', async ({ page, baseURL }) => {
  const { thisMonday, raceDate } = relativeDates()
  const api = await signedInApi(page, baseURL ?? '')
  await resetData()
  const year = Number(thisMonday.slice(0, 4))
  await api.put('/profile', { birthYear: year - 41, runningSinceYear: year - 1 })
  for (const run of runsOn(thisMonday, s3Runs())) {
    await api.post('/activities', {
      date: run.date,
      type: 'run',
      durationSec: run.durationSec,
      distanceM: run.distanceM,
      rpe: 3,
    })
  }
  const goal = (await api.post('/goals', {
    name: 'Synthetic marathon',
    priority: 'A',
    targetDate: raceDate,
    distanceM: 42_195,
    goalType: 'finish',
  })) as { id: string }
  await api.post(`/goals/${goal.id}/activate`)
  const first = (await api.post('/plan/generate', {
    goalId: goal.id,
    options: { strengthSessions: 2, loadAppetite: 'steady' },
  })) as PlanWithSessions

  // The way to a new plan is quiet: one step in from the Rebuild sheet.
  await page.goto('/plan')
  await page.getByRole('button', { name: 'Rebuild from today' }).click()
  await page
    .getByRole('dialog', { name: 'Rebuild from today' })
    .getByRole('button', { name: 'Start a new plan' })
    .click()
  const sheet = page.getByRole('dialog', { name: 'Start a new plan' })

  // Preview writes nothing, and says what is replaced.
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await expect(sheet.getByRole('heading', { name: 'What this plan changes' })).toBeVisible()
  await expect(
    sheet.getByText(/^This replaces the current plan for Synthetic marathon \(\d+ weeks\)/),
  ).toBeVisible()
  const previewed = (await api.get('/plan')) as PlanWithSessions
  expect(previewed.id).toBe(first.id)

  // Generate builds the new plan and archives the old one.
  await sheet.getByRole('button', { name: 'Generate plan' }).click()
  await expect(toast(page, 'New plan built')).toBeVisible()
  const second = (await api.get('/plan')) as PlanWithSessions
  expect(second.id).not.toBe(first.id)

  // Undo from the toast brings the first plan back.
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(toast(page, 'Previous plan restored')).toBeVisible()
  const restored = (await api.get('/plan')) as PlanWithSessions
  expect(restored.id).toBe(first.id)
})
