// The words of the new-plan form on the Plan page (ADR 0007, addendum 2026-12-02): the preview step
// before a plan is generated, the line that says what the new plan replaces, and the toast after it
// is built. A new plan is the way to follow another goal, and for the same goal the low-key start
// over; the plan it replaces is kept and comes back with Undo. It says what stays before it says
// what is not carried over, and a target is a sketch: no "behind" or "missed".
//
// Ids are `new-plan.<name>`; every template is spread into `TEMPLATES`, so the copy-lint test
// renders each one in both unit systems.
import { plural } from './quantity.ts'
import { render, tpl, type Template } from './template.ts'

export const NEW_PLAN_TEMPLATES = {
  'new-plan.preview': tpl('Preview', {}, { shape: 'label' }),
  'new-plan.generate': tpl('Generate plan', {}, { shape: 'label' }),
  'new-plan.change': tpl('Change settings', {}, { shape: 'label' }),
  'new-plan.checking': tpl('Checking what the new plan would be.'),
  'new-plan.preview-heading': tpl('What this plan changes', {}, { shape: 'label' }),
  'new-plan.preview-error': tpl('The preview could not be loaded. Try again in a moment.'),
  'new-plan.weeks-heading': tpl('The new plan, week by week', {}, { shape: 'label' }),

  // What the new plan replaces. The first line says whether anything is replaced at all.
  'new-plan.replaces.none': tpl('This is the first plan, so nothing is replaced.'),
  'new-plan.replaces.same': tpl(
    'This replaces the current plan for {goal} ({weeks}) with a new one for the same goal.',
    { goal: 'text', weeks: 'text' },
  ),
  'new-plan.replaces.other': tpl(
    'This replaces the current plan for {goal} ({weeks}) with one for another goal.',
    { goal: 'text', weeks: 'text' },
  ),
  'new-plan.replaces.kept': tpl('The current plan is kept, and Undo or Goals brings it back.'),
  'new-plan.replaces.kept-blocked': tpl(
    'The current plan is kept as archived, but it cannot be brought back. {reason}',
    { reason: 'text' },
    // the reason is a finished sentence of its own (`restoreBlockText`)
    { shape: 'label' },
  ),
  'new-plan.replaces.runs': tpl('Runs already linked to the current plan stay with it: {n}.', {
    n: 'count',
  }),
  'new-plan.replaces.edits': tpl('Not carried over: {edits}.', { edits: 'text' }),

  // The result.
  'new-plan.built': tpl('New plan built', {}, { shape: 'label' }),
  'new-plan.built-undo': tpl(
    'New plan built. The old plan can also be brought back later from Goals.',
    {},
    { shape: 'label' },
  ),
  'new-plan.undo': tpl('Undo', {}, { shape: 'label' }),
  'new-plan.restored': tpl('Previous plan restored', {}, { shape: 'label' }),
  'new-plan.restore-failed': tpl(
    'The previous plan could not be brought back from here. Goals lists it if it can still be restored.',
  ),
} satisfies Record<string, Template>

type Id = keyof typeof NEW_PLAN_TEMPLATES
type NoSlotId = {
  [K in Id]: [keyof (typeof NEW_PLAN_TEMPLATES)[K]['slots']] extends [never] ? K : never
}[Id]

/** A label or sentence of the form that has no figure in it. */
export function newPlanText(id: NoSlotId): string {
  return render(NEW_PLAN_TEMPLATES[id] as Template, {}, 'km')
}

/** What a generate replaces, as the figures the preview carries. */
export interface NewPlanReplaces {
  goalName: string
  sameGoal: boolean
  weeks: number
  restorable: boolean
  restoreReason: string | null
  runsLinked: number
  editedWeeks: number
  editedSessions: number
}

/**
 * The sentences of the "replaces" part of the preview: what is replaced and kept, the runs that stay
 * with the old plan, and the edits that are not carried over. A runner with no plan gets the one
 * line that says nothing is replaced.
 */
export function newPlanReplacesLines(replaces: NewPlanReplaces | null): string[] {
  if (replaces === null) return [newPlanText('new-plan.replaces.none')]
  const lines = [
    render(
      NEW_PLAN_TEMPLATES[replaces.sameGoal ? 'new-plan.replaces.same' : 'new-plan.replaces.other'],
      { goal: replaces.goalName, weeks: plural(replaces.weeks, 'week') },
      'km',
    ),
    replaces.restorable
      ? newPlanText('new-plan.replaces.kept')
      : render(
          NEW_PLAN_TEMPLATES['new-plan.replaces.kept-blocked'],
          { reason: replaces.restoreReason ?? '' },
          'km',
        ),
  ]
  if (replaces.runsLinked > 0) {
    lines.push(
      render(
        NEW_PLAN_TEMPLATES['new-plan.replaces.runs'],
        { n: { kind: 'count', n: replaces.runsLinked } },
        'km',
      ),
    )
  }
  const edits = [
    replaces.editedWeeks > 0 ? `${plural(replaces.editedWeeks, 'edited week')}` : null,
    replaces.editedSessions > 0 ? `${plural(replaces.editedSessions, 'edited session')}` : null,
  ].filter((part): part is string => part !== null)
  if (edits.length > 0) {
    lines.push(
      render(NEW_PLAN_TEMPLATES['new-plan.replaces.edits'], { edits: edits.join(' and ') }, 'km'),
    )
  }
  return lines
}
