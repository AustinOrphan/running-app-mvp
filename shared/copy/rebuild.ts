// The words of the "Rebuild from today" sheet on the Plan page (ADR 0007, addendum 2026-12-02): the
// settings, the week-by-week preview and its result. What a rebuild stores (the revision summary and
// its reason label) is worded by `revision.ts`; everything here is worded when the sheet is shown.
// It says what stays before it says what changes, and a target is a sketch: no "behind" or "missed".
//
// Ids are `rebuild.<name>`; every template is spread into `TEMPLATES`, so the copy-lint test renders
// each one in both unit systems.
import { plural } from './quantity.ts'
import { render, tpl, type Template } from './template.ts'

export const REBUILD_TEMPLATES = {
  'rebuild.title': tpl('Rebuild from today', {}, { shape: 'label' }),
  'rebuild.intro.draws': tpl(
    'A rebuild draws the weeks from today again with the settings below. Nothing is written until you apply it.',
  ),
  'rebuild.intro.keeps': tpl(
    'Past weeks, your history, the place in the strength block and the recovery count stay as they are.',
  ),
  'rebuild.preview': tpl('Preview', {}, { shape: 'label' }),
  'rebuild.change-settings': tpl('Change settings', {}, { shape: 'label' }),
  'rebuild.apply': tpl('Apply to my plan', {}, { shape: 'label' }),
  'rebuild.cancel': tpl('Cancel', {}, { shape: 'label' }),
  'rebuild.done': tpl('Done', {}, { shape: 'label' }),
  'rebuild.checking': tpl('Checking what would change.'),
  'rebuild.load-error': tpl('The preview could not be loaded. Close this and try again.'),

  // The fields it shares with the new-plan form, so both say the same thing.
  'rebuild.field.strength': tpl('Strength sessions a week', {}, { shape: 'label' }),
  'rebuild.field.strength-hint': tpl(
    'Two during the strength block, then one to maintain; never on a key run day.',
  ),
  'rebuild.field.polarized': tpl('Polarized specific phase', {}, { shape: 'label' }),
  'rebuild.field.polarized-hint': tpl(
    'For 5 to 10 km goals: harder hard days and easier easy days in the final weeks. Off unless wanted.',
  ),

  // The preview.
  'rebuild.weeks.heading': tpl('Weeks that change', {}, { shape: 'label' }),
  'rebuild.weeks.table': tpl('Weeks that change with these settings', {}, { shape: 'label' }),
  'rebuild.weeks.col-week': tpl('Week of', {}, { shape: 'label' }),
  'rebuild.weeks.col-running': tpl('Running', {}, { shape: 'label' }),
  'rebuild.weeks.col-long': tpl('Long run', {}, { shape: 'label' }),
  'rebuild.weeks.col-kind': tpl('Week type', {}, { shape: 'label' }),
  'rebuild.weeks.col-strength': tpl('Strength', {}, { shape: 'label' }),
  'rebuild.weeks.col-sessions': tpl('Runs', {}, { shape: 'label' }),
  'rebuild.weeks.loading': tpl('Loading', {}, { shape: 'label' }),
  'rebuild.weeks.recovery': tpl('Recovery', {}, { shape: 'label' }),
  'rebuild.weeks.sessions': tpl(
    '{runs}, {quality} quality',
    { runs: 'text', quality: 'count' },
    { shape: 'label' },
  ),
  'rebuild.weeks.strength-block': tpl('{n} in the block', { n: 'count' }, { shape: 'label' }),
  'rebuild.weeks.change': tpl('{from} to {to}', { from: 'text', to: 'text' }, { shape: 'label' }),
  'rebuild.weeks.unchanged-one': tpl('One other week stays as it is.'),
  'rebuild.weeks.unchanged-many': tpl('{n} other weeks stay as they are.', { n: 'count' }),
  'rebuild.weeks.none': tpl('No week changes its figures. Only the sessions inside weeks move.'),
  'rebuild.weeks.stored': tpl(
    'These settings are stored but change no week or session. Later updates draw the plan with them.',
  ),
  'rebuild.apply-stored': tpl('Save the settings', {}, { shape: 'label' }),
  'rebuild.preview.heading': tpl('What these settings change', {}, { shape: 'label' }),
  'rebuild.error.heading': tpl('The preview did not load', {}, { shape: 'label' }),

  'rebuild.released': tpl(
    'The target of {asked} you set for the week of {date} is not kept: a recovery week now falls there, at {now}. Undo gives it back.',
    { asked: 'weekMinutes', date: 'date', now: 'weekMinutes' },
  ),
  'rebuild.released-set': tpl(
    'The target of {asked} you set for the week of {date} is not kept: the new settings set that week at {now}. Undo gives it back.',
    { asked: 'weekMinutes', date: 'date', now: 'weekMinutes' },
  ),
  'rebuild.from-data': tpl(
    'Updating from your latest runs alone would change {part}; the rest of this comes from your settings.',
    { part: 'text' },
  ),
  'rebuild.from-data.none': tpl(
    'No change here comes from new runs; all of it comes from your settings.',
  ),
  'rebuild.noop': tpl('This plan already has these settings, so there is nothing to apply.'),

  // The result.
  'rebuild.done.heading': tpl('Plan rebuilt from today', {}, { shape: 'label' }),
  'rebuild.done.nothing': tpl('Nothing was changed.'),

  // The way out to a new plan, kept low-key under the settings.
  'rebuild.new-plan.link': tpl('Start a new plan', {}, { shape: 'label' }),
  'rebuild.new-plan.note': tpl(
    'A new plan starts over, including the strength block and the recovery count. The current plan is kept and can be brought back from Goals.',
  ),
  'rebuild.new-plan.title': tpl('Start a new plan', {}, { shape: 'label' }),
} satisfies Record<string, Template>

type Id = keyof typeof REBUILD_TEMPLATES
type NoSlotId = {
  [K in Id]: [keyof (typeof REBUILD_TEMPLATES)[K]['slots']] extends [never] ? K : never
}[Id]

/** A label or sentence of the sheet that has no figure in it. */
export function rebuildText(id: NoSlotId): string {
  return render(REBUILD_TEMPLATES[id] as Template, {}, 'km')
}

/** "4.5 h to 5.0 h" for a figure that moves, the figure alone when it does not. */
export function rebuildChange(from: string, to: string): string {
  return from === to ? to : render(REBUILD_TEMPLATES['rebuild.weeks.change'], { from, to }, 'km')
}

/** How many other weeks keep their figures; null when there are none to count. */
export function rebuildUnchangedLine(count: number): string | null {
  if (count <= 0) return null
  return count === 1
    ? rebuildText('rebuild.weeks.unchanged-one')
    : render(
        REBUILD_TEMPLATES['rebuild.weeks.unchanged-many'],
        { n: { kind: 'count', n: count } },
        'km',
      )
}

/**
 * What share of the diff an update from the latest runs alone would write, or null when the
 * preview did not work it out. Sessions and weeks are counted as the server counts them.
 */
export function rebuildFromDataLine(
  fromData: { sessions: number; weeks: number } | null,
): string | null {
  if (fromData === null) return null
  if (fromData.sessions === 0 && fromData.weeks === 0) return rebuildText('rebuild.from-data.none')
  const part =
    fromData.sessions > 0 && fromData.weeks > 0
      ? `${plural(fromData.sessions, 'session')} in ${plural(fromData.weeks, 'week')}`
      : fromData.sessions > 0
        ? plural(fromData.sessions, 'session')
        : plural(fromData.weeks, 'week')
  return render(REBUILD_TEMPLATES['rebuild.from-data'], { part }, 'km')
}

/** "4 runs, 1 quality": a week's run days and quality sessions. */
export function rebuildSessionsText(runDays: number, quality: number): string {
  return render(
    REBUILD_TEMPLATES['rebuild.weeks.sessions'],
    { runs: plural(runDays, 'run'), quality: { kind: 'count', n: quality } },
    'km',
  )
}

/** The strength sessions of a week, with "in the block" when the week is in the strength block. */
export function rebuildStrengthText(sessions: number, inBlock: boolean): string {
  return inBlock
    ? render(
        REBUILD_TEMPLATES['rebuild.weeks.strength-block'],
        { n: { kind: 'count', n: sessions } },
        'km',
      )
    : String(sessions)
}

/**
 * The sentence for a target of the runner's that the new settings take back; `recovery` is whether
 * the week is a recovery week under the new settings, else the settings set its figure some other way.
 */
export function rebuildReleasedLine(
  released: { weekStart: string; askedMin: number; nowMin: number },
  recovery: boolean,
): string {
  return render(
    REBUILD_TEMPLATES[recovery ? 'rebuild.released' : 'rebuild.released-set'],
    {
      asked: { kind: 'minutes', min: released.askedMin },
      date: { kind: 'date', iso: released.weekStart },
      now: { kind: 'minutes', min: released.nowMin },
    },
    'km',
  )
}
