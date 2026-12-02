// What a generate would build, read against the plan in force, with nothing written (ADR 0007).
// A new plan stays the way to follow another goal, and this is its preview: `draftEnginePlan` is
// the code the generate itself starts from, so the weeks shown are the weeks written. The plan it
// archives is the one the restore offer brings back, which is the undo.
import { createHash } from 'node:crypto'
import {
  generatedSummary,
  goalSwitchSummary,
  stalePreviewMessage,
} from '../../shared/copy/revision.ts'
import type { EngineInput } from '../../shared/engine/types.ts'
import type { GeneratePreview } from '../../shared/types.ts'
import type { Deps } from '../app.ts'
import { conflict } from '../errors.ts'
import { toPlanWeek } from '../serialize.ts'
import { canonicalJson, compareWeeks } from './planActions.ts'
import { draftEnginePlan, failedChecklist } from './planEngine.ts'
import { headRevisionOf } from './replan.ts'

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
      goal: { select: { name: true } },
      weeks: true,
      sessions: { select: { date: true, activityId: true, original: true, status: true } },
    },
  })
  const head = active === null ? null : await headRevisionOf(prisma, active.id)
  const { goal, draft } = await draftEnginePlan(deps, args)
  const blocked = failedChecklist(draft.checklist)
  const { weeks, unchangedWeeks } = compareWeeks(
    (active?.weeks ?? []).map(toPlanWeek),
    draft.weeks,
    today,
  )
  const summarise =
    active !== null && active.goalId !== goal.id ? goalSwitchSummary : generatedSummary
  return {
    goalId: goal.id,
    goalName: goal.name,
    summary: summarise(goal.name, draft.weeks.length, draft.sessions.length),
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
            runsLinked: active.sessions.filter((s) => s.activityId !== null).length,
            editedWeeks: active.weeks.filter(
              (w) =>
                w.weekStart >= today &&
                (w.targetSource === 'override' || w.targetSource === 'review'),
            ).length,
            editedSessions: active.sessions.filter(
              (s) => s.date >= today && s.original !== null && s.status !== 'completed',
            ).length,
          },
    warnings: draft.warnings,
    blocked: blocked !== null,
    reasons: blocked === null ? [] : [{ code: 'checklist', message: blocked.message }],
    hash: createHash('sha256')
      .update(
        canonicalJson({
          goalId: goal.id,
          replaces: active?.id ?? null,
          head,
          today,
          weeks: draft.weeks,
          sessions: draft.sessions,
        }),
      )
      .digest('hex'),
    today,
  }
}

/**
 * A generate that sends the hash of its preview is refused (409 `stale-preview`, with the new
 * preview) when the plan it would build or the plan it would replace has moved since. Without a
 * hash nothing is checked.
 */
export async function assertGenerateCurrent(
  deps: Deps,
  args: GenerateArgs,
  expectHash: string | undefined,
): Promise<void> {
  if (expectHash === undefined) return
  const preview = await previewGeneratedPlan(deps, args)
  if (preview.hash !== expectHash) {
    throw conflict(stalePreviewMessage(), { code: 'stale-preview', preview })
  }
}
