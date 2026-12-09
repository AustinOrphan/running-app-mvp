import {
  rebuildChange,
  rebuildSessionsText,
  rebuildStrengthText,
  rebuildText,
  rebuildUnchangedLine,
} from '../../shared/copy/rebuild.ts'
import { formatWeekMinutes } from '../../shared/copy/quantity.ts'
import type { PlanPhase, RebuildWeekFigures, RebuildWeekRow } from '../../shared/types.ts'
import { NO_VALUE } from '../../shared/units.ts'
import { formatShortDate, phaseLabel } from './format.ts'
import { ScrollTable } from './ScrollTable.tsx'
import styles from './RebuildWeeksTable.module.css'

/** "4.5 h", or a dash for a week the plan does not have on that side. */
function hoursText(min: number | undefined): string {
  return min === undefined ? NO_VALUE : formatWeekMinutes(min)
}

function longRunText(min: number | undefined): string {
  return min === undefined || min <= 0 ? NO_VALUE : `${String(min)} min`
}

/** The phases the Plan page names by their own word; a build week with no recovery mark is "Loading". */
const OWN_WORD_PHASES: readonly string[] = [
  'restart',
  'base1',
  'base2',
  'base',
  'endurance',
  'specific',
  'peak',
  'taper',
  'race',
]

/** A week's type as the Plan page names it: Recovery, then the phase's own word, else Loading. */
function kindText(figures: RebuildWeekFigures | undefined): string {
  if (figures === undefined) return NO_VALUE
  if (figures.isRecovery) return rebuildText('rebuild.weeks.recovery')
  return OWN_WORD_PHASES.includes(figures.phase)
    ? phaseLabel(figures.phase as PlanPhase)
    : rebuildText('rebuild.weeks.loading')
}

function sessionsText(figures: RebuildWeekFigures | undefined): string {
  return figures === undefined
    ? NO_VALUE
    : rebuildSessionsText(figures.runDays, figures.qualitySessions)
}

function strengthText(figures: RebuildWeekFigures | undefined): string {
  return figures === undefined
    ? NO_VALUE
    : rebuildStrengthText(figures.strengthSessions, figures.strengthBlock)
}

/** One cell: the figure before and after as "from to to", the one figure when it does not move. */
function cell(
  row: RebuildWeekRow,
  read: (figures: RebuildWeekFigures | undefined) => string,
): string {
  return rebuildChange(read(row.before ?? undefined), read(row.after ?? undefined))
}

/**
 * The weeks a rebuild or a new plan changes, with each figure as it was and as it becomes. It is
 * shared by the Rebuild from today sheet and the new-plan form, so both show a week the same way;
 * it imports no sheet, so the plan page can load it without the lazy chunks.
 */
export function RebuildWeeksTable({
  rows,
  unchanged,
  diffEmpty,
  heading = rebuildText('rebuild.weeks.heading'),
}: {
  rows: readonly RebuildWeekRow[]
  unchanged: number
  /** The settings change no session either: the weeks do not move and nor do the sessions in them. */
  diffEmpty: boolean
  heading?: string
}) {
  const rest = rebuildUnchangedLine(unchanged)
  return (
    <div className={styles.weeks}>
      <p className={styles.subheading}>{heading}</p>
      {rows.length === 0 ? (
        <p className={styles.text}>
          {rebuildText(diffEmpty ? 'rebuild.weeks.stored' : 'rebuild.weeks.none')}
        </p>
      ) : (
        <ScrollTable label={rebuildText('rebuild.weeks.table')}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{rebuildText('rebuild.weeks.col-week')}</th>
                <th scope="col">{rebuildText('rebuild.weeks.col-running')}</th>
                <th scope="col">{rebuildText('rebuild.weeks.col-long')}</th>
                <th scope="col">{rebuildText('rebuild.weeks.col-sessions')}</th>
                <th scope="col">{rebuildText('rebuild.weeks.col-kind')}</th>
                <th scope="col">{rebuildText('rebuild.weeks.col-strength')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.weekStart}>
                  <th scope="row">{formatShortDate(row.weekStart)}</th>
                  <td>{cell(row, (f) => hoursText(f?.targetRunMin))}</td>
                  <td>{cell(row, (f) => longRunText(f?.longRunMin))}</td>
                  <td>{cell(row, sessionsText)}</td>
                  <td>{cell(row, kindText)}</td>
                  <td>{cell(row, strengthText)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollTable>
      )}
      {rest === null ? null : <p className={styles.muted}>{rest}</p>}
    </div>
  )
}
