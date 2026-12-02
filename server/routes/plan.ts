import { Router, type Request } from 'express'
import { z } from 'zod'
import { isIsoDate, mondayOf } from '../../shared/dates.ts'
import { LOAD_APPETITES, PRESET_IDS } from '../../shared/engine/types.ts'
import type { PlanWeek } from '../../shared/types.ts'
import type { Deps } from '../app.ts'
import { catchUpWeekFor } from '../jobs/scheduler.ts'
import { notFound, parse, validationError } from '../errors.ts'
import { toPlanWeek } from '../serialize.ts'
import { adjustmentOfPatch } from '../services/adjust.ts'
import { listDisruptions } from '../services/disruptions.ts'
import { generateConfirmed, previewGeneratedPlan } from '../services/generatePreview.ts'
import {
  commitAdjust,
  commitDisruption,
  commitLoadSetting,
  commitMethod,
  commitRaise,
  commitRebuild,
  commitReplan,
  commitUndo,
  previewAction,
  previewAdjust,
} from '../services/planActions.ts'
import { linkPlanSession, loadPlanWithSessions } from '../services/planEngine.ts'
import { requirePlanNotice } from '../services/planNotice.ts'
import { listArchivedPlans, restoreArchivedPlan } from '../services/planSwitch.ts'
import { listRevisions, markRevisionSeen } from '../services/revisions.ts'
import { sessionWorkoutFile, sessionWorkoutView, weekWorkoutZip } from '../services/workouts.ts'

/** A week's baseline can be at most a full week of minutes. */
const MAX_WEEK_MIN = 7 * 24 * 60

// Version-1 request fields (`baselineRunMin`, `startDate`) are still accepted and ignored: the
// engine reads the baseline from the runner's history and plans from today. `strengthPreference`
// is the older name of `options.strengthSessions`.
const generateBody = z.object({
  goalId: z.string().min(1),
  baselineRunMin: z.number().int().min(1).max(MAX_WEEK_MIN).optional(),
  startDate: z.string().refine(isIsoDate, 'Use a real date as YYYY-MM-DD.').optional(),
  strengthPreference: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
  options: z
    .strictObject({
      recoveryCycle: z.enum(['3:1', '2:1']).optional(),
      strengthSessions: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
      tidModel: z.enum(['pyramidal', 'polarized']).optional(),
      loadAppetite: z.enum(LOAD_APPETITES).optional(),
      // the method preset [rules P1 to P4]; absent means the default, an unknown id is a 400
      method: z.enum(PRESET_IDS).optional(),
    })
    .optional(),
  // the hash of the preview this generate was confirmed from (`POST /api/plan/generate/preview`)
  expectHash: z.string().length(64).optional(),
})

const isoDate = z.string().refine(isIsoDate, 'Use a real date as YYYY-MM-DD.')

/** The kinds a session can be swapped to: every kind but the race, which stays where it is. */
const swapKind = z.enum([
  'easy',
  'recovery',
  'long',
  'long-fast-finish',
  'threshold',
  'intervals',
  'race-pace',
  'strides',
  'hills',
  'hike',
  'b2b',
  'strength',
  'mobility',
  'rest',
  'cross',
])

/** The older edit of one session; it maps onto an adjustment (`adjustmentOfPatch`). */
const sessionPatch = z
  .strictObject({
    date: isoDate.optional(),
    kind: swapKind.optional(),
    skip: z.boolean().optional(),
  })
  .refine((patch) => Object.keys(patch).length === 1, 'Send exactly one of date, kind or skip.')

/** The longest session a shorten can name: a full day of minutes. */
const MAX_SESSION_MIN = 24 * 60

/** One owner edit of one session (`PlanAdjustment`). */
const adjustment = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('move'), date: isoDate }),
  z.strictObject({ type: z.literal('swap'), withSessionId: z.string().min(1).max(64) }),
  z.strictObject({ type: z.literal('swap-kind'), kind: swapKind }),
  z.strictObject({
    type: z.literal('shorten'),
    durationMin: z.number().int().min(1).max(MAX_SESSION_MIN),
  }),
  z.strictObject({ type: z.literal('skip') }),
  z.strictObject({ type: z.literal('restore') }),
])

const linkBody = z.strictObject({ activityId: z.string().min(1).nullable() })

const sessionParams = z.strictObject({ id: z.string().min(1).max(64) })

/** A Monday as YYYY-MM-DD, the start of a plan week (ADR 0003). */
const weekStartParams = z.strictObject({
  weekStart: z
    .string()
    .refine(
      (value) => isIsoDate(value) && mondayOf(value) === value,
      'Use the Monday of the week as YYYY-MM-DD.',
    ),
})

/** A page of the revision log; revisions with an empty diff are hidden unless asked for. */
const revisionsQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.string().min(1).max(64).optional(),
  include: z.literal('empty').optional(),
})

/** The hash of a preview, sent back with its commit so that a plan that has moved is refused. */
const expectHash = z.string().length(64).optional()
const replanBody = z.strictObject({ expectHash })
const undoBody = z.strictObject({ expectHash })

/** The load setting of the plan: one of the three positions of the Generate form. */
const loadBody = z.strictObject({ loadAppetite: z.enum(LOAD_APPETITES) })

/** The plan shape: one of the method presets of the Generate form (rules P1 to P4). */
const methodBody = z.strictObject({ method: z.enum(PRESET_IDS) })

/**
 * The settings a rebuild from today may change, for the same goal (ADR 0007, addendum 2026-12-02);
 * at least one. The goal and its date are not here: they belong to the goal.
 */
const rebuildSettings = z
  .strictObject({
    strengthSessions: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
    recoveryCycle: z.enum(['3:1', '2:1', 'auto']).optional(),
    tidModel: z.enum(['pyramidal', 'polarized']).optional(),
    loadAppetite: z.enum(LOAD_APPETITES).optional(),
    method: z.enum(PRESET_IDS).optional(),
  })
  .refine((settings) => Object.values(settings).some((value) => value !== undefined), {
    message: 'Send at least one setting to change.',
  })
const rebuildBody = z.strictObject({ settings: rebuildSettings, expectHash })

/** The yes to the offer to raise the plan to match recent weeks (rule E7): the week and figure shown. */
const raiseBody = z.strictObject({
  weekStart: z
    .string()
    .refine((value) => isIsoDate(value) && mondayOf(value) === value, 'Use a Monday, YYYY-MM-DD.'),
  fromWeek: z
    .string()
    .refine((value) => isIsoDate(value) && mondayOf(value) === value, 'Use a Monday, YYYY-MM-DD.'),
  currentMin: z.number().int().min(0).max(100_000),
  raisedMin: z.number().int().min(1).max(100_000),
})

const windowId = z.string().min(1).max(64)

/**
 * A reported window (design 9.4). The dates and the numbers are checked for their type here and for
 * their meaning by `validateDisruption` (illness is rest only, `limited` needs a cap of 20 to 240
 * minutes, only a niggle takes area, pain and gait change, a window is at most `j9.maxWindowDays`
 * long, starts no earlier than `j9.maxBackdateDays` ago and ends by the race), so a refusal is a 400
 * that names the field in the words of the window templates.
 */
const windowFields = {
  reason: z.enum(['illness-above-neck', 'illness-below-neck', 'niggle', 'short-on-time', 'travel']),
  mode: z.enum(['rest', 'limited']),
  startDate: z.string().max(32),
  endDate: z.string().max(32),
  maxRunMin: z.number().nullable().optional(),
  area: z.string().max(80).nullable().optional(),
  pain: z.number().nullable().optional(),
  gaitChange: z.boolean().optional(),
  note: z.string().max(500).nullable().optional(),
}
/** A window is extended or shortened ("better early"), and a limited one is capped differently. */
const changeFields = {
  endDate: z.string().max(32).optional(),
  maxRunMin: z.number().nullable().optional(),
}
const hasChange = (change: { endDate?: unknown; maxRunMin?: unknown }) =>
  change.endDate !== undefined || change.maxRunMin !== undefined
const CHANGE_REQUIRED = 'Send endDate, maxRunMin or both.'

const disruptionBody = z.strictObject({ ...windowFields, expectHash })
const disruptionPatch = z
  .strictObject({ ...changeFields, expectHash })
  .refine(hasChange, CHANGE_REQUIRED)
const disruptionsQuery = z.strictObject({
  include: z.literal('all').optional(),
  date: z.string().refine(isIsoDate, 'Use a real date as YYYY-MM-DD.').optional(),
})
/** A removal has no body; the hash of its preview travels in the query. */
const removeQuery = z.strictObject({ expectHash })
const windowParams = z.strictObject({ id: windowId })

/** The body of the adjust route: the edit, whether it is only asked about, and the preview hash. */
const adjustBody = z.strictObject({ adjustment, dryRun: z.boolean().optional(), expectHash })

/** What a preview can be asked of: a re-plan, an undo, an adjustment and the rest-window actions. */
const previewBody = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('replan') }),
  z.strictObject({ type: z.literal('rebuild'), settings: rebuildSettings }),
  z.strictObject({ type: z.literal('undo'), revisionId: z.string().min(1).max(64) }),
  z.strictObject({
    type: z.literal('adjust'),
    sessionId: z.string().min(1).max(64),
    adjustment,
  }),
  z.strictObject({ type: z.literal('disruption-create'), ...windowFields }),
  z
    .strictObject({ type: z.literal('disruption-update'), id: windowId, ...changeFields })
    .refine(hasChange, CHANGE_REQUIRED),
  z.strictObject({ type: z.literal('disruption-remove'), id: windowId }),
])

const weekBody = z
  .object({
    targetRunMin: z.number().int().min(0).max(MAX_WEEK_MIN),
    longRunMin: z.number().int().min(0).max(MAX_WEEK_MIN),
    day2Min: z.number().int().min(0).max(MAX_WEEK_MIN).nullable(),
    runDays: z.number().int().min(0).max(7),
    strengthSessions: z.number().int().min(0).max(7),
    focus: z
      .string()
      .trim()
      .max(200)
      .nullable()
      .transform((value) => (value ? value : null)),
    overrideNote: z.string().trim().max(500),
  })
  .partial()
  .strict()

function issue(path: string, message: string) {
  return validationError(message, [{ path, message }])
}

export function planRouter(deps: Deps): Router {
  const { prisma } = deps
  const router = Router()

  router.get('/', async (req, res) => {
    res.json(await loadPlanWithSessions(deps, req.userId, req.runnerDay.today))
  })

  /** The generate request's own arguments: the goal, the day and the options, older names included. */
  const generateArgs = (req: Request, body: z.infer<typeof generateBody>) => ({
    userId: req.userId,
    goalId: body.goalId,
    today: req.runnerDay.today,
    options: {
      ...(body.strengthPreference === undefined
        ? {}
        : { strengthSessions: body.strengthPreference }),
      ...body.options,
    },
  })

  // A new plan: it archives the plan in force (`GET /archived` lists it and
  // `POST /archived/:id/restore` brings it back). A request that sends `expectHash` is refused
  // with 409 `stale-preview` when the preview it was confirmed from is out of date; without it
  // nothing is checked.
  router.post('/generate', async (req, res) => {
    const body = parse(generateBody, req.body)
    await requirePlanNotice(prisma, req.userId, req.runnerDay.today)
    const args = generateArgs(req, body)
    res.status(201).json(await generateConfirmed(deps, args, body.expectHash))
  })

  // What a generate would build and what it would replace, read against the plan in force. Writes
  // no plan, goal or revision; the one outside read is the climate of a goal that has none yet
  // (`ensureClimate`, up to 8 s).
  router.post('/generate/preview', async (req, res) => {
    const body = parse(generateBody, req.body)
    await requirePlanNotice(prisma, req.userId, req.runnerDay.today)
    res.json(await previewGeneratedPlan(deps, generateArgs(req, body)))
  })

  router.post('/replan', async (req, res) => {
    const body = parse(replanBody, req.body ?? {})
    res.json(
      await commitReplan(deps, {
        userId: req.userId,
        today: req.runnerDay.today,
        tz: req.runnerDay.tz,
        expectHash: body.expectHash,
      }),
    )
  })

  // Changes the load setting of the active plan and draws the weeks ahead again with it (one
  // revision, with an undo). The same position writes nothing and answers `revision: null`.
  router.put('/load', async (req, res) => {
    const { loadAppetite } = parse(loadBody, req.body)
    const { today, tz } = req.runnerDay
    res.json(await commitLoadSetting(deps, { userId: req.userId, loadAppetite, today, tz }))
  })

  // Changes the method preset of the active plan: the weeks after the current one are drawn again
  // with it and the current week keeps its shape (one revision, with an undo). The same preset
  // writes nothing and answers `revision: null`.
  router.put('/method', async (req, res) => {
    const { method } = parse(methodBody, req.body)
    const { today, tz } = req.runnerDay
    res.json(await commitMethod(deps, { userId: req.userId, method, today, tz }))
  })

  // Rebuilds the weeks from today with new settings, for the same goal: one revision (reason
  // `rebuild`) with an undo. The preview is POST /preview with `{ type: 'rebuild', settings }`, and
  // its hash goes back as `expectHash`. No setting that differs from the plan's writes nothing and
  // answers `revision: null`.
  router.post('/rebuild', async (req, res) => {
    const body = parse(rebuildBody, req.body)
    const { today, tz } = req.runnerDay
    res.json(
      await commitRebuild(deps, {
        userId: req.userId,
        settings: body.settings,
        today,
        tz,
        expectHash: body.expectHash,
      }),
    )
  })

  // The runner's yes to the offer to raise the plan to match recent weeks: one re-plan, one revision
  // (reason `raise-to-match`), with an undo. Never called by the app on its own.
  router.post('/raise', async (req, res) => {
    const body = parse(raiseBody, req.body)
    const { today, tz } = req.runnerDay
    res.json(await commitRaise(deps, { userId: req.userId, ...body, today, tz }))
  })

  router.get('/archived', async (req, res) => {
    res.json(await listArchivedPlans(deps, { userId: req.userId, today: req.runnerDay.today }))
  })

  router.post('/archived/:id/restore', async (req, res) => {
    const result = await restoreArchivedPlan(deps, {
      userId: req.userId,
      planId: req.params.id,
      today: req.runnerDay.today,
    })
    // A restored plan keeps its old creation time and the restore's 'owner' revision is not a weekly
    // one, so a week with no update yet is owed: made now, not at the next start (ADR 0026).
    await catchUpWeekFor(deps, req.userId, req.runnerDay)
    res.json(result)
  })

  // What an action would do, from the code that commits it. A refusal is information (200).
  router.post('/preview', async (req, res) => {
    const action = parse(previewBody, req.body)
    res.json(await previewAction(deps, { userId: req.userId, action, today: req.runnerDay.today }))
  })

  router.get('/revisions', async (req, res) => {
    const query = parse(revisionsQuery, req.query)
    res.json(
      await listRevisions(deps, {
        userId: req.userId,
        limit: query.limit,
        today: req.runnerDay.today,
        tz: req.runnerDay.tz,
        before: query.before,
        includeEmpty: query.include === 'empty',
      }),
    )
  })

  router.post('/revisions/:id/undo', async (req, res) => {
    const body = parse(undoBody, req.body ?? {})
    res.json(
      await commitUndo(deps, {
        userId: req.userId,
        revisionId: req.params.id,
        today: req.runnerDay.today,
        tz: req.runnerDay.tz,
        expectHash: body.expectHash,
      }),
    )
  })

  // The runner's rest and limited-running windows (design 9.4). A window is a revision: each of
  // these writes the window, the past sessions it skips and the re-plan in one transaction.
  router.get('/disruptions', async (req, res) => {
    const query = parse(disruptionsQuery, req.query)
    res.json(
      await listDisruptions(deps, {
        userId: req.userId,
        today: req.runnerDay.today,
        date: query.date,
        includeAll: query.include === 'all',
      }),
    )
  })

  router.post('/disruptions', async (req, res) => {
    const { expectHash: hash, ...window } = parse(disruptionBody, req.body)
    res.status(201).json(
      await commitDisruption(deps, {
        userId: req.userId,
        action: { type: 'disruption-create', ...window },
        today: req.runnerDay.today,
        tz: req.runnerDay.tz,
        expectHash: hash,
      }),
    )
  })

  router.patch('/disruptions/:id', async (req, res) => {
    const { id } = parse(windowParams, req.params)
    const { expectHash: hash, ...change } = parse(disruptionPatch, req.body)
    res.json(
      await commitDisruption(deps, {
        userId: req.userId,
        action: { type: 'disruption-update', id, ...change },
        today: req.runnerDay.today,
        tz: req.runnerDay.tz,
        expectHash: hash,
      }),
    )
  })

  router.delete('/disruptions/:id', async (req, res) => {
    const { id } = parse(windowParams, req.params)
    const { expectHash: hash } = parse(removeQuery, req.query)
    res.json(
      await commitDisruption(deps, {
        userId: req.userId,
        action: { type: 'disruption-remove', id },
        today: req.runnerDay.today,
        tz: req.runnerDay.tz,
        expectHash: hash,
      }),
    )
  })

  router.post('/revisions/:id/seen', async (req, res) => {
    await markRevisionSeen(deps, { userId: req.userId, revisionId: req.params.id })
    res.status(204).end()
  })

  // Move, swap, swap-kind, shorten, skip or restore one session, guarded by the engine's rules.
  // `dryRun` answers what would happen (200, with `allowed` and the guards) and writes nothing; a
  // commit that a guard refuses answers 409 with `details.guards`.
  router.post('/sessions/:id/adjust', async (req, res) => {
    const { id } = parse(sessionParams, req.params)
    const body = parse(adjustBody, req.body)
    const args = {
      userId: req.userId,
      sessionId: id,
      adjustment: body.adjustment,
      today: req.runnerDay.today,
    }
    res.json(
      body.dryRun === true
        ? await previewAdjust(deps, args)
        : await commitAdjust(deps, { ...args, tz: req.runnerDay.tz, expectHash: body.expectHash }),
    )
  })

  // Kept for the web until it moves to the adjust route (E5-7): the same checks, the old answer.
  router.put('/sessions/:id', async (req, res) => {
    const patch = parse(sessionPatch, req.body)
    const result = await commitAdjust(deps, {
      userId: req.userId,
      sessionId: req.params.id,
      adjustment: adjustmentOfPatch(patch),
      today: req.runnerDay.today,
      tz: req.runnerDay.tz,
    })
    res.json(result.session)
  })

  router.post('/sessions/:id/link', async (req, res) => {
    const { activityId } = parse(linkBody, req.body)
    res.json(
      await linkPlanSession(deps, {
        userId: req.userId,
        sessionId: req.params.id,
        activityId,
        today: req.runnerDay.today,
      }),
    )
  })

  // What the session sheet shows of the workout: its targets, whether today's version is eased and
  // whether the file below can be made. The answer follows the day and the forecast, so it is not
  // cached.
  router.get('/sessions/:id/workout', async (req, res) => {
    const { id } = parse(sessionParams, req.params)
    res.set('Cache-Control', 'no-store')
    res.json(
      await sessionWorkoutView(deps, {
        userId: req.userId,
        sessionId: id,
        today: req.runnerDay.today,
      }),
    )
  })

  // The FIT workout file of one session, as it would go to the watch today. The two download
  // routes are never cached: the file holds today's version of the session.
  router.get('/sessions/:id/workout.fit', async (req, res) => {
    const { id } = parse(sessionParams, req.params)
    res.set('Cache-Control', 'no-store')
    const file = await sessionWorkoutFile(deps, {
      userId: req.userId,
      sessionId: id,
      today: req.runnerDay.today,
      now: new Date(),
    })
    res
      .status(200)
      .type('application/octet-stream')
      .set('Content-Disposition', `attachment; filename="${file.fileName}"`)
      .send(Buffer.from(file.bytes))
  })

  router.get('/weeks/:weekStart/workouts.zip', async (req, res) => {
    const { weekStart } = parse(weekStartParams, req.params)
    res.set('Cache-Control', 'no-store')
    const file = await weekWorkoutZip(deps, {
      userId: req.userId,
      weekStart,
      today: req.runnerDay.today,
      now: new Date(),
    })
    res
      .status(200)
      .type('application/zip')
      .set('Content-Disposition', `attachment; filename="${file.fileName}"`)
      .send(Buffer.from(file.bytes))
  })

  router.put('/weeks/:weekStart', async (req, res) => {
    const weekStart = req.params.weekStart
    if (!isIsoDate(weekStart) || mondayOf(weekStart) !== weekStart) {
      throw issue('weekStart', 'Use the Monday of the week as YYYY-MM-DD.')
    }
    const body = parse(weekBody, req.body)

    const plan = await prisma.plan.findFirst({
      where: { userId: req.userId, status: 'active' },
      orderBy: { createdAt: 'desc' },
    })
    const week = plan
      ? await prisma.planWeek.findUnique({
          where: { planId_weekStart: { planId: plan.id, weekStart } },
        })
      : null
    if (!week) throw notFound('That week is not in the active plan.')

    // Working target rules (spec 7.4): a target other than the baseline is an override and needs a
    // note; the baseline value resets the week; a note alone only rewords an existing override.
    let targetRunMin = week.targetRunMin
    let targetSource: PlanWeek['targetSource'] = week.targetSource as PlanWeek['targetSource']
    let overrideNote = week.overrideNote

    if (body.targetRunMin !== undefined) {
      if (body.targetRunMin === week.baselineRunMin) {
        targetRunMin = week.baselineRunMin
        targetSource = 'baseline'
        overrideNote = null
      } else {
        if (!body.overrideNote) {
          throw issue('overrideNote', 'Add a note saying why this week differs from the baseline.')
        }
        targetRunMin = body.targetRunMin
        targetSource = 'override'
        overrideNote = body.overrideNote
      }
    } else if (body.overrideNote !== undefined) {
      if (targetSource !== 'override') {
        throw issue('overrideNote', 'A note applies only to a week with an overridden target.')
      }
      if (!body.overrideNote) {
        throw issue('overrideNote', 'An overridden week needs a note.')
      }
      overrideNote = body.overrideNote
    }

    const updated = await prisma.planWeek.update({
      where: { id: week.id, plan: { userId: req.userId } },
      data: {
        targetRunMin,
        targetSource,
        overrideNote,
        longRunMin: body.longRunMin,
        day2Min: body.day2Min,
        runDays: body.runDays,
        strengthSessions: body.strengthSessions,
        focus: body.focus,
      },
    })
    res.json(toPlanWeek(updated))
  })

  return router
}
