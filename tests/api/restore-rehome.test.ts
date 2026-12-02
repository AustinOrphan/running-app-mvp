import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { addDays, mondayOf, todayIso } from '../../shared/dates.ts'
import type { Goal, PlanWithSessions } from '../../shared/types.ts'
import { runNightlyMatching } from '../../server/services/execution.ts'
import {
  client,
  createTestCtx,
  expectNoRefusedFetches,
  runExecutionForActivityToday,
  seedUser,
  type TestCtx,
  type TestUser,
} from './helpers.ts'

// A run done on the plan that replaced another stays linked to it, because an activity fulfils one
// session in all and the matcher skips one linked to an archived plan. A restore must hand the runs
// dated in the restored plan's span back to it, from whichever archived plan holds them, so that
// plan does not read those days as not run.

// A Wednesday. Only Date is faked; timers and promises keep working.
const WEDNESDAY_NOON = new Date(2026, 9, 21, 12)
vi.useFakeTimers({ toFake: ['Date'] })
vi.setSystemTime(WEDNESDAY_NOON)

const day0 = todayIso()
const day2 = addDays(day0, 2)
const thisMonday = mondayOf(day0)

let ctx: TestCtx
let counter = 0

beforeAll(async () => {
  ctx = await createTestCtx()
})

afterAll(async () => {
  await ctx.close()
})

afterEach(() => {
  vi.setSystemTime(WEDNESDAY_NOON)
  expectNoRefusedFetches(ctx)
})

/** Twelve completed weeks of four runs, so the engine has a history to build on. */
async function seedHistory(userId: string): Promise<void> {
  const week = [
    { dow: 1, min: 40, distanceM: 6400 },
    { dow: 3, min: 45, distanceM: 7200 },
    { dow: 5, min: 35, distanceM: 5600 },
    { dow: 6, min: 70, distanceM: 11_000 },
  ]
  const rows = []
  for (let w = 1; w <= 12; w += 1) {
    for (const run of week) {
      rows.push({
        userId,
        date: addDays(thisMonday, -7 * w + run.dow),
        type: 'run',
        durationSec: run.min * 60,
        movingSec: run.min * 60,
        distanceM: run.distanceM,
        rpe: 3,
        source: 'manual',
      })
    }
  }
  await ctx.prisma.activity.createMany({ data: rows })
}

interface Runner {
  who: TestUser
  first: PlanWithSessions
  second: PlanWithSessions
  /** Generates one more plan for the same goal, which archives the active one. */
  generate: () => Promise<PlanWithSessions>
}

/** A runner with a history and a goal, and no plan yet. */
async function runnerWithGoal(): Promise<Pick<Runner, 'who' | 'generate'>> {
  counter += 1
  const who = await seedUser(ctx, { email: `rehome${String(counter)}@example.com` })
  await seedHistory(who.id)
  const created = await client(ctx, who)
    .post('/api/goals')
    .send({
      name: 'Spring half',
      priority: 'A',
      status: 'target',
      distanceM: 21_097,
      goalType: 'finish',
      targetDate: addDays(thisMonday, 7 * 12 + 5),
    })
  expect(created.status, JSON.stringify(created.body)).toBe(201)
  const goal = created.body as Goal
  const generate = async () => {
    const res = await client(ctx, who).post('/api/plan/generate').send({ goalId: goal.id })
    expect(res.status, JSON.stringify(res.body)).toBe(201)
    return res.body as PlanWithSessions
  }
  return { who, generate }
}

/** A runner whose plan for one goal was generated twice on the same day: the first is archived. */
async function runnerWithTwoPlans(): Promise<Runner> {
  const { who, generate } = await runnerWithGoal()
  const first = await generate()
  const second = await generate()
  expect(second.id).not.toBe(first.id)
  // Both plans carry the one fake instant as `createdAt`, so they are read by id.
  const statusOf = async (id: string) =>
    (await ctx.prisma.plan.findUniqueOrThrow({ where: { id } })).status
  expect([await statusOf(first.id), await statusOf(second.id)]).toEqual(['archived', 'active'])
  return { who, first, second, generate }
}

const appDeps = () => ({ prisma: ctx.prisma, config: ctx.config })

/** Which activity each session of the runner's plans holds, as `sessionId -> activityId`. */
async function linksOf(userId: string): Promise<Map<string, string>> {
  const rows = await ctx.prisma.planSession.findMany({
    where: { plan: { userId }, activityId: { not: null } },
    select: { id: true, activityId: true },
  })
  return new Map(rows.map((r) => [r.id, r.activityId!]))
}

/** The nightly matching, run once, moves no link. */
async function expectNightlyStable(userId: string): Promise<void> {
  const before = await linksOf(userId)
  await runNightlyMatching(appDeps(), { todays: new Map([[userId, day2]]) })
  expect(await linksOf(userId)).toEqual(before)
}

/** The plan that holds `activityId`, or null. */
async function planHolding(activityId: string): Promise<string | null> {
  const row = await ctx.prisma.planSession.findFirst({ where: { activityId } })
  return row?.planId ?? null
}

/** The run session of `planId` on `date`, which the tests link a run to. */
async function runSessionOn(planId: string, date: string) {
  const rows = await ctx.prisma.planSession.findMany({
    where: { planId, date, kind: { not: 'strength' } },
    orderBy: { order: 'asc' },
  })
  expect(rows.length, `a run session of the plan on ${date}`).toBeGreaterThan(0)
  return rows[0]!
}

async function addRun(userId: string, date: string) {
  return ctx.prisma.activity.create({
    data: {
      userId,
      date,
      type: 'run',
      durationSec: 45 * 60,
      movingSec: 45 * 60,
      distanceM: 7200,
      rpe: 3,
      source: 'manual',
    },
  })
}

const restore = (who: TestUser, planId: string) =>
  client(ctx, who).post(`/api/plan/archived/${planId}/restore`)

const sessionOf = (id: string) => ctx.prisma.planSession.findUniqueOrThrow({ where: { id } })

describe('restoring an archived plan', () => {
  test('hands the runs done on the plan it replaces back to the restored plan', async () => {
    const { who, first, second } = await runnerWithTwoPlans()
    const onSecond = await runSessionOn(second.id, day0)
    const run = await addRun(who.id, day0)
    const deps = { prisma: ctx.prisma, config: ctx.config }
    await runExecutionForActivityToday(deps, { userId: who.id, activityId: run.id })
    expect(await sessionOf(onSecond.id)).toMatchObject({ activityId: run.id, linkSource: 'auto' })

    vi.setSystemTime(new Date(2026, 9, 23, 12))
    const res = await restore(who, first.id)
    expect(res.status, JSON.stringify(res.body)).toBe(200)

    const onFirst = await ctx.prisma.planSession.findMany({
      where: { planId: first.id, activityId: run.id },
    })
    expect(onFirst).toHaveLength(1)
    expect(onFirst[0]).toMatchObject({
      date: day0,
      linkSource: 'auto',
      status: 'completed',
      execution: expect.any(String) as unknown,
    })
    // The archived plan's session reads as not run again, its other fields as they were.
    expect(await sessionOf(onSecond.id)).toMatchObject({
      activityId: null,
      linkSource: null,
      execution: null,
      status: 'planned',
      kind: onSecond.kind,
      durationMin: onSecond.durationMin,
      refusedActivityIds: onSecond.refusedActivityIds,
    })

    // The scheduled matching leaves the link where it is.
    await expectNightlyStable(who.id)
    expect(
      (await ctx.prisma.planSession.findMany({ where: { activityId: run.id } })).map((r) => r.id),
    ).toEqual([onFirst[0]!.id])
  })

  test('carries a link the runner made by hand onto the paired session as an owner link', async () => {
    const { who, first, second } = await runnerWithTwoPlans()
    const onSecond = await runSessionOn(second.id, day0)
    const run = await addRun(who.id, day0)
    const linked = await client(ctx, who)
      .post(`/api/plan/sessions/${onSecond.id}/link`)
      .send({ activityId: run.id })
    expect(linked.status, JSON.stringify(linked.body)).toBe(200)
    expect(await sessionOf(onSecond.id)).toMatchObject({ activityId: run.id, linkSource: 'owner' })

    vi.setSystemTime(new Date(2026, 9, 23, 12))
    expect((await restore(who, first.id)).status).toBe(200)

    const paired = await ctx.prisma.planSession.findFirstOrThrow({
      where: { planId: first.id, activityId: run.id },
    })
    expect(paired).toMatchObject({ date: day0, kind: onSecond.kind, linkSource: 'owner' })
    expect(paired.execution).not.toBeNull()
    expect(await sessionOf(onSecond.id)).toMatchObject({ activityId: null, linkSource: null })

    await expectNightlyStable(who.id)
    expect(
      (await ctx.prisma.planSession.findMany({ where: { activityId: run.id } })).map((r) => r.id),
    ).toEqual([paired.id])
  })

  test('leaves a run dated before the restored plan span where it is', async () => {
    const { who, first, second } = await runnerWithTwoPlans()
    const weeks = await ctx.prisma.planWeek.findMany({
      where: { planId: first.id },
      orderBy: { weekStart: 'asc' },
    })
    const early = addDays(weeks[0]!.weekStart, -3)
    const run = await addRun(who.id, early)
    // Held by a session of the active plan, as a link made before the span began would be.
    const onSecond = await runSessionOn(second.id, day0)
    await ctx.prisma.planSession.update({
      where: { id: onSecond.id },
      data: { activityId: run.id, linkSource: 'owner' },
    })

    vi.setSystemTime(new Date(2026, 9, 23, 12))
    expect((await restore(who, first.id)).status).toBe(200)

    expect(await planHolding(run.id)).toBe(second.id)
    expect(await sessionOf(onSecond.id)).toMatchObject({ activityId: run.id, linkSource: 'owner' })
    await expectNightlyStable(who.id)
  })

  test('hands a run on a plan archived earlier to the restored plan (A, B, C, restore A)', async () => {
    const { who, first, second, generate } = await runnerWithTwoPlans()
    const run = await addRun(who.id, day0)
    await runExecutionForActivityToday(appDeps(), { userId: who.id, activityId: run.id })
    expect(await planHolding(run.id)).toBe(second.id)
    const third = await generate()
    // The run stays on B, archived by C.
    expect(await planHolding(run.id)).toBe(second.id)

    vi.setSystemTime(new Date(2026, 9, 23, 12))
    expect((await restore(who, first.id)).status).toBe(200)

    expect(await planHolding(run.id)).toBe(first.id)
    expect(third.id).not.toBe(first.id)
    await expectNightlyStable(who.id)
  })

  test('follows the run as the runner toggles between two plans', async () => {
    const { who, first, second } = await runnerWithTwoPlans()
    const run = await addRun(who.id, day0)
    await runExecutionForActivityToday(appDeps(), { userId: who.id, activityId: run.id })
    expect(await planHolding(run.id)).toBe(second.id)

    vi.setSystemTime(new Date(2026, 9, 23, 12))
    expect((await restore(who, first.id)).status).toBe(200)
    expect(await planHolding(run.id)).toBe(first.id)
    await expectNightlyStable(who.id)

    expect((await restore(who, second.id)).status).toBe(200)
    expect(await planHolding(run.id)).toBe(second.id)
    await expectNightlyStable(who.id)

    expect((await restore(who, first.id)).status).toBe(200)
    expect(await planHolding(run.id)).toBe(first.id)
    await expectNightlyStable(who.id)
  })

  test('frees a run the restored plan has no session for, so a session moved there claims it', async () => {
    const { who, first, second } = await runnerWithTwoPlans()
    const gap = addDays(day0, 4)
    const run = await addRun(who.id, gap)
    const onSecond = await runSessionOn(second.id, day0)
    await ctx.prisma.planSession.update({
      where: { id: onSecond.id },
      data: { activityId: run.id, linkSource: 'auto' },
    })
    // Inside the restored plan's span, with no session of it within a day of the run.
    const clearGap = () =>
      ctx.prisma.planSession.deleteMany({
        where: { planId: first.id, date: { gte: addDays(gap, -1), lte: addDays(gap, 1) } },
      })
    await clearGap()

    vi.setSystemTime(new Date(2026, 9, 23, 12))
    expect((await restore(who, first.id)).status).toBe(200)
    expect(await planHolding(run.id)).toBeNull()
    await expectNightlyStable(who.id)

    // A run session of the restored plan moves onto the run's day: the matching claims the run.
    await clearGap()
    const later = await ctx.prisma.planSession.findFirstOrThrow({
      where: {
        planId: first.id,
        date: { gt: addDays(gap, 1) },
        kind: { not: 'strength' },
        activityId: null,
      },
      orderBy: [{ date: 'asc' }, { order: 'asc' }],
    })
    await ctx.prisma.planSession.update({
      where: { id: later.id },
      data: { date: gap, weekStart: mondayOf(gap) },
    })
    await runNightlyMatching(appDeps(), { todays: new Map([[who.id, addDays(gap, 1)]]) })
    expect(await sessionOf(later.id)).toMatchObject({ activityId: run.id, linkSource: 'auto' })
  })

  test('keeps the runs of a plan generated mid-week through a toggle of the two plans', async () => {
    const { who, generate } = await runnerWithGoal()
    vi.setSystemTime(new Date(2026, 9, 19, 12))
    const first = await generate()
    const monday = await addRun(who.id, thisMonday)
    await runExecutionForActivityToday(appDeps(), { userId: who.id, activityId: monday.id })
    vi.setSystemTime(new Date(2026, 9, 20, 12))
    const tuesday = await addRun(who.id, addDays(thisMonday, 1))
    await runExecutionForActivityToday(appDeps(), { userId: who.id, activityId: tuesday.id })
    expect(await planHolding(monday.id)).toBe(first.id)
    expect(await planHolding(tuesday.id)).toBe(first.id)
    vi.setSystemTime(WEDNESDAY_NOON)
    const second = await generate()
    const wednesday = await addRun(who.id, day0)
    await runExecutionForActivityToday(appDeps(), { userId: who.id, activityId: wednesday.id })
    expect(await planHolding(wednesday.id)).toBe(second.id)

    vi.setSystemTime(new Date(2026, 9, 23, 12))
    for (const [restored, other] of [
      [first, second],
      [second, first],
      [first, second],
      [second, first],
    ] as const) {
      expect((await restore(who, restored.id)).status).toBe(200)
      // The days before the later plan began stay on the first plan, which held them.
      expect(await planHolding(monday.id)).toBe(first.id)
      expect(await planHolding(tuesday.id)).toBe(first.id)
      expect(await planHolding(wednesday.id)).toBe(restored.id)
      expect(other.id).not.toBe(restored.id)
      await expectNightlyStable(who.id)
    }
  })

  test('claims a free run in the span on restore', async () => {
    const { who, first } = await runnerWithTwoPlans()
    const run = await addRun(who.id, day0)
    expect(await planHolding(run.id)).toBeNull()

    vi.setSystemTime(new Date(2026, 9, 23, 12))
    expect((await restore(who, first.id)).status).toBe(200)
    expect(await planHolding(run.id)).toBe(first.id)
    await expectNightlyStable(who.id)
  })

  test('assesses a carried hand link whose session is two days from the run', async () => {
    const { who, first, second } = await runnerWithTwoPlans()
    const onSecond = await runSessionOn(second.id, day0)
    const far = await addRun(who.id, addDays(day0, 2))
    await ctx.prisma.planSession.update({
      where: { id: onSecond.id },
      data: { activityId: far.id, linkSource: 'owner' },
    })

    vi.setSystemTime(new Date(2026, 9, 23, 12))
    expect((await restore(who, first.id)).status).toBe(200)
    const carried = await ctx.prisma.planSession.findFirstOrThrow({
      where: { planId: first.id, activityId: far.id },
    })
    expect(carried).toMatchObject({ date: day0, linkSource: 'owner' })
    expect(carried.execution).not.toBeNull()
    expect(await sessionOf(onSecond.id)).toMatchObject({ activityId: null })
    await expectNightlyStable(who.id)
  })

  test('keeps a hand link as an owner link on a compatible session of another kind', async () => {
    const { who, first, second } = await runnerWithTwoPlans()
    const onSecond = await runSessionOn(second.id, day0)
    const run = await addRun(who.id, day0)
    await ctx.prisma.planSession.update({
      where: { id: onSecond.id },
      data: { activityId: run.id, linkSource: 'owner' },
    })
    // The first plan's day holds a run session of another kind, which takes the run all the same.
    const other = onSecond.kind === 'long' ? 'easy' : 'long'
    await ctx.prisma.planSession.updateMany({
      where: { planId: first.id, date: day0, kind: { not: 'strength' } },
      data: { kind: other },
    })

    vi.setSystemTime(new Date(2026, 9, 23, 12))
    for (const restored of [first, second, first, second]) {
      expect((await restore(who, restored.id)).status).toBe(200)
      const held = await ctx.prisma.planSession.findFirstOrThrow({
        where: { activityId: run.id },
      })
      expect(held).toMatchObject({ planId: restored.id, date: day0, linkSource: 'owner' })
      expect(held.execution).not.toBeNull()
      await expectNightlyStable(who.id)
    }
  })

  test('answers 409 to a second restore of the plan that is being restored', async () => {
    const { who, first, second } = await runnerWithTwoPlans()
    const run = await addRun(who.id, day0)
    await runExecutionForActivityToday(appDeps(), { userId: who.id, activityId: run.id })

    vi.setSystemTime(new Date(2026, 9, 23, 12))
    const results = await Promise.all([restore(who, first.id), restore(who, first.id)])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])

    const statuses = await ctx.prisma.plan.findMany({
      where: { userId: who.id },
      select: { id: true, status: true },
    })
    expect(Object.fromEntries(statuses.map((p) => [p.id, p.status]))).toEqual({
      [first.id]: 'active',
      [second.id]: 'archived',
    })
    expect(await planHolding(run.id)).toBe(first.id)
    await expectNightlyStable(who.id)
  })
})
