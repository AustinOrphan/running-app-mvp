import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { assertCleanCopy } from '../../shared/copy/lint.ts'
import { addDays, mondayOf, todayIso } from '../../shared/dates.ts'
import { isTrimmed, TRIM_RULE } from '../../shared/domain/sessionStatus.ts'
import type { GeneratePreview, PlanWithSessions } from '../../shared/types.ts'
import {
  client,
  createTestCtx,
  expectNoRefusedFetches,
  seedUser,
  type TestCtx,
  type TestUser,
} from './helpers.ts'
import { runsOn, weeks } from '../unit/engine/history-fixtures.ts'

// The preview of a generate: `POST /api/plan/generate/preview` reads the plan a generate would build
// against the plan in force and writes nothing; `POST /api/plan/generate` with the preview's hash as
// `expectHash` is refused (409 `stale-preview`) when the plan has moved since. The runner is a
// synthetic one with twelve weeks of four runs, placed against this week's Monday, as in
// plan-method.test.ts.

let ctx: TestCtx

beforeAll(async () => {
  ctx = await createTestCtx()
})

afterAll(async () => {
  await ctx.close()
})

afterEach(() => {
  expectNoRefusedFetches(ctx)
})

const today = todayIso()
const thisMonday = mondayOf(today)
const year = Number(today.slice(0, 4))
const HALF_M = 21_097
const TEN_K_M = 10_000
const WEEKS_AHEAD = 20

async function seedGoal(userId: string, distanceM: number, name: string) {
  return ctx.prisma.goal.create({
    data: {
      userId,
      name,
      priority: 'A',
      status: 'target',
      targetDate: addDays(thisMonday, 7 * WEEKS_AHEAD + 6),
      distanceM,
    },
  })
}

/**
 * A plan of a runner who has run four times a week for twelve weeks, drawn once more so that what a
 * test reads is a plan a re-plan leaves as it is.
 */
async function seedPlan(email: string) {
  const user = await seedUser(ctx, { email })
  await client(ctx, user)
    .put('/api/profile')
    .send({ birthYear: year - 41, runningSinceYear: year - 1 })
    .expect(200)
  await ctx.prisma.activity.createMany({
    data: runsOn(thisMonday, weeks(12, 1, [50, 50, 50, 70])).map((a) => ({
      userId: user.id,
      date: a.date,
      type: 'run',
      durationSec: a.durationSec,
      movingSec: a.movingSec,
      distanceM: a.distanceM,
      rpe: 3,
      source: 'manual',
    })),
  })
  const goal = await seedGoal(user.id, HALF_M, 'Test Race')
  const created = await client(ctx, user).post('/api/plan/generate').send({ goalId: goal.id })
  expect(created.status, JSON.stringify(created.body)).toBe(201)
  expect((await client(ctx, user).post('/api/plan/replan').send({})).status).toBe(200)
  return { user, goal, planId: (created.body as PlanWithSessions).id }
}

const readPlan = async (user: TestUser) =>
  (await client(ctx, user).get('/api/plan')).body as PlanWithSessions
const revisionCount = (planId: string) => ctx.prisma.planRevision.count({ where: { planId } })

describe('POST /api/plan/generate/preview', () => {
  const previewGenerate = (user: TestUser, goalId: string, options?: Record<string, unknown>) =>
    client(ctx, user)
      .post('/api/plan/generate/preview')
      .send({ goalId, ...(options === undefined ? {} : { options }) })

  test('reads a plan for another goal against the plan in force and writes nothing', async () => {
    const { user, planId } = await seedPlan('generate-preview@example.com')
    const other = await seedGoal(user.id, TEN_K_M, 'Test 10 km')
    const plans = await ctx.prisma.plan.count({ where: { userId: user.id } })
    const revisions = await revisionCount(planId)

    const res = await previewGenerate(user, other.id)
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    const preview = res.body as GeneratePreview
    expect(preview).toMatchObject({
      goalId: other.id,
      goalName: 'Test 10 km',
      blocked: false,
      replaces: { planId, sameGoal: false, goalName: 'Test Race' },
    })
    expect(preview.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(preview.weeks.length).toBeGreaterThan(0)
    expect(preview.summary).toContain('Test 10 km')
    assertCleanCopy(preview.summary)

    // nothing was written: no plan, no revision, the plan in force is still active
    expect(await ctx.prisma.plan.count({ where: { userId: user.id } })).toBe(plans)
    expect(await revisionCount(planId)).toBe(revisions)
    expect((await readPlan(user)).id).toBe(planId)
  })

  test('says what the plan replaces: edited weeks stay behind', async () => {
    const { user, goal, planId } = await seedPlan('generate-preview-replaces@example.com')
    const week = (await readPlan(user)).weeks.find((w) => w.weekStart > thisMonday)!
    const edited = await client(ctx, user)
      .put(`/api/plan/weeks/${week.weekStart}`)
      .send({ targetRunMin: week.targetRunMin - 10, overrideNote: 'A work trip.' })
    expect(edited.status, JSON.stringify(edited.body)).toBe(200)

    const preview = (await previewGenerate(user, goal.id)).body as GeneratePreview
    expect(preview.replaces).toMatchObject({ planId, sameGoal: true, editedWeeks: 1 })
  })

  test('says whether the replaced plan could be brought back, by the rule of the restore', async () => {
    const { user, goal, planId } = await seedPlan('generate-preview-restorable@example.com')
    const other = await seedGoal(user.id, TEN_K_M, 'Test 10 km')
    const open = (await previewGenerate(user, other.id)).body as GeneratePreview
    expect(open.replaces).toMatchObject({ planId, restorable: true, restoreReason: null })

    // a plan whose goal is finished or dropped cannot be restored; the preview says so
    await ctx.prisma.goal.update({ where: { id: goal.id }, data: { status: 'dropped' } })
    const closed = (await previewGenerate(user, other.id)).body as GeneratePreview
    expect(closed.replaces).toMatchObject({
      planId,
      restorable: false,
      restoreReason: 'The goal is finished or dropped, so its plan cannot be restored.',
    })
  })

  test('counts an overridden current week as an edited week', async () => {
    const { user, goal } = await seedPlan('generate-preview-current@example.com')
    const week = (await readPlan(user)).weeks.find((w) => w.weekStart === thisMonday)!
    const edited = await client(ctx, user)
      .put(`/api/plan/weeks/${week.weekStart}`)
      .send({ targetRunMin: week.targetRunMin - 10, overrideNote: 'A cold.' })
    expect(edited.status, JSON.stringify(edited.body)).toBe(200)

    const preview = (await previewGenerate(user, goal.id)).body as GeneratePreview
    expect(preview.replaces).toMatchObject({ editedWeeks: 1 })
  })

  test('counts a runner’s edited sessions, not the automatic quality trim', async () => {
    const { user, goal, planId } = await seedPlan('generate-preview-trim@example.com')
    const future = await ctx.prisma.planSession.findMany({
      where: { planId, date: { gte: addDays(today, 1) }, activityId: null },
      orderBy: [{ date: 'asc' }, { order: 'asc' }],
      take: 3,
    })
    expect(future).toHaveLength(3)
    const rules = JSON.stringify([TRIM_RULE])
    const originalOf = (row: (typeof future)[number]) =>
      JSON.stringify({
        date: row.date,
        order: row.order,
        kind: row.kind,
        title: row.title,
        durationMin: row.durationMin,
        structure: [],
      })
    // a session the runner moved
    await ctx.prisma.planSession.update({
      where: { id: future[0]!.id },
      data: { original: '{}', status: 'moved' },
    })
    // a session the weekly decision trimmed and nobody touched since
    await ctx.prisma.planSession.update({
      where: { id: future[1]!.id },
      data: {
        original: originalOf(future[1]!),
        status: 'downgraded',
        rules,
        trimmed: isTrimmed([TRIM_RULE]),
      },
    })
    // a trimmed session the runner shortened afterwards: still trimmed, no longer the trim's result
    await ctx.prisma.planSession.update({
      where: { id: future[2]!.id },
      data: {
        original: originalOf(future[2]!),
        status: 'downgraded',
        rules,
        trimmed: isTrimmed([TRIM_RULE]),
        durationMin: future[2]!.durationMin - 5,
      },
    })

    const preview = (await previewGenerate(user, goal.id)).body as GeneratePreview
    expect(preview.replaces).toMatchObject({ editedSessions: 2 })
  })

  test('a goal renamed between the preview and the generate is refused as stale', async () => {
    const { user } = await seedPlan('generate-preview-rename@example.com')
    const other = await seedGoal(user.id, TEN_K_M, 'Test 10 km')
    const preview = (await previewGenerate(user, other.id)).body as GeneratePreview
    await ctx.prisma.goal.update({ where: { id: other.id }, data: { name: 'Renamed 10 km' } })
    const plans = await ctx.prisma.plan.count({ where: { userId: user.id } })

    const refused = await client(ctx, user)
      .post('/api/plan/generate')
      .send({ goalId: other.id, expectHash: preview.hash })
    expect(refused.status).toBe(409)
    expect(await ctx.prisma.plan.count({ where: { userId: user.id } })).toBe(plans)
  })

  test('says the summary a generate records, for another goal too', async () => {
    const { user, planId } = await seedPlan('generate-preview-summary@example.com')
    const other = await seedGoal(user.id, TEN_K_M, 'Test 10 km')
    const preview = (await previewGenerate(user, other.id)).body as GeneratePreview
    const created = await client(ctx, user)
      .post('/api/plan/generate')
      .send({ goalId: other.id, expectHash: preview.hash })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const revision = await ctx.prisma.planRevision.findFirstOrThrow({
      where: { planId: (created.body as PlanWithSessions).id },
    })
    expect(revision.reason).toBe('generate')
    expect(revision.summary).toBe(preview.summary)
    expect(planId).not.toBe((created.body as PlanWithSessions).id)
  })

  test('a plan change between the preview and the generate is refused; an unchanged one is written', async () => {
    const { user, planId } = await seedPlan('generate-preview-between@example.com')
    const other = await seedGoal(user.id, TEN_K_M, 'Test 10 km')
    const preview = (await previewGenerate(user, other.id)).body as GeneratePreview
    // another write lands on the plan in force: a newer revision, the drafted weeks the same
    await ctx.prisma.planRevision.create({
      data: { planId, reason: 'owner', summary: 'Another write.' },
    })
    const plans = await ctx.prisma.plan.count({ where: { userId: user.id } })

    const refused = await client(ctx, user)
      .post('/api/plan/generate')
      .send({ goalId: other.id, expectHash: preview.hash })
    expect(refused.status).toBe(409)
    expect(await ctx.prisma.plan.count({ where: { userId: user.id } })).toBe(plans)

    const fresh = (await previewGenerate(user, other.id)).body as GeneratePreview
    const written = await client(ctx, user)
      .post('/api/plan/generate')
      .send({ goalId: other.id, expectHash: fresh.hash })
    expect(written.status, JSON.stringify(written.body)).toBe(201)
    expect(await ctx.prisma.plan.count({ where: { userId: user.id } })).toBe(plans + 1)
  })

  test('a first plan replaces nothing', async () => {
    const user = await seedUser(ctx, { email: 'generate-preview-first@example.com' })
    const goal = await seedGoal(user.id, HALF_M, 'First Race')
    const res = await previewGenerate(user, goal.id)
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect((res.body as GeneratePreview).replaces).toBeNull()
  })

  test('a generate confirmed from the preview goes through, and the restore offer is its undo', async () => {
    const { user, planId } = await seedPlan('generate-preview-undo@example.com')
    const original = await readPlan(user)
    const other = await seedGoal(user.id, TEN_K_M, 'Test 10 km')
    const preview = (await previewGenerate(user, other.id)).body as GeneratePreview

    const created = await client(ctx, user)
      .post('/api/plan/generate')
      .send({ goalId: other.id, expectHash: preview.hash })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    expect((created.body as PlanWithSessions).goalId).toBe(other.id)

    const restored = await client(ctx, user).post(
      `/api/plan/archived/${preview.replaces!.planId}/restore`,
    )
    expect(restored.status, JSON.stringify(restored.body)).toBe(200)
    const after = await readPlan(user)
    expect(after.id).toBe(planId)
    expect(after.goalId).toBe(original.goalId)
  })

  test('a generate whose preview is out of date is refused with the new preview, and writes nothing', async () => {
    const { user, planId } = await seedPlan('generate-preview-stale@example.com')
    const other = await seedGoal(user.id, TEN_K_M, 'Test 10 km')
    const preview = (await previewGenerate(user, other.id)).body as GeneratePreview
    // the plan in force changes after the preview
    expect(
      (await client(ctx, user).put('/api/plan/method').send({ method: 'three-run-days' })).status,
    ).toBe(200)
    const plans = await ctx.prisma.plan.count({ where: { userId: user.id } })

    const res = await client(ctx, user)
      .post('/api/plan/generate')
      .send({ goalId: other.id, expectHash: preview.hash })
    expect(res.status).toBe(409)
    const { error } = res.body as { error: { details: { code: string; preview: GeneratePreview } } }
    expect(error.details.code).toBe('stale-preview')
    expect(error.details.preview.hash).not.toBe(preview.hash)
    expect(await ctx.prisma.plan.count({ where: { userId: user.id } })).toBe(plans)
    expect((await readPlan(user)).id).toBe(planId)
  })

  test('refuses what a generate refuses: a goal that is not the runner’s', async () => {
    const { user } = await seedPlan('generate-preview-404@example.com')
    expect((await previewGenerate(user, 'no-such-goal')).status).toBe(404)
  })
})
