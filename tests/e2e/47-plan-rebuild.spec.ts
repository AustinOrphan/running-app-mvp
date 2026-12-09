import { expect, test } from '@playwright/test'
import type { PlanWithSessions } from '../../shared/types.ts'
import { runsOn, s3Runs } from '../unit/engine/history-fixtures.ts'
import { relativeDates, resetData, signedInApi } from './helpers.ts'

// Rebuild from today (ADR 0007, addendum 2026-12-02): the settings sheet starts from the plan, Preview
// says what would change before anything is written, Apply writes one revision on the same plan, and
// the revision's Undo puts the setting back. The runner is the synthetic one of the load-setting spec.

test('preview a rebuild, apply it to the same plan, then undo it', async ({ page, baseURL }) => {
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
  expect(first.strengthSessions).toBe(2)
  const revisionsBefore = ((await api.get('/plan/revisions')) as unknown[]).length

  // The sheet starts from the plan, and Preview stays off until a setting differs.
  await page.goto('/plan')
  await page.getByRole('button', { name: 'Rebuild from today' }).click()
  const sheet = page.getByRole('dialog', { name: 'Rebuild from today' })
  const strength = sheet.getByRole('radiogroup', { name: 'Strength sessions a week' })
  await expect(strength.getByRole('radio', { name: '2' })).toBeChecked()
  await expect(sheet.getByRole('radio', { name: 'Steady' })).toBeChecked()
  await expect(sheet.getByRole('button', { name: 'Preview' })).toBeDisabled()

  // Preview writes nothing.
  await strength.getByRole('radio', { name: '1' }).click()
  await sheet.getByRole('button', { name: 'Preview' }).click()
  await expect(sheet.getByRole('button', { name: 'Apply to my plan' })).toBeVisible()
  await expect(sheet.getByText(/^Strength sessions set to 1 a week from today/)).toBeVisible()
  const previewed = (await api.get('/plan')) as PlanWithSessions
  expect(previewed.strengthSessions).toBe(2)
  expect(((await api.get('/plan/revisions')) as unknown[]).length).toBe(revisionsBefore)

  // Apply writes one revision on the same plan, and the sheet shows it with its undo.
  await sheet.getByRole('button', { name: 'Apply to my plan' }).click()
  await expect(sheet.getByRole('heading', { name: 'Plan rebuilt from today' })).toBeVisible()
  const rebuilt = (await api.get('/plan')) as PlanWithSessions
  expect(rebuilt.id).toBe(first.id)
  expect(rebuilt.strengthSessions).toBe(1)
  const revisions = (await api.get('/plan/revisions')) as Array<{ reason: string }>
  expect(revisions).toHaveLength(revisionsBefore + 1)
  expect(revisions[0]!.reason).toBe('rebuild')

  // Undo, from the same sheet, puts the setting back.
  await sheet.getByRole('button', { name: 'Undo update' }).click()
  const undo = page.getByRole('dialog', { name: 'Undo this update' })
  await undo.getByRole('button', { name: 'Undo update' }).click()
  await expect(undo).toBeHidden()
  await expect(sheet.getByRole('button', { name: 'Undo update' })).toBeHidden()
  const restored = (await api.get('/plan')) as PlanWithSessions
  expect(restored.id).toBe(first.id)
  expect(restored.strengthSessions).toBe(2)
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toBeHidden()
})
