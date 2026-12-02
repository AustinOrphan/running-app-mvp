import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  CYCLE_CHOICES,
  cycleChoiceLabel,
  cycleFieldLabel,
  cycleHintLines,
  type CycleChoice,
} from '../../shared/copy/pageCopy.ts'
import { planShapeHold, planShapeRows } from '../../shared/copy/method.ts'
import {
  rebuildChange,
  rebuildFromDataLine,
  rebuildReleasedLine,
  rebuildSessionsText,
  rebuildStrengthText,
  rebuildText,
  rebuildUnchangedLine,
} from '../../shared/copy/rebuild.ts'
import { offlineLine, stalePreviewLine } from '../../shared/copy/windowView.ts'
import { distanceClassOf } from '../../shared/engine/goal.ts'
import type { LoadAppetite, PresetId } from '../../shared/engine/types.ts'
import type {
  PlanPhase,
  PlanPreview,
  PlanRevisionView,
  PlanWithSessions,
  RebuildFacts,
  RebuildSettings,
  RebuildWeekFigures,
  RebuildWeekRow,
} from '../../shared/types.ts'
import { formatWeekMinutes } from '../../shared/copy/quantity.ts'
import { NO_VALUE } from '../../shared/units.ts'
import { ApiError } from '../api/client.ts'
import { useGoals } from '../api/goals.ts'
import {
  commitFailure,
  planPreviewKey,
  rebuildAction,
  useMarkRevisionsSeen,
  usePlanPreview,
  usePlanRevisions,
  useRebuildPlan,
} from '../api/plan.ts'
import { useProfile } from '../api/profile.ts'
import { useSettings } from '../api/settings.ts'
import { Button } from './Button.tsx'
import { formatShortDate, phaseLabel } from './format.ts'
import { LoadField } from './LoadField.tsx'
import { PlanShapeField } from './PlanShapeField.tsx'
import { Segmented } from './Segmented.tsx'
import { ScrollTable } from './ScrollTable.tsx'
import { Sheet } from './Sheet.tsx'
import { Skeleton } from './Skeleton.tsx'
import { PreviewPanel } from './disruption/PreviewPanel.tsx'
import { newWarnings } from './disruption/previewFigures.ts'
import { RevisionDiff } from './revisions/RevisionDiff.tsx'
import styles from './RebuildSheet.module.css'

export interface RebuildSheetProps {
  /** The plan to rebuild: every setting starts from what it holds. */
  plan: PlanWithSessions
  /** Closes this sheet and opens the one that builds a new plan, which keeps this one. */
  onStartNew: () => void
  /** Called when the sheet closes: Cancel, Done, Escape, or Done after the plan was rebuilt. */
  onClose: () => void
}

type Strength = '0' | '1' | '2'

const STRENGTH_OPTIONS: Array<{ value: Strength; label: string }> = [
  { value: '0', label: '0' },
  { value: '1', label: '1' },
  { value: '2', label: '2' },
]

const CYCLE_OPTIONS: Array<{ value: CycleChoice; label: string }> = CYCLE_CHOICES.map((choice) => ({
  value: choice,
  label: cycleChoiceLabel(choice),
}))

const POLARIZED_OPTIONS: Array<{ value: 'off' | 'on'; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'on', label: 'On' },
]

/** The strength sessions a week the plan reads now, as the radio value; 2 when the plan states none. */
function strengthOf(plan: PlanWithSessions): Strength {
  const n = plan.strengthSessionsInUse ?? plan.strengthSessions
  return n === 0 || n === 1 || n === 2 ? (String(n) as Strength) : '2'
}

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

/** The weeks a rebuild changes, with each figure as it was and as it becomes. */
function WeeksTable({
  rows,
  unchanged,
  diffEmpty,
}: {
  rows: readonly RebuildWeekRow[]
  unchanged: number
  /** The settings change no session either: the weeks do not move and nor do the sessions in them. */
  diffEmpty: boolean
}) {
  const rest = rebuildUnchangedLine(unchanged)
  return (
    <div className={styles.weeks}>
      <p className={styles.subheading}>{rebuildText('rebuild.weeks.heading')}</p>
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

/**
 * "Rebuild from today": the same goal, new settings, the weeks from today drawn again on the plan
 * in force (ADR 0007, addendum 2026-12-02). Every setting starts from what the plan holds. "Preview"
 * asks the server what the settings would change before anything is written, week by week, with the
 * share that comes from new runs and not from the settings; "Apply to my plan" commits that
 * preview with its hash. A plan that moved in between answers with a newer preview, which replaces
 * the one on screen and says so. The result shows the revision with its undo. A new plan, which
 * starts over, is one quiet step away and keeps this plan.
 */
export function RebuildSheet({ plan, onStartNew, onClose }: RebuildSheetProps) {
  const queryClient = useQueryClient()
  const settings = useSettings()
  const profile = useProfile()
  const goals = useGoals()
  const rebuild = useRebuildPlan()
  const markSeen = useMarkRevisionsSeen()
  const units = settings.data?.units ?? 'km'

  const [cycle, setCycle] = useState<CycleChoice>(plan.recoveryCycle ?? 'auto')
  const [strength, setStrength] = useState<Strength>(strengthOf(plan))
  const [load, setLoad] = useState<LoadAppetite>(plan.load?.requested ?? 'steady')
  const [method, setMethod] = useState<PresetId>(plan.method?.requested ?? 'default')
  const [polarized, setPolarized] = useState<'off' | 'on'>(
    plan.tidModel === 'polarized' ? 'on' : 'off',
  )
  // The settings the preview was asked for; null while the runner is still choosing them.
  const [asked, setAsked] = useState<RebuildSettings | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [done, setDone] = useState<PlanRevisionView | 'nothing' | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const preview = usePlanPreview(asked === null ? null : rebuildAction(asked))
  // Once the revision is written its undo state is read from the list, so an undo made here shows
  // as done and the button does not offer it a second time.
  const revisions = usePlanRevisions({ enabled: done !== null && done !== 'nothing' })

  const goal = goals.data?.find((g) => g.id === plan.goalId)
  const distanceClass = goal?.distanceM != null ? distanceClassOf(goal.distanceM) : null
  const shortGoal = distanceClass === '5k' || distanceClass === '10k'
  // A shape that is not for the goal's distance is shown disabled, and a pick of it reads as the
  // plan's own shape, which is what the form shows and sends.
  const shapeRows = planShapeRows(distanceClass, profile.data?.availability ?? null)
  const resolveShape = (choice: PresetId): PresetId =>
    shapeRows.find((row) => row.value === choice)?.disabled === true ? 'default' : choice
  const shape = resolveShape(method)
  const held = planShapeHold(plan.method, plan.load)

  // Only what differs from the plan goes to the server: nothing differing means nothing to preview.
  const changes: RebuildSettings = {
    ...(cycle === (plan.recoveryCycle ?? 'auto') ? {} : { recoveryCycle: cycle }),
    ...(strength === strengthOf(plan) ? {} : { strengthSessions: Number(strength) as 0 | 1 | 2 }),
    ...(load === (plan.load?.requested ?? 'steady') ? {} : { loadAppetite: load }),
    ...(shape === resolveShape(plan.method?.requested ?? 'default') ? {} : { method: shape }),
    ...(shortGoal && polarized !== (plan.tidModel === 'polarized' ? 'on' : 'off')
      ? { tidModel: polarized === 'on' ? ('polarized' as const) : ('pyramidal' as const) }
      : {}),
  }
  const differs = Object.keys(changes).length > 0

  // The result's heading takes focus when the buttons that were focused go, so a screen reader
  // starts at what was done and the keyboard stays inside the dialog.
  useEffect(() => {
    if (done !== null) heading.current?.focus()
  }, [done])

  // The same when the settings step gives way to the preview or to its error: the Preview button
  // that held focus is gone. Only the step change moves focus, not a newer preview in place.
  const stepShown = asked !== null && (preview.data !== undefined || preview.isError)
  useEffect(() => {
    if (stepShown) heading.current?.focus()
  }, [stepShown])

  function apply(made: PlanPreview) {
    if (asked === null || made.blocked || made.rebuild?.noop === true) return
    setFailure(null)
    rebuild.mutate(
      { settings: asked, expectHash: made.hash },
      {
        onSuccess: ({ revision }) => {
          setDone(revision ?? 'nothing')
          // A revision the request wrote is seen at write; only one still unseen is stamped.
          if (revision !== null && revision.seenAt === null) markSeen([revision.id])
        },
        onError: (error) => {
          const outcome = commitFailure(error)
          if (outcome.kind === 'stale') {
            queryClient.setQueryData(planPreviewKey(rebuildAction(asked)), outcome.preview)
            setNotice(stalePreviewLine(units))
          } else if (outcome.kind === 'offline') {
            setFailure(offlineLine(units))
          } else {
            setFailure(outcome.message)
          }
        },
      },
    )
  }

  let body
  let footer
  if (done !== null) {
    body =
      done === 'nothing' ? (
        <div role="status">
          <h3 ref={heading} tabIndex={-1} className={styles.stepHeading}>
            {rebuildText('rebuild.done.nothing')}
          </h3>
        </div>
      ) : (
        <>
          <div role="status">
            <h3 ref={heading} tabIndex={-1} className={styles.stepHeading}>
              {rebuildText('rebuild.done.heading')}
            </h3>
          </div>
          <RevisionDiff
            revision={revisions.data?.find((revision) => revision.id === done.id) ?? done}
            units={units}
            isNew={false}
          />
        </>
      )
    footer = (
      <Button variant="primary" onClick={onClose}>
        {rebuildText('rebuild.done')}
      </Button>
    )
  } else if (asked === null) {
    body = (
      <>
        <p className={styles.text}>{rebuildText('rebuild.intro.draws')}</p>
        <p className={styles.text}>{rebuildText('rebuild.intro.keeps')}</p>
        <Segmented<CycleChoice>
          label={cycleFieldLabel()}
          hint={cycleHintLines(cycle)}
          options={CYCLE_OPTIONS}
          value={cycle}
          onChange={setCycle}
        />
        <Segmented<Strength>
          label={rebuildText('rebuild.field.strength')}
          hint={rebuildText('rebuild.field.strength-hint')}
          options={STRENGTH_OPTIONS}
          value={strength}
          onChange={setStrength}
        />
        <LoadField value={load} onChange={setLoad} />
        <PlanShapeField rows={shapeRows} value={shape} onChange={setMethod} held={held} />
        {shortGoal ? (
          <Segmented<'off' | 'on'>
            label={rebuildText('rebuild.field.polarized')}
            hint={rebuildText('rebuild.field.polarized-hint')}
            options={POLARIZED_OPTIONS}
            value={polarized}
            onChange={setPolarized}
          />
        ) : null}
        <div className={styles.newPlan}>
          <p className={styles.muted}>{rebuildText('rebuild.new-plan.note')}</p>
          <Button variant="quiet" onClick={onStartNew}>
            {rebuildText('rebuild.new-plan.link')}
          </Button>
        </div>
      </>
    )
    footer = (
      <>
        <Button variant="quiet" onClick={onClose}>
          {rebuildText('rebuild.cancel')}
        </Button>
        <Button
          variant="primary"
          disabled={!differs}
          onClick={() => {
            setNotice(null)
            setFailure(null)
            setAsked(changes)
          }}
        >
          {rebuildText('rebuild.preview')}
        </Button>
      </>
    )
  } else if (preview.data !== undefined) {
    const made = preview.data
    const facts = made.rebuild
    const noop = facts?.noop === true
    const fromData = noop || facts === undefined ? null : rebuildFromDataLine(facts.fromData)
    const releasedLine = (released: RebuildFacts['releasedTargets'][number]) =>
      rebuildReleasedLine(
        released,
        facts?.weeks.find((row) => row.weekStart === released.weekStart)?.after?.isRecovery ===
          true,
      )
    // Settings that are stored but move no week and no session: the diff is empty too.
    const storedOnly = facts !== undefined && facts.weeks.length === 0 && made.diff.empty
    const stepHeading = (
      <div role="status">
        <h3 ref={heading} tabIndex={-1} className={styles.stepHeading}>
          {rebuildText('rebuild.preview.heading')}
        </h3>
      </div>
    )
    body = noop ? (
      <>
        {stepHeading}
        <p className={styles.text}>{rebuildText('rebuild.noop')}</p>
      </>
    ) : (
      <>
        {stepHeading}
        <PreviewPanel
          preview={made}
          units={units}
          notice={notice}
          lead={[made.summary]}
          facts={fromData === null ? [] : [fromData]}
          notes={(facts?.releasedTargets ?? []).map(releasedLine)}
          warnings={newWarnings(made.warnings, plan.warnings)}
        >
          {facts === undefined ? null : (
            <WeeksTable
              rows={facts.weeks}
              unchanged={facts.unchangedWeeks}
              diffEmpty={made.diff.empty}
            />
          )}
        </PreviewPanel>
        {failure !== null ? (
          <p role="alert" className={styles.errorText}>
            {failure}
          </p>
        ) : null}
      </>
    )
    footer = (
      <>
        <Button
          variant="quiet"
          disabled={rebuild.isPending}
          onClick={() => {
            setAsked(null)
            setNotice(null)
          }}
        >
          {rebuildText('rebuild.change-settings')}
        </Button>
        {noop ? (
          <Button variant="primary" onClick={onClose}>
            {rebuildText('rebuild.done')}
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={made.blocked}
            loading={rebuild.isPending}
            onClick={() => {
              apply(made)
            }}
          >
            {rebuildText(storedOnly ? 'rebuild.apply-stored' : 'rebuild.apply')}
          </Button>
        )}
      </>
    )
  } else if (preview.isError) {
    const offline = preview.error instanceof ApiError && preview.error.status === 0
    body = (
      <>
        <div role="status">
          <h3 ref={heading} tabIndex={-1} className={styles.stepHeading}>
            {rebuildText('rebuild.error.heading')}
          </h3>
        </div>
        <p role="alert" className={styles.errorText}>
          {offline ? offlineLine(units) : rebuildText('rebuild.load-error')}
        </p>
      </>
    )
    footer = (
      <>
        <Button
          variant="quiet"
          onClick={() => {
            setAsked(null)
          }}
        >
          {rebuildText('rebuild.change-settings')}
        </Button>
        <Button variant="primary" onClick={onClose}>
          {rebuildText('rebuild.done')}
        </Button>
      </>
    )
  } else {
    body = (
      <div role="status">
        <p className={styles.text}>{rebuildText('rebuild.checking')}</p>
        <Skeleton lines={3} />
      </div>
    )
    footer = (
      <Button variant="quiet" onClick={onClose}>
        {rebuildText('rebuild.cancel')}
      </Button>
    )
  }

  return (
    <Sheet
      open
      onClose={onClose}
      busy={rebuild.isPending}
      title={rebuildText('rebuild.title')}
      footer={footer}
    >
      <div className={styles.body}>{body}</div>
    </Sheet>
  )
}
