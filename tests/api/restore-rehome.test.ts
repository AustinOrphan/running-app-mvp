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
// since the restored plan was archived back to it, so that plan does not read those days as not run.

// A Wednesday. Only Date is faked; timers and promises keep working.
const WEDNESDAY_NOON = new Date(2026, 9, 21, 12)
vi.useFakeTimers({ toFake: ['Date'] })
vi.setSystemTime(WEDNESDAY_NOON)

const day0 = todayIso()
const day1 = addDays(day0, 1)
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
}

/** A runner whose plan for one goal was generated twice on the same day: the first is archived. */
async function runnerWithTwoPlans(): Promise<Runner> {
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
  const first = await generate()
  const second = await generate()
  expect(second.id).not.toBe(first.id)
  // Both plans carry the one fake instant as `createdAt`, so they are read by id.
  const statusOf = async (id: string) =>
    (await ctx.prisma.plan.findUniqueOrThrow({ where: { id } })).status
  expect([await statusOf(first.id), await statusOf(second.id)]).toEqual(['archived', 'active'])
  return { who, first, second }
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
    await runNightlyMatching(deps, { todays: new Map([[who.id, day2]]) })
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

    const deps = { prisma: ctx.prisma, config: ctx.config }
    await runNightlyMatching(deps, { todays: new Map([[who.id, day2]]) })
    expect(
      (await ctx.prisma.planSession.findMany({ where: { activityId: run.id } })).map((r) => r.id),
    ).toEqual([paired.id])
  })

  test('leaves a run dated before the restored plan was archived where it is', async () => {
    const { who, first, second } = await runnerWithTwoPlans()
    const onSecond = await runSessionOn(second.id, day0)
    const run = await addRun(who.id, day0)
    await runExecutionForActivityToday(
      { prisma: ctx.prisma, config: ctx.config },
      { userId: who.id, activityId: run.id },
    )
    expect(await sessionOf(onSecond.id)).toMatchObject({ activityId: run.id })
    // The first plan was archived on the day after the run (nothing writes an archived plan, so
    // its `updatedAt` is that day).
    await ctx.prisma.plan.update({
      where: { id: first.id },
      data: { updatedAt: new Date(2026, 9, 22, 12) },
    })
    expect(day1).toBe('2026-10-22')

    vi.setSystemTime(new Date(2026, 9, 23, 12))
    expect((await restore(who, first.id)).status).toBe(200)

    expect(await sessionOf(onSecond.id)).toMatchObject({ activityId: run.id, linkSource: 'auto' })
    expect(
      await ctx.prisma.planSession.count({ where: { planId: first.id, activityId: run.id } }),
    ).toBe(0)
  })
})
