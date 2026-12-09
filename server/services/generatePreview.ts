// What a generate would build, read against the plan in force, with nothing written (ADR 0007).
// A new plan stays the way to follow another goal, and this is its preview: `draftEnginePlan` is
// the code the generate itself starts from, so the weeks shown are the weeks written. The plan it
// archives is the one the restore offer brings back, which is the undo.
import { restoreBlockText } from '../../shared/copy/goals.ts'
import { generatedSummary, stalePreviewMessage } from '../../shared/copy/revision.ts'
import { mondayOf } from '../../shared/dates.ts'
import { trimQuality } from '../../shared/engine/adapt.ts'
import type { EngineInput, SessionSpec } from '../../shared/engine/types.ts'
import type { GeneratePreview, PlanWithSessions } from '../../shared/types.ts'
import type { Deps } from '../app.ts'
import { conflict } from '../errors.ts'
import { toPlanWeek } from '../serialize.ts'
import { compareWeeks } from './planActions.ts'
import {
  draftEnginePlan,
  failedChecklist,
  generateEnginePlan,
  generateHash,
  StaleGenerate,
} from './planEngine.ts'
import { restoreBlock } from './planSwitch.ts'
import { headRevisionOf } from './replan.ts'

/**
 * A session the weekly decision trimmed (`trimmed`) and the runner has not touched since: it still
 * stands on the trim's own date, kind, status and length, which `trimQuality` recomputes from the
 * stored `original`. The trim is not a runner's edit; a move, swap, shortening or skip after it
 * leaves the row trimmed but changes one of those, so it counts.
 */
function isUntouchedTrim(row: {
  date: string
  kind: string
  durationMin: number
  status: string
  trimmed: boolean
  original: string | null
}): boolean {
  if (!row.trimmed || row.original === null || row.status !== 'downgraded') return false
  const original = JSON.parse(row.original) as SessionSpec
  return (
    row.date === original.date &&
    row.kind === original.kind &&
    row.durationMin === trimQuality(original, '').durationMin
  )
}

interface GenerateArgs {
  userId: string
  goalId: string
  today: string
  options?: EngineInput['options']
}

/**
 * The preview of a generate for `goalId` with `options`. The same refusals as the generate itself
 * (a goal that is not planable is a 400 or 404); a draft that fails the checklist is information
 * (`blocked`, `reasons`), as for any other preview.
 */
export async function previewGeneratedPlan(
  deps: Deps,
  args: GenerateArgs,
): Promise<GeneratePreview> {
  const { prisma } = deps
  const { userId, today } = args
  // The plan in force and its newest revision are read before the draft, so a revision that lands
  // during the compute makes the hash of a commit differ, never silently match.
  const active = await prisma.plan.findFirst({
    where: { userId, status: 'active' },
    orderBy: { createdAt: 'desc' },
    include: {
      goal: { select: { name: true, status: true, targetDate: true } },
      weeks: true,
      sessions: {
        select: {
          date: true,
          kind: true,
          durationMin: true,
          activityId: true,
          original: true,
          status: true,
          trimmed: true,
        },
      },
    },
  })
  const head = active === null ? null : await headRevisionOf(prisma, active.id)
  const { goal, options, draft } = await draftEnginePlan(deps, args)
  const blocked = failedChecklist(draft.checklist)
  const { weeks, unchangedWeeks } = compareWeeks(
    (active?.weeks ?? []).map(toPlanWeek),
    draft.weeks,
    today,
  )
  // `POST /generate` records reason `generate` for any goal (only Make active writes `goal-switch`),
  // so the preview shows the summary the revision will carry.
  const monday = mondayOf(today)
  // Whether the plan this archives could be restored, by the rule the restore itself applies.
  const block = active === null ? null : restoreBlock(active, active.goal, today)
  return {
    goalId: goal.id,
    goalName: goal.name,
    summary: generatedSummary(goal.name, draft.weeks.length, draft.sessions.length),
    weeks,
    unchangedWeeks,
    replaces:
      active === null
        ? null
        : {
            planId: active.id,
            goalName: active.goal.name,
            sameGoal: active.goalId === goal.id,
            weeks: active.weeks.length,
            restorable: block === null,
            restoreReason: block === null ? null : restoreBlockText(block),
            runsLinked: active.sessions.filter((s) => s.activityId !== null).length,
            editedWeeks: active.weeks.filter(
              (w) =>
                w.weekStart >= monday &&
                (w.targetSource === 'override' || w.targetSource === 'review'),
            ).length,
            editedSessions: active.sessions.filter(
              (s) =>
                s.date >= today &&
                s.original !== null &&
                s.status !== 'completed' &&
                !isUntouchedTrim(s),
            ).length,
          },
    warnings: draft.warnings,
    blocked: blocked !== null,
    reasons: blocked === null ? [] : [{ code: 'checklist', message: blocked.message }],
    hash: generateHash({ goal, replaces: active?.id ?? null, head, today, options, draft }),
    today,
  }
}

/**
 * A generate. One that sends the hash of its preview writes the draft it compared and is refused
 * (409 `stale-preview`, with the new preview) when the plan it would build or the plan it would
 * replace has moved since, also inside the write. Without a hash nothing is checked.
 */
export async function generateConfirmed(
  deps: Deps,
  args: GenerateArgs,
  expectHash: string | undefined,
): Promise<PlanWithSessions> {
  try {
    return await generateEnginePlan(deps, { ...args, expectHash })
  } catch (error) {
    if (!(error instanceof StaleGenerate)) throw error
    throw conflict(stalePreviewMessage(), {
      code: 'stale-preview',
      preview: await previewGeneratedPlan(deps, args),
    })
  }
}
