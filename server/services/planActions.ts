// The one builder of a plan action's preview and commit (phase 3a design 4.2, ADR 0007).
//
// `computeAction` reads and decides, and writes nothing. A preview is that result as information;
// a commit runs that result's write. Because both start from the same call, a preview and its
// commit cannot disagree: the preview of an undo has the diff the undo revision is written with.
// `hash` covers the diff, the newest revision of the plan and the day, so a commit that sends the
// hash back (`expectHash`) is refused with `stale-preview` when new data, another write or
// midnight has changed what it would do; the answer carries the new preview.
//
// Only this module, `adjust.ts` and `replan.ts` write a revision (`recordPlanWrite`). An undo is
// itself a revision, with reason `undo` and no undo of its own. A rest window is a revision too:
// creating, changing and removing one are actions, with a preview and a commit built by the same
// code (`disruptions.ts`). An owner edit of one session (move, swap, shorten, skip, restore) is an
// `adjust` action: its guards are part of the preview and a blocking one refuses the commit.
import { createHash } from 'node:crypto'
import {
  changesSummary,
  rebuildNothingSummary,
  stalePreviewMessage,
} from '../../shared/copy/revision.ts'
import { mondayOf } from '../../shared/dates.ts'
import { diffPlans, isVisibleLine } from '../../shared/engine/diff.ts'
import { plannedMinOf } from '../../shared/engine/limits.ts'
import type { EngineWarning, LoadAppetite, PresetId } from '../../shared/engine/types.ts'
import type {
  AdjustResult,
  DisruptionResult,
  LoadSettingResult,
  MethodChangeResult,
  PlanAction,
  PlanAdjustment,
  PlanDiff,
  PlanGuardView,
  PlanPreview,
  PlanRevisionView,
  PlanSession,
  RaiseResult,
  RebuildFacts,
  RebuildResult,
  RebuildSettings,
  RebuildWeekFigures,
  RebuildWeekRow,
  RunMinutes,
  UndoReason,
  UndoResult,
} from '../../shared/types.ts'
import type { Deps } from '../app.ts'
import type { PlanSession as PlanSessionRow, PlanWeek as PlanWeekRow } from '../db.ts'
import { conflict, HttpError } from '../errors.ts'
import { parsePlanOptions, toPlanSession, toPlanWeek } from '../serialize.ts'
import { applyAdjust, planAdjust, StaleAdjust, type PlannedAdjust } from './adjust.ts'
import {
  isDisruptionAction,
  planWindowAction,
  viewDisruption,
  windowRunner,
  type DisruptionAction,
  type WindowPlanned,
} from './disruptions.ts'
import { failedChecklist, ownedSession, WRITE_TIMEOUT_MS } from './planEngine.ts'
import { raiseAnsweredWithin, raiseWeekOf, saveRaiseAnswer } from './raiseOffer.ts'
import {
  applyReplan,
  computeReplan,
  headRevisionOf,
  planWeekWrites,
  recordPlanWrite,
  StaleWrite,
  type ReplanResult,
} from './replan.ts'
import {
  indexRows,
  optionsRestored,
  planUndo,
  restoreDiff,
  restoreWrites,
  scopeUndo,
  viewRevision,
  type UndoPlan,
} from './revisions.ts'

// ---------------------------------------------------------------------------------------------
// Computing an action
// ---------------------------------------------------------------------------------------------

interface ComputedBase {
  action: PlanAction
  userId: string
  planId: string
  today: string
  /** The newest revision of the plan when the action was computed. */
  headRevisionId: string | null
  summary: string
  diff: PlanDiff
  /** The running time of the next 28 days before and after the diff; null where it is not stated. */
  runMin: RunMinutes | null
  warnings: EngineWarning[]
  /** Why a commit would be refused; empty when it would go through. */
  reasons: UndoReason[]
  /** The guards of an adjust action, the ones that refuse it first; empty for the others. */
  guards: PlanGuardView[]
  hash: string
}
export interface ComputedReplan extends ComputedBase {
  action: { type: 'replan' }
  work: { type: 'replan'; result: ReplanResult }
}
export interface ComputedRebuild extends ComputedBase {
  action: { type: 'rebuild'; settings: RebuildSettings }
  /** No option differs from the plan's: nothing would be written. */
  noop: boolean
  /** The week-by-week reading the preview carries; null on the commit path, which does not show it. */
  rebuild: RebuildFacts | null
  work: { type: 'rebuild'; result: ReplanResult }
}
export interface ComputedUndo extends ComputedBase {
  action: { type: 'undo'; revisionId: string }
  work: { type: 'undo'; plan: UndoPlan }
}
export interface ComputedAdjust extends ComputedBase {
  action: { type: 'adjust'; sessionId: string; adjustment: PlanAdjustment }
  work: { type: 'adjust'; planned: PlannedAdjust }
}
export interface ComputedDisruption extends ComputedBase {
  action: DisruptionAction
  work: { type: 'disruption'; planned: WindowPlanned }
}
export type ComputedAction =
  ComputedReplan | ComputedRebuild | ComputedUndo | ComputedAdjust | ComputedDisruption

/** True when a guard refuses the action. */
const blocks = (guards: readonly PlanGuardView[]): boolean =>
  guards.some((guard) => guard.effect === 'blocks')

/** The JSON of a value with object keys in order, so equal values hash equally. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return item
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  })
}

function previewHash(parts: {
  diff: PlanDiff
  headRevisionId: string | null
  today: string
  /** What else the action is made of: a rebuild's settings (absent keys leave other hashes as they were). */
  settings?: RebuildSettings
}): string {
  return createHash('sha256').update(canonicalJson(parts)).digest('hex')
}

/**
 * Decides an action from the data as it is and writes nothing: no row, no revision, no prediction,
 * no data version. A refusal (an undo with a reason, a draft that fails the checklist) is part of
 * the result, not thrown; a missing plan or revision is.
 */
export async function computeAction(
  deps: Deps,
  args: { userId: string; action: { type: 'replan' }; today: string },
): Promise<ComputedReplan>
export async function computeAction(
  deps: Deps,
  args: {
    userId: string
    action: { type: 'rebuild'; settings: RebuildSettings }
    today: string
    /** False on the commit path: the week table and `fromData` are shown, never hashed or written. */
    withFacts?: boolean
  },
): Promise<ComputedRebuild>
export async function computeAction(
  deps: Deps,
  args: { userId: string; action: { type: 'undo'; revisionId: string }; today: string },
): Promise<ComputedUndo>
export async function computeAction(
  deps: Deps,
  args: {
    userId: string
    action: { type: 'adjust'; sessionId: string; adjustment: PlanAdjustment }
    today: string
  },
): Promise<ComputedAdjust>
export async function computeAction(
  deps: Deps,
  args: { userId: string; action: DisruptionAction; today: string },
): Promise<ComputedDisruption>
export async function computeAction(
  deps: Deps,
  args: { userId: string; action: PlanAction; today: string },
): Promise<ComputedAction>
export async function computeAction(
  deps: Deps,
  args: { userId: string; action: PlanAction; today: string; withFacts?: boolean },
): Promise<ComputedAction> {
  const { userId, today, action } = args
  if (action.type === 'adjust') {
    // 404 for a session that is not the user's. The newest revision is read before the plan
    // around the session, as for a re-plan.
    const { plan: _plan, ...row } = await ownedSession(deps, userId, action.sessionId)
    const headRevisionId = await headRevisionOf(deps.prisma, row.planId)
    const planned = await planAdjust(deps, { userId, row, adjustment: action.adjustment, today })
    const refusal = planned.check.guards.find((guard) => guard.effect === 'blocks')
    return {
      action,
      userId,
      planId: planned.planId,
      today,
      headRevisionId,
      // A refusal says why; an edit that changes nothing says so.
      summary:
        refusal?.message ?? (planned.check.noop ? changesSummary(0, 0) : planned.check.summary),
      diff: planned.diff,
      runMin: null,
      warnings: [],
      reasons: [],
      guards: planned.check.guards,
      hash: previewHash({ diff: planned.diff, headRevisionId, today }),
      work: { type: 'adjust', planned },
    }
  }
  if (action.type === 'replan') {
    // The newest revision is read first (`computeReplan` does): a revision that lands during the
    // compute makes the commit's hash differ, never silently match.
    const result = await computeReplan(deps, { userId, reason: 'owner', today })
    const { headRevisionId } = result
    const blocked = failedChecklist(result.draft.checklist)
    return {
      action,
      userId,
      planId: result.planId,
      today,
      headRevisionId,
      summary: result.summary,
      diff: result.diff,
      runMin: result.runMin,
      warnings: result.draft.warnings,
      reasons: blocked ? [{ code: 'checklist', message: blocked.message }] : [],
      guards: [],
      hash: previewHash({ diff: result.diff, headRevisionId, today }),
      work: { type: 'replan', result },
    }
  }
  if (action.type === 'rebuild') {
    // The newest revision is read first (`computeReplan` does), as for a re-plan. An option that
    // already holds the value asked for is no change; with none, nothing would be written and the
    // preview says so with an empty diff.
    const result = await computeReplan(deps, {
      userId,
      reason: 'rebuild',
      today,
      rebuild: action.settings,
    })
    const noop = result.rebuilt === null || result.rebuilt.length === 0
    const blocked = noop ? null : failedChecklist(result.draft.checklist)
    const diff = noop ? emptyDiff() : result.diff
    return {
      action,
      userId,
      planId: result.planId,
      today,
      headRevisionId: result.headRevisionId,
      summary: noop ? rebuildNothingSummary() : result.summary,
      diff,
      runMin: noop ? null : result.runMin,
      warnings: noop ? [] : result.draft.warnings,
      reasons: blocked ? [{ code: 'checklist', message: blocked.message }] : [],
      guards: [],
      hash: previewHash({
        diff,
        headRevisionId: result.headRevisionId,
        today,
        settings: action.settings,
      }),
      noop,
      rebuild:
        args.withFacts === false ? null : await rebuildFacts(deps, { userId, today, result, noop }),
      work: { type: 'rebuild', result },
    }
  }
  if (isDisruptionAction(action)) {
    const planned = await planWindowAction(deps, { userId, action, today })
    const { result } = planned
    const blocked = failedChecklist(result.draft.checklist)
    return {
      action,
      userId,
      planId: planned.planId,
      today,
      headRevisionId: result.headRevisionId,
      summary: result.summary,
      diff: result.diff,
      runMin: result.runMin,
      warnings: result.draft.warnings,
      reasons: blocked ? [{ code: 'checklist', message: blocked.message }] : [],
      guards: [],
      hash: previewHash({ diff: result.diff, headRevisionId: result.headRevisionId, today }),
      work: { type: 'disruption', planned },
    }
  }
  const plan = await planUndo(deps, { userId, revisionId: action.revisionId, today })
  const headRevisionId = await headRevisionOf(deps.prisma, plan.planId)
  return {
    action,
    userId,
    planId: plan.planId,
    today,
    headRevisionId,
    summary: plan.summary,
    diff: plan.diff,
    runMin: null,
    warnings: plan.warnings,
    reasons: plan.reasons,
    guards: [],
    hash: previewHash({ diff: plan.diff, headRevisionId, today }),
    work: { type: 'undo', plan },
  }
}

/** The diff of a write that changes nothing. */
const emptyDiff = (): PlanDiff =>
  diffPlans({
    sessions: { created: [], deleted: [], updated: [] },
    weeks: { created: [], deleted: [], updated: [] },
  })

type WeekLike = {
  weekStart: string
  phase: string
  isRecovery: boolean
  targetRunMin: number
  longRunMin: number
  runDays: number
  qualitySessions: number
  strengthSessions: number
  flags: string[]
}

const figuresOf = (week: WeekLike): RebuildWeekFigures => ({
  phase: week.phase,
  isRecovery: week.isRecovery,
  targetRunMin: plannedMinOf(week),
  longRunMin: week.longRunMin,
  runDays: week.runDays,
  qualitySessions: week.qualitySessions,
  strengthSessions: week.strengthSessions,
  strengthBlock: week.flags.includes('strength-block'),
})

/**
 * The weeks from the current one whose figures differ between two plans, a side null for a week the
 * plan does not have; the others are only counted. Shared by the rebuild preview and the preview of
 * a new plan, so that both read a week the same way.
 */
export function compareWeeks(
  before: readonly WeekLike[],
  after: readonly WeekLike[],
  today: string,
): { weeks: RebuildWeekRow[]; unchangedWeeks: number } {
  const monday = mondayOf(today)
  const figures = (list: readonly WeekLike[]) =>
    new Map(
      list
        .filter((week) => week.weekStart >= monday)
        .map((week) => [week.weekStart, figuresOf(week)] as const),
    )
  const was = figures(before)
  const now = figures(after)
  const weeks: RebuildWeekRow[] = []
  let unchangedWeeks = 0
  for (const weekStart of [...new Set([...was.keys(), ...now.keys()])].sort()) {
    const a = was.get(weekStart) ?? null
    const b = now.get(weekStart) ?? null
    if (JSON.stringify(a) === JSON.stringify(b)) unchangedWeeks += 1
    else weeks.push({ weekStart, before: a, after: b })
  }
  return { weeks, unchangedWeeks }
}

/**
 * The week-by-week reading of a rebuild: the weeks from the current one whose figures differ before
 * and after (the others only counted), which options differ from the plan's, and how much an update
 * from the latest data alone would change, so that the effect of the options reads apart from the
 * effect of runs since the last update. Reads only. A rebuild with no option to change has no weeks.
 */
async function rebuildFacts(
  deps: Deps,
  args: { userId: string; today: string; result: ReplanResult; noop: boolean },
): Promise<RebuildFacts> {
  const { result, today } = args
  if (args.noop) {
    return {
      changed: [],
      noop: true,
      weeks: [],
      unchangedWeeks: 0,
      releasedTargets: [],
      fromData: null,
    }
  }
  const rows = await deps.prisma.planWeek.findMany({ where: { planId: result.planId } })
  const { weeks, unchangedWeeks } = compareWeeks(rows.map(toPlanWeek), result.draft.weeks, today)
  // The weeks whose target the runner set (or a review did) and that the write takes back as the
  // plan's own, because a rule sets the week's figure under the new settings: the same pairing as
  // the write (`planWeekWrites`), so what is listed is what is written.
  const releasedTargets = planWeekWrites(rows, {
    today,
    weeks: result.draft.weeks,
    limits: result.targetLimits,
  })
    .updated.filter(
      ({ before, data }) =>
        (before.targetSource === 'override' || before.targetSource === 'review') &&
        data.targetSource !== before.targetSource,
    )
    .map(({ before, data }) => ({
      weekStart: before.weekStart,
      askedMin: before.targetRunMin,
      nowMin: data.targetRunMin,
    }))
  // The same re-plan with no option changed: the part of the diff that the data alone writes.
  const plain = await computeReplan(deps, { userId: args.userId, reason: 'owner', today })
  return {
    changed: result.rebuilt ?? [],
    noop: false,
    weeks,
    unchangedWeeks,
    releasedTargets,
    fromData: {
      sessions: plain.diff.sessions.filter(isVisibleLine).length,
      weeks: plain.diff.weeks.length,
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------------------------

export function toPreview(computed: ComputedAction): PlanPreview {
  return {
    ...('rebuild' in computed && computed.rebuild !== null ? { rebuild: computed.rebuild } : {}),
    action: computed.action,
    diff: computed.diff,
    runMin: computed.runMin,
    summary: computed.summary,
    warnings: computed.warnings,
    blocked: computed.reasons.length > 0 || blocks(computed.guards),
    guards: computed.guards,
    reasons: computed.reasons,
    hash: computed.hash,
    today: computed.today,
  }
}

/** What an action would do, as information. Writes nothing. */
export async function previewAction(
  deps: Deps,
  args: { userId: string; action: PlanAction; today: string },
): Promise<PlanPreview> {
  return toPreview(await computeAction(deps, args))
}

// ---------------------------------------------------------------------------------------------
// Commit
// ---------------------------------------------------------------------------------------------

function stalePreview(computed: ComputedAction): HttpError {
  return conflict(stalePreviewMessage(), { code: 'stale-preview', preview: toPreview(computed) })
}

/** A commit that sends the hash of its preview is refused when the action now computes differently. */
function assertCurrent(computed: ComputedAction, expectHash: string | undefined): void {
  if (expectHash !== undefined && expectHash !== computed.hash) throw stalePreview(computed)
}

/** Re-plans the active plan on request. 409 `stale-preview` when `expectHash` no longer matches. */
export async function commitReplan(
  deps: Deps,
  args: { userId: string; today: string; tz: string; expectHash?: string },
): Promise<PlanRevisionView> {
  const computed = await computeAction(deps, {
    userId: args.userId,
    action: { type: 'replan' },
    today: args.today,
  })
  assertCurrent(computed, args.expectHash)
  // A draft that fails the checklist is refused (422) by `applyReplan`, with nothing written.
  let written: PlanRevisionView
  try {
    written = await applyReplan(deps, computed.work.result, { checkHead: true })
  } catch (error) {
    if (!(error instanceof StaleWrite)) throw error
    throw stalePreview(
      await computeAction(deps, {
        userId: args.userId,
        action: computed.action,
        today: args.today,
      }),
    )
  }
  return viewRevision(deps, {
    userId: args.userId,
    revisionId: written.id,
    today: args.today,
    tz: args.tz,
  })
}

/**
 * Changes the load setting of the active plan and draws the weeks ahead again with it, as one
 * revision whose undo puts the old position back (task L4b). The newest revision is read first and
 * the write refuses (`StaleWrite`) when another has landed since; the change is then decided once
 * more, and a second collision is a 409. A plan that already holds the position writes nothing and
 * answers with no revision. 404 without an active plan, 422 with the checklist when the plan the
 * setting gives does not pass it (nothing is written).
 */
export async function commitLoadSetting(
  deps: Deps,
  args: { userId: string; loadAppetite: LoadAppetite; today: string; tz: string },
): Promise<LoadSettingResult> {
  const { userId, loadAppetite, today, tz } = args
  const plan = await deps.prisma.plan.findFirst({
    where: { userId, status: 'active' },
    orderBy: { createdAt: 'desc' },
    select: { options: true },
  })
  // Absent options read as steady, so a plan that stores none already holds Steady.
  if (plan !== null && (parsePlanOptions(plan.options).loadAppetite ?? 'steady') === loadAppetite) {
    return { loadAppetite, revision: null }
  }
  for (let attempt = 1; ; attempt += 1) {
    const result = await computeReplan(deps, { userId, reason: 'owner', today, loadAppetite })
    try {
      const written = await applyReplan(deps, result, { checkHead: true })
      return {
        loadAppetite,
        revision: await viewRevision(deps, { userId, revisionId: written.id, today, tz }),
      }
    } catch (error) {
      if (!(error instanceof StaleWrite)) throw error
      if (attempt >= 2) throw conflict(stalePreviewMessage())
    }
  }
}

/**
 * Changes the method preset of the active plan (decision 8 of the methods proposal): the weeks
 * after the current one are drawn again with the shape that applies, the current week keeps the
 * shape it was drawn under, and the revision (reason `method-change`) records the old preset for an
 * undo. The same collision rules as the load setting: the newest revision is read first, the write
 * refuses (`StaleWrite`) when another has landed since, the change is decided once more, and a
 * second collision is a 409. A plan that already holds the preset writes nothing and answers with no
 * revision. A preset the goal or the runner's state reads as the plan's own shape is stored as
 * asked and served with its reason (`PlanWithSessions.method`). 404 without an active plan, 422
 * with the checklist when the plan the change gives does not pass it (nothing is written).
 */
export async function commitMethod(
  deps: Deps,
  args: { userId: string; method: PresetId; today: string; tz: string },
): Promise<MethodChangeResult> {
  const { userId, method, today, tz } = args
  const plan = await deps.prisma.plan.findFirst({
    where: { userId, status: 'active' },
    orderBy: { createdAt: 'desc' },
    select: { options: true },
  })
  // Absent options read as the plan's own shape, so a plan that stores none already holds it.
  if (plan !== null && (parsePlanOptions(plan.options).method ?? 'default') === method) {
    return { method, revision: null }
  }
  for (let attempt = 1; ; attempt += 1) {
    const result = await computeReplan(deps, { userId, reason: 'method-change', today, method })
    try {
      const written = await applyReplan(deps, result, { checkHead: true })
      return {
        method,
        revision: await viewRevision(deps, { userId, revisionId: written.id, today, tz }),
      }
    } catch (error) {
      if (!(error instanceof StaleWrite)) throw error
      if (attempt >= 2) throw conflict(stalePreviewMessage())
    }
  }
}

/**
 * Rebuilds the weeks from today with new settings, for the same goal, as one revision (reason
 * `rebuild`) whose undo puts every option it changed back (ADR 0007, addendum 2026-12-02). The
 * preview is `computeAction` with `{ type: 'rebuild', settings }`; this commits the same result.
 * 409 `stale-preview` (with the new preview) when `expectHash` no longer matches or another revision
 * lands while it is written; 422 with the checklist when the plan the settings give does not pass it
 * (nothing is written). With no option differing from the plan's nothing is written and the answer
 * has no revision. Past weeks, the revision log, the position in the strength block and in the
 * recovery cycle, the weekly decisions and the rest windows are the stored plan's, as in any re-plan.
 */
export async function commitRebuild(
  deps: Deps,
  args: {
    userId: string
    settings: RebuildSettings
    today: string
    tz: string
    expectHash?: string
  },
): Promise<RebuildResult> {
  const { userId, today, tz } = args
  const action = { type: 'rebuild', settings: args.settings } as const
  // The week table and `fromData` are for the preview; the hash does not cover them, so the commit
  // skips the second re-plan that `fromData` costs.
  const computed = await computeAction(deps, { userId, action, today, withFacts: false })
  if (args.expectHash !== undefined && args.expectHash !== computed.hash) {
    // the refusal carries the new preview, which the sheet swaps in, so it is read in full
    throw stalePreview(await computeAction(deps, { userId, action, today }))
  }
  if (computed.noop) return { revision: null }
  try {
    const written = await applyReplan(deps, computed.work.result, { checkHead: true })
    return { revision: await viewRevision(deps, { userId, revisionId: written.id, today, tz }) }
  } catch (error) {
    if (!(error instanceof StaleWrite)) throw error
    throw stalePreview(await computeAction(deps, { userId, action, today }))
  }
}

/**
 * The runner's yes to the offer to raise the plan to match recent weeks [rule E7]: a re-plan with
 * the level a new plan would read from those weeks, under every limit of an ordinary one (one
 * revision, reason `raise-to-match`, with an undo). `weekStart` is the finished week the offer was
 * made on and `raisedMin` the figure it showed. The write is refused with a 409 when the offer no
 * longer stands (the condition no longer holds, the week is not the last finished one, the runner
 * already answered for it) or the raised figure moved since it was shown; nothing is written then.
 * A collision with another revision is decided once more, and a second one is a 409.
 */
export async function commitRaise(
  deps: Deps,
  args: {
    userId: string
    weekStart: string
    fromWeek: string
    currentMin: number
    raisedMin: number
    today: string
    tz: string
  },
): Promise<RaiseResult> {
  const { userId, weekStart, today, tz } = args
  if (weekStart !== raiseWeekOf(today) || (await raiseAnsweredWithin(deps, { userId, today }))) {
    throw conflict(stalePreviewMessage())
  }
  for (let attempt = 1; ; attempt += 1) {
    const result = await computeReplan(deps, {
      userId,
      reason: 'raise-to-match',
      today,
      raise: true,
    })
    const raise = result.raise
    // The yes writes what the offer showed: the same week, its figure now and the raised one.
    if (
      raise === null ||
      !raise.check.met ||
      raise.rise === null ||
      raise.rise.weekStart !== args.fromWeek ||
      raise.rise.fromMin !== args.currentMin ||
      raise.rise.toMin !== args.raisedMin
    ) {
      throw conflict(stalePreviewMessage())
    }
    try {
      const written = await applyReplan(deps, result, { checkHead: true })
      await saveRaiseAnswer(deps, { userId, weekStart, answer: 'raised', today })
      return { revision: await viewRevision(deps, { userId, revisionId: written.id, today, tz }) }
    } catch (error) {
      if (!(error instanceof StaleWrite)) throw error
      if (attempt >= 2) throw conflict(stalePreviewMessage())
    }
  }
}

/**
 * Creates, changes or removes a rest window: the window row, the past sessions it skips and the
 * re-plan it causes are one transaction and one revision with `disruptionId`. 409 `stale-preview`
 * when `expectHash` no longer matches or the plan or the window moved while it was written; 422
 * with the checklist when the plan the window leaves does not pass it; nothing is written then.
 */
export async function commitDisruption(
  deps: Deps,
  args: {
    userId: string
    action: DisruptionAction
    today: string
    tz: string
    expectHash?: string
  },
): Promise<DisruptionResult> {
  const { userId, action, today, tz } = args
  const computed = await computeAction(deps, { userId, action, today })
  assertCurrent(computed, args.expectHash)
  const { planned } = computed.work
  let written: PlanRevisionView
  try {
    written = await applyReplan(deps, planned.result, {
      window: windowRunner(planned.step),
      checkHead: true,
    })
  } catch (error) {
    if (!(error instanceof StaleWrite)) throw error
    throw stalePreview(await computeAction(deps, { userId, action, today }))
  }
  const revision = await viewRevision(deps, { userId, revisionId: written.id, today, tz })
  const disruption = await viewDisruption(deps, {
    userId,
    id: revision.disruptionId!,
    today,
  })
  return { disruption, revision }
}

/** The answer of the adjust route: the preview's guards and diff, and the session and revision. */
function adjustResult(
  computed: ComputedAdjust,
  written: { revision: PlanRevisionView | null; session: PlanSession },
): AdjustResult {
  return {
    allowed: !blocks(computed.guards),
    guards: computed.guards,
    diff: computed.diff,
    session: written.session,
    revision: written.revision,
    hash: computed.hash,
  }
}

/**
 * What an owner edit of one session would do (`dryRun`), from the code that commits it: the guards,
 * the diff and the session as it would stand. A refusal is information (`allowed: false`), not an
 * error. Writes nothing.
 */
export async function previewAdjust(
  deps: Deps,
  args: { userId: string; sessionId: string; adjustment: PlanAdjustment; today: string },
): Promise<AdjustResult> {
  const computed = await computeAction(deps, {
    userId: args.userId,
    action: { type: 'adjust', sessionId: args.sessionId, adjustment: args.adjustment },
    today: args.today,
  })
  return adjustResult(computed, { revision: null, session: computed.work.planned.after })
}

/**
 * Applies an owner edit of one session and records it as a revision with a diff and an undo
 * payload. 409 with `details.guards` and the first guard's message when a guard refuses it; 409
 * `stale-preview` when `expectHash` no longer matches or the session changed meanwhile. An edit
 * that changes nothing writes nothing and answers with `revision: null`.
 */
export async function commitAdjust(
  deps: Deps,
  args: {
    userId: string
    sessionId: string
    adjustment: PlanAdjustment
    today: string
    tz: string
    expectHash?: string
  },
): Promise<AdjustResult> {
  const { userId, today, tz } = args
  const action = { type: 'adjust', sessionId: args.sessionId, adjustment: args.adjustment } as const
  const computed = await computeAction(deps, { userId, action, today })
  assertCurrent(computed, args.expectHash)
  const { planned } = computed.work
  const refusal = computed.guards.find((guard) => guard.effect === 'blocks')
  if (refusal) throw conflict(refusal.message, { guards: computed.guards })
  if (planned.writes.length === 0) {
    return adjustResult(computed, { revision: null, session: planned.after })
  }
  let written: Awaited<ReturnType<typeof applyAdjust>>
  try {
    written = await applyAdjust(
      deps,
      planned,
      (diff) => canonicalJson(diff) === canonicalJson(computed.diff),
    )
  } catch (error) {
    if (!(error instanceof StaleAdjust)) throw error
    throw stalePreview(await computeAction(deps, { userId, action, today }))
  }
  const revision = await viewRevision(deps, {
    userId,
    revisionId: written.revision.id,
    today,
    tz,
  })
  return adjustResult(computed, { revision, session: toPlanSession(written.session) })
}

/** The rows an undo found changed while it was being written; the caller answers `stale-preview`. */
class StaleUndo extends Error {}

/**
 * Writes an undo in one transaction. The rows are read again inside it and the restore is decided
 * again: if a row was edited meanwhile, or the diff is no longer the one that was previewed,
 * nothing is written. Returns the id of the `undo` revision.
 */
async function applyUndo(
  deps: Deps,
  plan: UndoPlan,
  args: { today: string; diff: PlanDiff },
): Promise<string> {
  const { restore, target, planId, userId } = plan
  if (restore === null) throw new Error('An undo that is refused has nothing to apply.')
  return deps.prisma.$transaction(
    async (tx) => {
      const windowIds = [
        ...restore.payload.disruptions.created,
        ...restore.payload.disruptions.updated,
      ]
      const [sessionRows, weekRows, windowRows, planRow] = await Promise.all([
        tx.planSession.findMany({ where: { planId } }),
        tx.planWeek.findMany({ where: { planId } }),
        windowIds.length === 0
          ? Promise.resolve([])
          : tx.disruption.findMany({ where: { id: { in: windowIds.map((w) => w.id) }, userId } }),
        tx.plan.findUniqueOrThrow({
          where: { id: planId },
          select: { options: true, paramsVersion: true },
        }),
      ])
      const scoped = scopeUndo(
        restore.payload,
        indexRows(sessionRows, weekRows, windowRows, new Map([[planId, planRow.options]])),
        { today: args.today, diff: null, planId },
      )
      if (scoped.rows.some((row) => row.standing !== 'as-left')) throw new StaleUndo()
      const writes = restoreWrites({ sessions: sessionRows, weeks: weekRows }, scoped.payload)
      if (canonicalJson(restoreDiff(writes)) !== canonicalJson(args.diff)) throw new StaleUndo()

      // Sessions: delete what the revision created, put back the columns it changed, then recreate
      // what it deleted, with the same id and `externalId`. Weeks the same way.
      const sessions = writes.sessions
      if (sessions.deleted.length > 0) {
        await tx.planSession.deleteMany({
          where: { id: { in: sessions.deleted.map((r) => r.id) }, plan: { userId } },
        })
      }
      const sessionsUpdated: Array<{ before: PlanSessionRow; after: PlanSessionRow }> = []
      for (const { before, data } of sessions.updated) {
        sessionsUpdated.push({
          before,
          after: await tx.planSession.update({
            where: { id: before.id, plan: { userId } },
            data,
          }),
        })
      }
      // A run linked to a session that came back may have been deleted since; the link is dropped
      // then, as unlinking does, rather than failing the whole undo on the foreign key.
      const linked = sessions.created.flatMap((row) =>
        row.activityId === null ? [] : [row.activityId],
      )
      const live = new Set(
        linked.length === 0
          ? []
          : (
              await tx.activity.findMany({ where: { id: { in: linked } }, select: { id: true } })
            ).map((activity) => activity.id),
      )
      const sessionsCreated =
        sessions.created.length === 0
          ? []
          : await tx.planSession.createManyAndReturn({
              data: sessions.created.map((row) =>
                row.activityId === null || live.has(row.activityId)
                  ? row
                  : {
                      ...row,
                      activityId: null,
                      linkSource: null,
                      execution: null,
                      status:
                        row.status === 'completed' || row.status === 'partial'
                          ? 'planned'
                          : row.status,
                    },
              ),
            })

      const weeks = writes.weeks
      if (weeks.deleted.length > 0) {
        await tx.planWeek.deleteMany({
          where: { id: { in: weeks.deleted.map((r) => r.id) }, plan: { userId } },
        })
      }
      const weeksUpdated: Array<{ before: PlanWeekRow; after: PlanWeekRow }> = []
      for (const { before, data } of weeks.updated) {
        weeksUpdated.push({
          before,
          after: await tx.planWeek.update({
            where: { id: before.id, plan: { userId } },
            data,
          }),
        })
      }
      const weeksCreated =
        weeks.created.length === 0
          ? []
          : await tx.planWeek.createManyAndReturn({ data: weeks.created })

      // Windows: the one the revision created is withdrawn, the columns it changed come back.
      for (const { id, data } of writes.windows) {
        await tx.disruption.updateMany({ where: { id, userId }, data })
      }

      // The load setting and the method preset go back with the rows, from the options as they stand
      // in this transaction.
      await tx.plan.update({
        where: { id: planId, userId },
        data: {
          ...restore.plan,
          ...(scoped.payload.setting === undefined
            ? {}
            : {
                options: optionsRestored(planRow.options, scoped.payload.setting),
              }),
        },
      })
      const diff = diffPlans({
        sessions: { created: sessionsCreated, deleted: sessions.deleted, updated: sessionsUpdated },
        weeks: { created: weeksCreated, deleted: weeks.deleted, updated: weeksUpdated },
      })
      const revision = await recordPlanWrite(tx, {
        planId,
        userId,
        today: args.today,
        reason: 'undo',
        summary: plan.summary,
        changes: [],
        diff,
        undo: null,
        undoOf: target.id,
        disruptionId: target.disruptionId,
        drawn: { version: restore.plan.paramsVersion, before: planRow.paramsVersion },
      })
      // The runner chose to undo this revision from a surface that showed it, so it counts as seen.
      const now = new Date()
      await tx.planRevision.update({
        where: { id: target.id, plan: { userId } },
        data: { undoneAt: now, undoneById: revision.id, seenAt: target.seenAt ?? now },
      })
      return revision.id
    },
    { timeout: WRITE_TIMEOUT_MS },
  )
}

/**
 * Undoes a revision. 409 with `details.reasons` for a structural reason (the first reason is the
 * message), 409 `stale-preview` when `expectHash` no longer matches or a row changed meanwhile,
 * 422 with the checklist when the restored plan does not pass it. Nothing is written on a refusal.
 */
export async function commitUndo(
  deps: Deps,
  args: { userId: string; revisionId: string; today: string; tz: string; expectHash?: string },
): Promise<UndoResult> {
  const { userId, revisionId, today, tz } = args
  const action = { type: 'undo', revisionId } as const
  const computed = await computeAction(deps, { userId, action, today })
  assertCurrent(computed, args.expectHash)
  const { plan } = computed.work
  if (plan.restore === null) {
    const first = plan.reasons[0]!
    if (plan.reasons.every((reason) => reason.code === 'checklist')) {
      throw new HttpError(422, 'validation', first.message, { checklist: plan.checklist })
    }
    throw conflict(first.message, { reasons: plan.reasons })
  }
  let undoRevisionId: string
  try {
    undoRevisionId = await applyUndo(deps, plan, { today, diff: computed.diff })
  } catch (error) {
    if (!(error instanceof StaleUndo)) throw error
    throw stalePreview(await computeAction(deps, { userId, action, today }))
  }
  const [revision, target] = await Promise.all([
    viewRevision(deps, { userId, revisionId: undoRevisionId, today, tz }),
    viewRevision(deps, { userId, revisionId, today, tz }),
  ])
  return { revision, target }
}
