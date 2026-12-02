import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { assertCleanCopy } from '../../shared/copy/lint.ts'
import { addDays, mondayOf, todayIso } from '../../shared/dates.ts'
import type {
  PlanPreview,
  PlanRevisionView,
  PlanWithSessions,
  RebuildResult,
  UndoResult,
} from '../../shared/types.ts'
import {
  client,
  createTestCtx,
  expectNoRefusedFetches,
  seedUser,
  type TestCtx,
  type TestUser,
} from './helpers.ts'
import { runsOn, weeks } from '../unit/engine/history-fixtures.ts'

// Rebuild from today (ADR 0007, addendum 2026-12-02): a change of the plan's options for the same
// goal redraws the weeks from today on the plan in force, as one revision (reason `rebuild`) with an
// undo. The preview is `POST /api/plan/preview` with `{ type: 'rebuild', settings }`, the commit is
// `POST /api/plan/rebuild` with the preview's hash. The runner is a synthetic one with twelve weeks
// of four runs, placed against this week's Monday, as in plan-method.test.ts.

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
async function seedPlan(email: string, distanceM = HALF_M, options?: Record<string, unknown>) {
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
  const goal = await seedGoal(user.id, distanceM, 'Test Race')
  const created = await client(ctx, user)
    .post('/api/plan/generate')
    .send({ goalId: goal.id, ...(options === undefined ? {} : { options }) })
  expect(created.status, JSON.stringify(created.body)).toBe(201)
  expect((await client(ctx, user).post('/api/plan/replan').send({})).status).toBe(200)
  return { user, goal, planId: (created.body as PlanWithSessions).id }
}

const readPlan = async (user: TestUser) =>
  (await client(ctx, user).get('/api/plan')).body as PlanWithSessions
const storedOptions = async (planId: string): Promise<unknown> =>
  JSON.parse(
    (await ctx.prisma.plan.findUniqueOrThrow({ where: { id: planId } })).options,
  ) as unknown
const revisionCount = (planId: string) => ctx.prisma.planRevision.count({ where: { planId } })
const previewRebuild = (user: TestUser, settings: unknown) =>
  client(ctx, user)
    .post('/api/plan/preview')
    .send({ type: 'rebuild', settings: settings as object })
const rebuild = (user: TestUser, settings: unknown, expectHash?: string) =>
  client(ctx, user)
    .post('/api/plan/rebuild')
    .send({ settings: settings as object, ...(expectHash === undefined ? {} : { expectHash }) })

/** The week rows as a person reads them, by Monday. */
const weekFigures = (plan: PlanWithSessions) =>
  plan.weeks.map((w) => [
    w.weekStart,
    w.phase,
    w.isRecovery,
    w.targetRunMin,
    w.longRunMin,
    w.runDays,
    w.strengthSessions,
    [...w.flags].sort(),
  ])
const strengthBlock = (plan: PlanWithSessions) =>
  plan.weeks.filter((w) => w.flags.includes('strength-block')).map((w) => w.weekStart)
const runs = (plan: PlanWithSessions) =>
  plan.sessions
    .filter((s) => s.kind !== 'strength' && s.kind !== 'mobility')
    .map((s) => [s.date, s.kind, s.durationMin, s.title])
const strengthCounts = (plan: PlanWithSessions) =>
  plan.weeks.map((w) => [
    w.weekStart,
    plan.sessions.filter((s) => s.weekStart === w.weekStart && s.kind === 'strength').length,
  ])

describe('POST /api/plan/preview with a rebuild', () => {
  test('writes nothing and says which weeks change, with a hash a commit can send back', async () => {
    const { user, planId } = await seedPlan('rebuild-preview@example.com')
    const before = await readPlan(user)
    const revisions = await revisionCount(planId)
    const rowsBefore = JSON.stringify(
      await ctx.prisma.planWeek.findMany({ where: { planId }, orderBy: { index: 'asc' } }),
    )

    const res = await previewRebuild(user, { strengthSessions: 1 })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    const preview = res.body as PlanPreview
    expect(preview.action).toEqual({ type: 'rebuild', settings: { strengthSessions: 1 } })
    expect(preview.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(preview.blocked).toBe(false)
    expect(preview.rebuild).toMatchObject({ changed: ['strengthSessions'], noop: false })
    expect(preview.rebuild!.weeks.length).toBeGreaterThan(0)
    for (const row of preview.rebuild!.weeks) {
      expect(row.weekStart >= thisMonday).toBe(true)
      expect(row.before!.strengthSessions).not.toBe(row.after!.strengthSessions)
    }
    expect(preview.summary).toContain(
      'Strength sessions set to 1 a week from today; the strength block keeps its place.',
    )
    assertCleanCopy(preview.summary)

    // the preview wrote nothing
    expect(await revisionCount(planId)).toBe(revisions)
    expect(await storedOptions(planId)).toEqual({})
    expect(
      JSON.stringify(
        await ctx.prisma.planWeek.findMany({ where: { planId }, orderBy: { index: 'asc' } }),
      ),
    ).toBe(rowsBefore)
    expect(weekFigures(await readPlan(user))).toEqual(weekFigures(before))
  })

  test('tells the effect of the options apart from the effect of the latest data', async () => {
    const { user } = await seedPlan('rebuild-from-data@example.com')
    const preview = (await previewRebuild(user, { recoveryCycle: '2:1' })).body as PlanPreview
    // the plan was drawn from today's data a moment ago, so no run since changes it
    expect(preview.rebuild!.fromData).toEqual({ sessions: 0, weeks: 0 })
  })

  test('reads a setting that is already the plan’s as no change: an empty diff and nothing to commit', async () => {
    const { user, planId } = await seedPlan('rebuild-noop@example.com', HALF_M, {
      strengthSessions: 2,
      recoveryCycle: '3:1',
      loadAppetite: 'standard',
    })
    const revisions = await revisionCount(planId)
    const res = await previewRebuild(user, {
      strengthSessions: 2,
      recoveryCycle: '3:1',
      loadAppetite: 'standard',
      method: 'default',
      tidModel: 'pyramidal',
    })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    const preview = res.body as PlanPreview
    expect(preview.diff.empty).toBe(true)
    expect(preview.rebuild).toEqual({
      changed: [],
      noop: true,
      weeks: [],
      unchangedWeeks: 0,
      releasedTargets: [],
      fromData: null,
    })
    expect(preview.summary).toBe("These settings are already the plan's; nothing to rebuild.")

    const committed = await rebuild(user, { strengthSessions: 2 }, preview.hash)
    // a different request has a different hash: refused as stale with its own preview
    expect(committed.status).toBe(409)
    const same = await rebuild(
      user,
      {
        strengthSessions: 2,
        recoveryCycle: '3:1',
        loadAppetite: 'standard',
        method: 'default',
        tidModel: 'pyramidal',
      },
      preview.hash,
    )
    expect(same.status, JSON.stringify(same.body)).toBe(200)
    expect((same.body as RebuildResult).revision).toBeNull()
    expect(await revisionCount(planId)).toBe(revisions)
  })

  test('refuses a body with no setting, an unknown setting or a value out of range', async () => {
    const { user } = await seedPlan('rebuild-validation@example.com')
    for (const settings of [
      {},
      { strengthSessions: 3 },
      { recoveryCycle: '4:1' },
      { goalId: 'x' },
      { targetDate: '2030-01-01' },
      { method: 'shorter-long-run' },
    ]) {
      const res = await previewRebuild(user, settings)
      expect(res.status, JSON.stringify(settings)).toBe(400)
    }
  })

  test('refuses the polarized model for a goal that is not 5 to 10 km, and offers it for 10 km', async () => {
    const half = await seedPlan('rebuild-tid-half@example.com')
    const refused = await previewRebuild(half.user, { tidModel: 'polarized' })
    expect(refused.status).toBe(400)
    expect(JSON.stringify(refused.body)).toContain('5 to 10 km')

    const ten = await seedPlan('rebuild-tid-10k@example.com', TEN_K_M)
    const ok = await previewRebuild(ten.user, { tidModel: 'polarized' })
    expect(ok.status, JSON.stringify(ok.body)).toBe(200)
    expect((ok.body as PlanPreview).rebuild!.changed).toEqual(['tidModel'])
  })
})

describe('GET /api/plan, what the rebuild sheet starts from', () => {
  test('serves the strength sessions and the intensity model the plan holds', async () => {
    const { user } = await seedPlan('rebuild-served@example.com', TEN_K_M)
    const before = await readPlan(user)
    // none chosen: `strengthSessions` stays null, `strengthSessionsInUse` is what the plan reads
    expect(before.strengthSessions).toBeNull()
    expect(before.strengthSessionsInUse).toBe(2)
    expect(before.tidModel).toBeUndefined()

    expect((await rebuild(user, { strengthSessions: 1, tidModel: 'polarized' })).status).toBe(200)
    const after = await readPlan(user)
    expect(after).toMatchObject({
      strengthSessions: 1,
      strengthSessionsInUse: 1,
      tidModel: 'polarized',
    })
  })
})

describe('POST /api/plan/rebuild', () => {
  test('changes the strength sessions in place: one revision, the same plan, the same block and the same runs', async () => {
    const { user, planId } = await seedPlan('rebuild-strength@example.com')
    const before = await readPlan(user)
    expect(strengthBlock(before).length).toBeGreaterThan(0)
    const revisions = await revisionCount(planId)

    const preview = (await previewRebuild(user, { strengthSessions: 1 })).body as PlanPreview
    const res = await rebuild(user, { strengthSessions: 1 }, preview.hash)
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    const { revision } = res.body as RebuildResult
    expect(revision).not.toBeNull()
    expect(revision!.reason).toBe('rebuild')
    expect(revision!.auto).toBe(false)
    // the revision says what the preview said, and records the diff the preview showed
    expect(revision!.summary).toBe(preview.summary)
    expect(revision!.diff!.empty).toBe(false)
    expect(revision!.diff!.weeks.length).toBe(preview.diff.weeks.length)
    expect(revision!.undo.available).toBe(true)

    const after = await readPlan(user)
    expect(after.id).toBe(planId)
    expect(await revisionCount(planId)).toBe(revisions + 1)
    expect(await storedOptions(planId)).toEqual({ strengthSessions: 1 })
    expect(after.strengthSessions).toBe(1)
    // past weeks, the strength block's place and every run are as they were
    expect(strengthBlock(after)).toEqual(strengthBlock(before))
    expect(runs(after)).toEqual(runs(before))
    expect(weekFigures(after).filter(([weekStart]) => (weekStart as string) < thisMonday)).toEqual(
      weekFigures(before).filter(([weekStart]) => (weekStart as string) < thisMonday),
    )
    // and the weeks ahead ask for one session where they asked for two
    const twoBefore = before.weeks.filter(
      (w) => w.weekStart > thisMonday && w.strengthSessions === 2,
    )
    expect(twoBefore.length).toBeGreaterThan(0)
    for (const week of after.weeks.filter((w) => w.weekStart > thisMonday)) {
      expect(week.strengthSessions, week.weekStart).toBeLessThanOrEqual(1)
    }
    expect(after.checklist.filter((item) => !item.ok)).toEqual([])
    // the list shows it, with its reason
    const row = (
      (await client(ctx, user).get('/api/plan/revisions')).body as PlanRevisionView[]
    ).find((entry) => entry.id === revision!.id)
    expect(row).toMatchObject({ reason: 'rebuild', summary: revision!.summary })
  })

  test('is a fixed point: the same settings again write nothing', async () => {
    const { user, planId } = await seedPlan('rebuild-fixed@example.com')
    expect((await rebuild(user, { strengthSessions: 0, recoveryCycle: '2:1' })).status).toBe(200)
    const settled = await readPlan(user)
    const revisions = await revisionCount(planId)

    const again = await rebuild(user, { strengthSessions: 0, recoveryCycle: '2:1' })
    expect(again.status, JSON.stringify(again.body)).toBe(200)
    expect((again.body as RebuildResult).revision).toBeNull()
    expect(await revisionCount(planId)).toBe(revisions)
    const after = await readPlan(user)
    expect(weekFigures(after)).toEqual(weekFigures(settled))
    expect(strengthCounts(after)).toEqual(strengthCounts(settled))
  })

  test('changes the recovery cycle without touching a week already run or the strength block', async () => {
    const { user, planId } = await seedPlan('rebuild-cycle@example.com')
    const before = await readPlan(user)
    const res = await rebuild(user, { recoveryCycle: '2:1' })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    const { revision } = res.body as RebuildResult
    expect(revision!.summary).toContain('A recovery week after 2 building weeks')
    const after = await readPlan(user)
    expect(after.recoveryCycle).toBe('2:1')
    expect(await storedOptions(planId)).toEqual({ recoveryCycle: '2:1' })
    expect(strengthBlock(after)).toEqual(strengthBlock(before))
    expect(weekFigures(after).filter(([weekStart]) => (weekStart as string) < thisMonday)).toEqual(
      weekFigures(before).filter(([weekStart]) => (weekStart as string) < thisMonday),
    )
    const recovery = (plan: PlanWithSessions) =>
      plan.weeks.filter((w) => w.isRecovery && w.weekStart >= thisMonday).length
    expect(recovery(after)).toBeGreaterThanOrEqual(recovery(before))
  })

  test('undo puts every option it changed back, with the rows', async () => {
    const { user, planId } = await seedPlan('rebuild-undo@example.com', HALF_M, {
      strengthSessions: 2,
      recoveryCycle: '3:1',
    })
    const before = await readPlan(user)
    const res = await rebuild(user, {
      strengthSessions: 1,
      recoveryCycle: '2:1',
      tidModel: 'pyramidal',
    })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    const { revision } = res.body as RebuildResult
    expect(await storedOptions(planId)).toEqual({ strengthSessions: 1, recoveryCycle: '2:1' })

    const undone = await client(ctx, user).post(`/api/plan/revisions/${revision!.id}/undo`).send({})
    expect(undone.status, JSON.stringify(undone.body)).toBe(200)
    expect((undone.body as UndoResult).revision.reason).toBe('undo')
    expect(await storedOptions(planId)).toEqual({ strengthSessions: 2, recoveryCycle: '3:1' })
    const after = await readPlan(user)
    expect(weekFigures(after)).toEqual(weekFigures(before))
    expect(runs(after)).toEqual(runs(before))
    expect(strengthCounts(after)).toEqual(strengthCounts(before))
  })

  test('undo of a plan that stored no choice drops the key again, and a later change of the option refuses it', async () => {
    const { user, planId } = await seedPlan('rebuild-undo-absent@example.com')
    const first = (await rebuild(user, { strengthSessions: 1 })).body as RebuildResult
    const second = (await rebuild(user, { strengthSessions: 0 })).body as RebuildResult
    // the option changed again since: the first revision cannot restore it
    const listed = (await client(ctx, user).get('/api/plan/revisions')).body as PlanRevisionView[]
    expect(listed.find((r) => r.id === first.revision!.id)!.undo.available).toBe(false)
    expect(listed.find((r) => r.id === second.revision!.id)!.undo.available).toBe(true)

    expect(
      (await client(ctx, user).post(`/api/plan/revisions/${second.revision!.id}/undo`).send({}))
        .status,
    ).toBe(200)
    expect(await storedOptions(planId)).toEqual({ strengthSessions: 1 })
    expect(
      (await client(ctx, user).post(`/api/plan/revisions/${first.revision!.id}/undo`).send({}))
        .status,
    ).toBe(200)
    expect(await storedOptions(planId)).toEqual({})
  })

  test('refuses a preview that is out of date with the new one, and writes nothing', async () => {
    const { user, planId } = await seedPlan('rebuild-stale@example.com')
    const preview = (await previewRebuild(user, { strengthSessions: 1 })).body as PlanPreview
    // another change lands between the preview and the yes
    expect(
      (await client(ctx, user).put('/api/plan/method').send({ method: 'three-run-days' })).status,
    ).toBe(200)
    const revisions = await revisionCount(planId)
    const res = await rebuild(user, { strengthSessions: 1 }, preview.hash)
    expect(res.status).toBe(409)
    const { error } = res.body as {
      error: { details: { code: string; preview: PlanPreview } }
    }
    expect(error.details.code).toBe('stale-preview')
    expect(error.details.preview.hash).not.toBe(preview.hash)
    expect(error.details.preview.rebuild!.changed).toEqual(['strengthSessions'])
    expect(await revisionCount(planId)).toBe(revisions)
    expect(await storedOptions(planId)).toEqual({ method: 'three-run-days' })

    // the new preview's hash goes through
    const fresh = await rebuild(user, { strengthSessions: 1 }, error.details.preview.hash)
    expect(fresh.status, JSON.stringify(fresh.body)).toBe(200)
  })

  test('keeps a week the runner set by hand and a rest window the runner reported', async () => {
    const { user } = await seedPlan('rebuild-edits@example.com')
    const before = await readPlan(user)
    const week = before.weeks.filter(
      (w) => w.weekStart > addDays(thisMonday, 14) && !w.isRecovery,
    )[0]!
    const lowered = week.targetRunMin - 15
    const edited = await client(ctx, user)
      .put(`/api/plan/weeks/${week.weekStart}`)
      .send({ targetRunMin: lowered, overrideNote: 'A work trip.' })
    expect(edited.status, JSON.stringify(edited.body)).toBe(200)
    const windowStart = addDays(thisMonday, 24)
    const window = await client(ctx, user)
      .post('/api/plan/disruptions')
      .send({
        reason: 'travel',
        mode: 'rest',
        startDate: windowStart,
        endDate: addDays(windowStart, 1),
      })
    expect(window.status).toBe(201)

    const preview = (await previewRebuild(user, { strengthSessions: 1 })).body as PlanPreview
    expect(preview.rebuild!.releasedTargets).toEqual([])
    const res = await rebuild(user, { strengthSessions: 1 }, preview.hash)
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    const after = await readPlan(user)
    // the week keeps the runner's target, and the note, as a re-plan keeps them (ADR 0007)
    const kept = after.weeks.find((w) => w.weekStart === week.weekStart)!
    expect(kept.targetSource).toBe('override')
    expect(kept.overrideNote).toBe('A work trip.')
    expect(kept.targetRunMin).toBeLessThanOrEqual(lowered)
    // the window still holds its days: no run is planned on them
    const held = after.sessions.filter(
      (s) => s.date >= windowStart && s.date <= addDays(windowStart, 1),
    )
    expect(
      held.filter((s) => s.kind !== 'rest' && s.kind !== 'strength' && s.kind !== 'mobility'),
    ).toEqual([])
    const windows = (await client(ctx, user).get('/api/plan/disruptions')).body as Array<{
      status: string
    }>
    expect(windows.filter((w) => w.status === 'active')).toHaveLength(1)
  })

  test('names the weeks whose own target a new cycle takes back, and an undo gives them back', async () => {
    const { user } = await seedPlan('rebuild-released@example.com')
    // a week that the 2:1 cycle makes a recovery week
    const first = (await previewRebuild(user, { recoveryCycle: '2:1' })).body as PlanPreview
    const moved = first.rebuild!.weeks.find(
      (w) => w.before !== null && !w.before.isRecovery && w.after?.isRecovery === true,
    )
    expect(moved, 'a loading week becomes a recovery week').toBeDefined()
    const week = moved!.weekStart
    const edited = await client(ctx, user)
      .put(`/api/plan/weeks/${week}`)
      .send({ targetRunMin: moved!.before!.targetRunMin - 3, overrideNote: 'A work trip.' })
    expect(edited.status, JSON.stringify(edited.body)).toBe(200)

    const preview = (await previewRebuild(user, { recoveryCycle: '2:1' })).body as PlanPreview
    expect(preview.rebuild!.releasedTargets).toHaveLength(1)
    expect(preview.rebuild!.releasedTargets[0]).toMatchObject({
      weekStart: week,
      askedMin: moved!.before!.targetRunMin - 3,
    })
    const res = await rebuild(user, { recoveryCycle: '2:1' }, preview.hash)
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    const taken = (await readPlan(user)).weeks.find((w) => w.weekStart === week)!
    expect(taken.targetSource).toBe('baseline')

    const undone = await client(ctx, user)
      .post(`/api/plan/revisions/${(res.body as RebuildResult).revision!.id}/undo`)
      .send({})
    expect(undone.status, JSON.stringify(undone.body)).toBe(200)
    const back = (await readPlan(user)).weeks.find((w) => w.weekStart === week)!
    expect(back).toMatchObject({
      targetSource: 'override',
      targetRunMin: moved!.before!.targetRunMin - 3,
      overrideNote: 'A work trip.',
    })
  })

  test('a rebuild of the shape alone stores what PUT /method stores, and draws the same weeks', async () => {
    const viaMethod = await seedPlan('rebuild-parity-method-a@example.com')
    const viaRebuild = await seedPlan('rebuild-parity-method-b@example.com')
    expect(
      (await client(ctx, viaMethod.user).put('/api/plan/method').send({ method: 'three-run-days' }))
        .status,
    ).toBe(200)
    const res = await rebuild(viaRebuild.user, { method: 'three-run-days' })
    expect(res.status, JSON.stringify(res.body)).toBe(200)

    expect(await storedOptions(viaRebuild.planId)).toEqual(await storedOptions(viaMethod.planId))
    const a = await readPlan(viaMethod.user)
    const b = await readPlan(viaRebuild.user)
    expect(weekFigures(b)).toEqual(weekFigures(a))
    expect(runs(b)).toEqual(runs(a))
  })

  test('a rebuild of the load alone stores what PUT /load stores, and draws the same weeks', async () => {
    const viaLoad = await seedPlan('rebuild-parity-load-a@example.com')
    const viaRebuild = await seedPlan('rebuild-parity-load-b@example.com')
    expect(
      (await client(ctx, viaLoad.user).put('/api/plan/load').send({ loadAppetite: 'upper' }))
        .status,
    ).toBe(200)
    const res = await rebuild(viaRebuild.user, { loadAppetite: 'upper' })
    expect(res.status, JSON.stringify(res.body)).toBe(200)

    expect(await storedOptions(viaRebuild.planId)).toEqual(await storedOptions(viaLoad.planId))
    const a = await readPlan(viaLoad.user)
    const b = await readPlan(viaRebuild.user)
    expect(weekFigures(b)).toEqual(weekFigures(a))
    expect(runs(b)).toEqual(runs(a))
  })

  test('answers 404 without a plan and 401 without a session', async () => {
    const user = await seedUser(ctx, { email: 'rebuild-no-plan@example.com' })
    expect((await rebuild(user, { strengthSessions: 1 })).status).toBe(404)
    const anonymous = await client(ctx)
      .post('/api/plan/rebuild')
      .send({ settings: { strengthSessions: 1 } })
    expect(anonymous.status).toBe(401)
  })
})

describe('the plan before a regenerate', () => {
  test('comes back through the archive for the same goal, with its weeks and its ids', async () => {
    const { user, goal, planId } = await seedPlan('rebuild-restore-same@example.com')
    const original = await readPlan(user)
    // a regenerate for the same goal archives the plan and builds a new one
    const regenerated = await client(ctx, user)
      .post('/api/plan/generate')
      .send({ goalId: goal.id, options: { strengthSessions: 2 } })
    expect(regenerated.status, JSON.stringify(regenerated.body)).toBe(201)
    expect((regenerated.body as PlanWithSessions).id).not.toBe(planId)

    const archived = (await client(ctx, user).get('/api/plan/archived')).body as Array<{
      id: string
      goalId: string
      restorable: boolean
    }>
    expect(archived[0]).toMatchObject({ id: planId, goalId: goal.id, restorable: true })
    const restored = await client(ctx, user).post(`/api/plan/archived/${planId}/restore`)
    expect(restored.status, JSON.stringify(restored.body)).toBe(200)
    const after = await readPlan(user)
    expect(after.id).toBe(planId)
    expect(after.sessions.map((s) => s.id).sort()).toEqual(
      original.sessions.map((s) => s.id).sort(),
    )
    // past weeks come back as they were
    expect(weekFigures(after).filter(([w]) => (w as string) < thisMonday)).toEqual(
      weekFigures(original).filter(([w]) => (w as string) < thisMonday),
    )
  })
})
