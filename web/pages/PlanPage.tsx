import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type RefObject,
  type SyntheticEvent,
} from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { hasRacePlan, useRacePlan } from '../api/race.ts'
import { usePhoneCopy } from '../components/today/phoneCopy.ts'
import { planRaceContextText, raceOpenText } from '../../shared/copy/racePlan.ts'
import { ApiError, fieldErrors } from '../api/client.ts'
import { ruleTarget, type WhyTarget } from '../api/explain.ts'
import { useDisruptions } from '../api/disruptions.ts'
import { useGoals } from '../api/goals.ts'
import { ErrorState } from '../components/ErrorState.tsx'
import { combineQueries, useLoadView } from '../components/loadView.ts'
import { useProfile } from '../api/profile.ts'
import { useQueryClient } from '@tanstack/react-query'
import {
  commitFailure,
  fetchArchivedPlans,
  useGeneratePlan,
  useGeneratePreview,
  useMarkRevisionsSeen,
  usePlan,
  usePlanRevisions,
  useRestorePlan,
  useUpdatePlanWeek,
  type GeneratePlanRequest,
  type PlanWeekPatch,
} from '../api/plan.ts'
import { useSettings } from '../api/settings.ts'
import { useRunnerToday, useToday } from '../api/today.ts'
import { useWeeks } from '../api/weeks.ts'
import { useWristStatus, weekZipHref } from '../api/wrist.ts'
import type { GeneratePreview, PlanRevisionView } from '../../shared/types.ts'
import { Button } from '../components/Button.tsx'
import { useOnline } from '../components/useOnline.ts'
import { EmptyPreview, EmptyState } from '../components/EmptyState.tsx'
import { FirstActionLine, firstActionTitle } from '../components/FirstAction.tsx'
import { PlanNotice } from '../components/PlanNotice.tsx'
import { usePlanNotice } from '../api/planNotice.ts'
import { Field, Input, Select, Textarea } from '../components/Field.tsx'
import { LoadField } from '../components/LoadField.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { PlanShapeField } from '../components/PlanShapeField.tsx'
import { RebuildWeeksTable } from '../components/RebuildWeeksTable.tsx'
import { Segmented } from '../components/Segmented.tsx'
import { SeasonStrip } from '../components/SeasonStrip.tsx'
import { SessionSheet, sessionSummary } from '../components/SessionSheet.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { Skeleton } from '../components/Skeleton.tsx'
import { useToast } from '../components/Toast.tsx'
import { WhyDrawer } from '../components/WhyDrawer.tsx'
import { WristChip } from '../components/WristStatus.tsx'
import { WristStrip, weekHasRuns } from '../components/WristStrip.tsx'
import { DisruptionBanners } from '../components/disruption/DisruptionBanner.tsx'
import {
  LoadSettingSheet,
  NotFullSheet,
  PlanShapeSheet,
  RebuildSheet,
  ReplanSheet,
} from '../components/lazySheets.tsx'
import {
  formatLongDate,
  formatShortDate,
  formatWeekday,
  weekPhaseLabel,
} from '../components/format.ts'
import { UndoControl } from '../components/revisions/UndoControl.tsx'
import { planStripSentence, planStripText } from '../../shared/copy/planStrip.ts'
import { addDays, formatWeekdayName, isoDateInZone, mondayOf } from '../../shared/dates.ts'
import { isVisibleLine } from '../../shared/engine/diff.ts'
import { weekClimbLabel, weekClimbNone } from '../../shared/copy/season.ts'
import { actualRange, planSpan } from '../components/season.ts'
import { RevisionDiff } from '../components/revisions/RevisionDiff.tsx'
import { estimateAboutText } from '../../shared/copy/distanceEstimate.ts'
import {
  CYCLE_CHOICES,
  cycleChoiceLabel,
  cycleFieldLabel,
  cycleHintLines,
  planSettingsLabel,
  thisWeekLabel,
  weekRanOfText,
  weekRanText,
  type CycleChoice,
} from '../../shared/copy/pageCopy.ts'
import {
  loadChangeLabel,
  loadPanelText,
  loadPanelTitle,
  loadTradeoff,
} from '../../shared/copy/load.ts'
import {
  planShapeChangeLabel,
  planShapeChangeName,
  planShapeHold,
  planShapePanelText,
  planShapePanelTitle,
  planShapeRows,
  planShapeWhyLabel,
  planShapeWhyRules,
} from '../../shared/copy/method.ts'
import { overshootNote, plannedBaselineLine } from '../../shared/copy/overshoot.ts'
import { newPlanReplacesLines, newPlanText } from '../../shared/copy/newPlan.ts'
import { rebuildText } from '../../shared/copy/rebuild.ts'
import { offlineLine, stalePreviewLine } from '../../shared/copy/windowView.ts'
import { newMarker } from '../../shared/copy/revisionView.ts'
import { sessionStatusLabel } from '../../shared/copy/sessionStatus.ts'
import { fileRefusalSentence, weekLinkLabel } from '../../shared/copy/workouts.ts'
import { distanceClassOf } from '../../shared/engine/goal.ts'
import { BUILD_PHASES, isCutbackIndex } from '../../shared/domain/plan.ts'
import { shownTargetMin } from '../../shared/domain/plannedWeek.ts'
import { formatClimb, minutesToHours1, NO_VALUE } from '../../shared/units.ts'
import { groupWarnings, localiseEngineText } from '../components/engineText.ts'
import type { PersistentHold } from '../../shared/engine/holds.ts'
import type { LoadPosition } from '../../shared/engine/loadSetting.ts'
import type { MethodPosition } from '../../shared/engine/methods.ts'
import type {
  EngineWarning,
  LoadAppetite,
  PresetId,
  RecoveryCycle,
} from '../../shared/engine/types.ts'
import type {
  DisruptionView,
  Goal,
  PlanPhase,
  PlanSessionView,
  PlanWeek,
  PlanWeekView,
  PlanWithSessions,
  Units,
  WristItem,
} from '../../shared/types.ts'
import styles from './PlanPage.module.css'

/** Chip intensity: one hue that builds with the phase. Taper and race have no level. */
export function phaseLevel(phase: PlanPhase): number | null {
  if (phase === 'base') return 1
  if (phase === 'build') return 3
  const position = BUILD_PHASES.indexOf(phase)
  return position === -1 ? null : position + 1
}

export function PhaseChip({ phase, flags }: { phase: PlanPhase; flags?: readonly string[] }) {
  const level = phaseLevel(phase)
  const style = level === null ? undefined : ({ '--phase-level': level } as CSSProperties)
  return (
    <span
      className={level === null ? `${styles.chip} ${styles.chipDashed}` : styles.chip}
      style={style}
      data-phase={phase}
      data-dashed={level === null ? 'true' : undefined}
    >
      {weekPhaseLabel({ phase, flags })}
    </span>
  )
}

const NBSP = ' '

/** Number and unit stay on one line in a narrow table cell. */
function hours(min: number): string {
  return `${minutesToHours1(min)}${NBSP}h`
}

/** A race week has no long run (0 minutes); show a dash rather than "0 min". */
function longRunText(min: number): string {
  return min > 0 ? `${String(min)}${NBSP}min` : '—'
}

/** Goals a plan can be built for: not finished and not dropped. */
function planGoals(goals: Goal[]): Goal[] {
  return goals.filter((g) => g.status === 'target' || g.status === 'considering')
}

const STRENGTH_OPTIONS: Array<{ value: '0' | '1' | '2'; label: string }> = [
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

interface GenerateFormProps {
  goals: Goal[]
  initialGoalId?: string
  /** The load position to start from: the one the plan being replaced was set to. */
  initialLoad?: LoadAppetite | undefined
  /** The recovery cycle to start from: the one the plan being replaced holds, when it holds one. */
  initialCycle?: RecoveryCycle | null | undefined
  /** The plan shape to start from: the one the plan being replaced was generated with. */
  initialMethod?: PresetId | undefined
  /** The strength sessions a week to start from: the one the plan being replaced reads now. */
  initialStrength?: number | null | undefined
  /** The persistent hold the server reports for the runner, read from the plan being replaced. */
  held?: PersistentHold | null | undefined
  onDone?: () => void
}

function GenerateForm({
  goals,
  initialGoalId,
  initialLoad,
  initialCycle,
  initialMethod,
  initialStrength,
  held = null,
  onDone,
}: GenerateFormProps) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const generate = useGeneratePlan()
  const previewPlan = useGeneratePreview()
  const restore = useRestorePlan()
  const profile = useProfile()
  const units = useSettings().data?.units ?? 'mi'
  const preferred =
    goals.find((g) => g.id === initialGoalId) ?? goals.find((g) => g.isActive) ?? goals[0]
  const [goalId, setGoalId] = useState(preferred?.id ?? '')
  // Only a cycle the runner picked is sent; `auto` leaves the option out so the plan decides it.
  const [cycle, setCycle] = useState<CycleChoice>(initialCycle ?? 'auto')
  const [strength, setStrength] = useState<'0' | '1' | '2'>(
    initialStrength === 0 || initialStrength === 1 || initialStrength === 2
      ? (String(initialStrength) as '0' | '1' | '2')
      : '2',
  )
  const [load, setLoad] = useState<LoadAppetite>(initialLoad ?? 'steady')
  // The plan shape the runner picked; the one shown and sent is read from it below.
  const [method, setMethod] = useState<PresetId>(initialMethod ?? 'default')
  const [polarized, setPolarized] = useState<'off' | 'on'>('off')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  // The preview step: what the settings above would build and replace, and the request it was
  // made for. Null while the runner is still choosing; a generate sends the preview's hash.
  const [shown, setShown] = useState<{
    made: GeneratePreview
    request: GeneratePlanRequest
  } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const chosen = goals.find((g) => g.id === goalId)
  // The polarized model is offered for 5 to 10 km goals only.
  const distanceClass = chosen?.distanceM != null ? distanceClassOf(chosen.distanceM) : null
  const shortGoal = distanceClass === '5k' || distanceClass === '10k'
  // A shape that is not for the goal's distance is shown disabled, and a pick of it reads as the
  // plan's own shape, which is what the form shows and sends.
  const shapeRows = planShapeRows(distanceClass, profile.data?.availability ?? null)
  const shape =
    shapeRows.find((row) => row.value === method)?.disabled === true ? 'default' : method

  function submit(event: FormEvent) {
    event.preventDefault()
    const request: GeneratePlanRequest = {
      goalId,
      options: {
        ...(cycle === 'auto' ? {} : { recoveryCycle: cycle }),
        strengthSessions: Number(strength) as 0 | 1 | 2,
        loadAppetite: load,
        ...(shape === 'default' ? {} : { method: shape }),
        ...(shortGoal && polarized === 'on' ? { tidModel: 'polarized' as const } : {}),
      },
    }
    setErrors({})
    setFormError(null)
    setNotice(null)

    previewPlan.mutate(request, {
      onSuccess: (made) => {
        setShown({ made, request })
      },
      onError: (err) => {
        const fromServer = fieldErrors(err)
        setErrors(fromServer)
        if (!('goalId' in fromServer)) {
          setFormError(
            err instanceof ApiError && err.status === 0 ? offlineLine(units) : err.message,
          )
        }
      },
    })
  }

  // The preview's heading takes focus when the Preview button that held it goes.
  // It takes focus again when a newer preview is swapped in (`swaps`), and the form's first field
  // when "Change settings" brings the form back (`backs`), so the keyboard never lands on nothing.
  const stepShown = shown !== null
  const [swaps, setSwaps] = useState(0)
  const [backs, setBacks] = useState(0)
  const formRef = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (stepShown) heading.current?.focus()
  }, [stepShown, swaps])
  useEffect(() => {
    if (backs > 0) formRef.current?.querySelector<HTMLElement>('select, input, button')?.focus()
  }, [backs])

  /** Undo of a generate: the plan it replaced comes back through the restore of the archive. */
  function undo(planId: string) {
    restore.mutateAsync(planId).then(
      (result) => {
        toast.show(result.message ?? newPlanText('new-plan.restored'))
      },
      () => {
        toast.show(newPlanText('new-plan.restore-failed'))
      },
    )
  }

  /**
   * The toast after a plan is built. Undo is offered only when the plan it replaced is in the list
   * of plans that can be restored; otherwise the toast has no Undo and the Goals page keeps its note.
   */
  async function announceBuilt(replaces: GeneratePreview['replaces']) {
    if (replaces === null) {
      toast.show(newPlanText('new-plan.built'))
      return
    }
    const archived = await fetchArchivedPlans(queryClient).catch(() => [])
    const restorable = archived.some((p) => p.id === replaces.planId && p.restorable)
    // With Undo the toast stays until it is dismissed or the page changes: a timer would race it.
    toast.show(
      newPlanText(restorable ? 'new-plan.built-undo' : 'new-plan.built'),
      restorable
        ? {
            sticky: true,
            action: {
              label: newPlanText('new-plan.undo'),
              onClick: () => {
                undo(replaces.planId)
              },
            },
          }
        : undefined,
    )
  }

  function confirm() {
    if (shown === null || shown.made.blocked) return
    const { made, request } = shown
    setFormError(null)
    setNotice(null)
    generate.mutate(
      { ...request, expectHash: made.hash },
      {
        onSuccess: () => {
          void announceBuilt(made.replaces)
          setShown(null)
          onDone?.()
        },
        onError: (err) => {
          const outcome = commitFailure(err)
          if (outcome.kind === 'stale') {
            // The plan moved since the preview: the newer one replaces it on screen, with a line
            // that says so, and the runner confirms again.
            setShown({ made: outcome.preview as unknown as GeneratePreview, request })
            setNotice(stalePreviewLine(units))
            setSwaps((n) => n + 1)
          } else if (outcome.kind === 'offline') {
            setFormError(offlineLine(units))
          } else {
            setFormError(outcome.message)
          }
        },
      },
    )
  }

  if (shown !== null) {
    const { made } = shown
    const warnings = groupWarnings(made.warnings, units).map((group) => group.summary)
    return (
      <div className={styles.form}>
        <div role="status">
          <h3 ref={heading} tabIndex={-1} className={styles.stepHeading}>
            {newPlanText('new-plan.preview-heading')}
          </h3>
        </div>
        {notice !== null ? (
          <p role="status" className={styles.explain}>
            {notice}
          </p>
        ) : null}
        <p className={styles.explain}>{made.summary}</p>
        {newPlanReplacesLines(made.replaces).map((line) => (
          <p key={line} className={styles.muted}>
            {line}
          </p>
        ))}
        {warnings.map((line) => (
          <p key={line} className={styles.muted}>
            {line}
          </p>
        ))}
        {made.reasons.map((reason) => (
          <p key={reason.message} role="alert" className={styles.error}>
            {reason.message}
          </p>
        ))}
        <RebuildWeeksTable
          rows={made.weeks}
          unchanged={made.unchangedWeeks}
          diffEmpty={false}
          heading={newPlanText('new-plan.weeks-heading')}
        />
        {formError !== null ? (
          <p role="alert" className={styles.error}>
            {formError}
          </p>
        ) : null}
        <div className={styles.actions}>
          <Button
            variant="quiet"
            disabled={generate.isPending}
            onClick={() => {
              setShown(null)
              setNotice(null)
              setFormError(null)
              setBacks((n) => n + 1)
            }}
          >
            {newPlanText('new-plan.change')}
          </Button>
          <Button
            variant="primary"
            disabled={made.blocked}
            loading={generate.isPending}
            onClick={confirm}
          >
            {newPlanText('new-plan.generate')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <form ref={formRef} className={styles.form} onSubmit={submit} noValidate>
      <Field
        label="Goal"
        error={errors.goalId}
        hint={chosen ? `Race on ${formatLongDate(chosen.targetDate)}` : undefined}
      >
        {(a) => (
          <Select
            {...a}
            value={goalId}
            onChange={(e) => {
              setGoalId(e.target.value)
            }}
          >
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Segmented<CycleChoice>
        label={cycleFieldLabel()}
        hint={cycleHintLines(cycle)}
        options={CYCLE_OPTIONS}
        value={cycle}
        onChange={setCycle}
      />
      <Segmented<'0' | '1' | '2'>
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
      {formError !== null ? (
        <p role="alert" className={styles.error}>
          {formError}
        </p>
      ) : null}
      <div>
        <Button type="submit" variant="primary" loading={previewPlan.isPending}>
          {newPlanText('new-plan.preview')}
        </Button>
      </div>
    </form>
  )
}

/** Whole non-negative number from a text field, or null when it is not one. */
function parseWhole(text: string, max: number): number | null {
  if (text.trim() === '') return null
  const value = Number(text)
  return Number.isInteger(value) && value >= 0 && value <= max ? value : null
}

const WEEK_FIELDS = [
  'targetRunMin',
  'longRunMin',
  'day2Min',
  'runDays',
  'strengthSessions',
  'focus',
  'overrideNote',
] as const

function EditWeekSheet({ week, onClose }: { week: PlanWeek; onClose: () => void }) {
  const formId = useId()
  const toast = useToast()
  const update = useUpdatePlanWeek()
  const label = formatShortDate(week.weekStart)
  // A week run past its plan is edited at the planned figure: the stored target is the minutes run.
  const shownTarget = shownTargetMin(week)
  // The figure the week is reset to, as the sheet words it: the planned minutes of such a week.
  const baselineShown = week.overshoot ? week.plannedRunMin : week.baselineRunMin
  const [target, setTarget] = useState(String(shownTarget))
  const [longRun, setLongRun] = useState(String(week.longRunMin))
  const [day2, setDay2] = useState(week.day2Min === null ? '' : String(week.day2Min))
  const [runDays, setRunDays] = useState(String(week.runDays))
  const [strength, setStrength] = useState(String(week.strengthSessions))
  const [focus, setFocus] = useState(week.focus ?? '')
  const [note, setNote] = useState(week.overrideNote ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  function send(patch: PlanWeekPatch) {
    update.mutate(
      { weekStart: week.weekStart, patch },
      {
        onSuccess: () => {
          toast.show(`Week of ${label} saved`)
          onClose()
        },
        onError: (err) => {
          const fromServer = fieldErrors(err)
          setErrors(fromServer)
          if (!WEEK_FIELDS.some((k) => k in fromServer)) {
            setFormError(`Week not saved. ${err.message}`)
          }
        },
      },
    )
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const local: Record<string, string> = {}
    const targetMin = parseWhole(target, 10_000)
    const longRunMin = parseWhole(longRun, 1000)
    const day2Min = day2.trim() === '' ? null : parseWhole(day2, 1000)
    const runDayCount = parseWhole(runDays, 7)
    const strengthCount = parseWhole(strength, 7)
    if (targetMin === null) local.targetRunMin = 'Enter whole minutes, like 270.'
    if (longRunMin === null) local.longRunMin = 'Enter whole minutes, like 90.'
    if (day2.trim() !== '' && day2Min === null)
      local.day2Min = 'Enter whole minutes, or leave blank.'
    if (runDayCount === null) local.runDays = 'Enter a number from 0 to 7.'
    if (strengthCount === null) local.strengthSessions = 'Enter a number from 0 to 7.'

    const trimmedNote = note.trim()
    const targetChanged = targetMin !== shownTarget
    const needsNote =
      targetMin !== null &&
      targetMin !== baselineShown &&
      (targetChanged || week.targetSource === 'override')
    if (needsNote && trimmedNote === '') local.overrideNote = 'Add a note explaining the change'
    setErrors(local)
    setFormError(null)
    if (Object.keys(local).length > 0 || targetMin === null) return
    if (longRunMin === null || runDayCount === null || strengthCount === null) return

    const patch: PlanWeekPatch = {}
    const noteChanged = trimmedNote !== (week.overrideNote ?? '')
    // The server accepts a note on its own only for an override; a note on a review-sourced target
    // turns that target into an override, so the target goes with it.
    const pinsTarget = week.targetSource !== 'override' && trimmedNote !== ''
    if (targetChanged || (targetMin !== baselineShown && noteChanged && pinsTarget)) {
      patch.targetRunMin = targetMin
    }
    if (targetMin !== baselineShown && (targetChanged || noteChanged)) {
      patch.overrideNote = trimmedNote
    }
    if (longRunMin !== week.longRunMin) patch.longRunMin = longRunMin
    if (day2Min !== week.day2Min) patch.day2Min = day2Min
    if (runDayCount !== week.runDays) patch.runDays = runDayCount
    if (strengthCount !== week.strengthSessions) patch.strengthSessions = strengthCount
    if (focus.trim() !== (week.focus ?? '')) patch.focus = focus.trim()

    if (Object.keys(patch).length === 0) {
      onClose()
      return
    }
    send(patch)
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={`Edit week of ${label}`}
      footer={
        <div className={styles.footer}>
          <Button
            variant="secondary"
            disabled={week.targetRunMin === week.baselineRunMin}
            onClick={() => {
              send({ targetRunMin: week.baselineRunMin })
            }}
          >
            Reset to baseline
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={update.isPending}>
            Save week
          </Button>
        </div>
      }
    >
      <form id={formId} className={styles.form} onSubmit={submit} noValidate>
        <p className={styles.baseline}>
          {week.overshoot
            ? plannedBaselineLine(week.plannedRunMin)
            : `Generated baseline: ${minutesToHours1(week.baselineRunMin)} h (${String(week.baselineRunMin)} min)`}
        </p>
        <Field label="Target (minutes)" error={errors.targetRunMin}>
          {(a) => (
            <Input
              {...a}
              type="number"
              inputMode="numeric"
              value={target}
              onChange={(e) => {
                setTarget(e.target.value)
              }}
            />
          )}
        </Field>
        <Field label="Long run (minutes)" error={errors.longRunMin}>
          {(a) => (
            <Input
              {...a}
              type="number"
              inputMode="numeric"
              value={longRun}
              onChange={(e) => {
                setLongRun(e.target.value)
              }}
            />
          )}
        </Field>
        <Field
          label="Day 2 (minutes)"
          error={errors.day2Min}
          hint="Leave blank for no second long day."
        >
          {(a) => (
            <Input
              {...a}
              type="number"
              inputMode="numeric"
              value={day2}
              onChange={(e) => {
                setDay2(e.target.value)
              }}
            />
          )}
        </Field>
        <Field label="Run days" error={errors.runDays}>
          {(a) => (
            <Input
              {...a}
              type="number"
              inputMode="numeric"
              value={runDays}
              onChange={(e) => {
                setRunDays(e.target.value)
              }}
            />
          )}
        </Field>
        <Field label="Strength sessions" error={errors.strengthSessions}>
          {(a) => (
            <Input
              {...a}
              type="number"
              inputMode="numeric"
              value={strength}
              onChange={(e) => {
                setStrength(e.target.value)
              }}
            />
          )}
        </Field>
        <Field label="Focus" error={errors.focus}>
          {(a) => (
            <Input
              {...a}
              value={focus}
              onChange={(e) => {
                setFocus(e.target.value)
              }}
            />
          )}
        </Field>
        <Field
          label="Override note"
          error={errors.overrideNote}
          hint="Required when the target differs from the baseline."
        >
          {(a) => (
            <Textarea
              {...a}
              value={note}
              onChange={(e) => {
                setNote(e.target.value)
              }}
            />
          )}
        </Field>
        {formError !== null ? (
          <p role="alert" className={styles.error}>
            {formError}
          </p>
        ) : null}
      </form>
    </Sheet>
  )
}

/**
 * The target for a week, with how it got there: struck baseline and the note, or "from review".
 * Under it, the distance of the week's runs as the server estimated it, when it could. A week run
 * past its plan shows the planned figure; the stored target is the minutes run, and a struck
 * baseline would be that figure again.
 */
function TargetCell({ week, units }: { week: PlanWeekView; units: Units | undefined }) {
  const noteId = useId()
  const [showNote, setShowNote] = useState(false)
  const edited = week.targetSource === 'override'
  const estimateM = week.distanceEstimateM ?? null

  return (
    <>
      {edited && !week.overshoot ? (
        <s className={styles.baselineValue}>{hours(week.baselineRunMin)}</s>
      ) : null}{' '}
      <span className={styles.targetValue}>{hours(shownTargetMin(week))}</span>
      {edited ? (
        <>
          {' '}
          <button
            type="button"
            className={styles.edited}
            aria-describedby={showNote ? noteId : undefined}
            onFocus={() => {
              setShowNote(true)
            }}
            onBlur={() => {
              setShowNote(false)
            }}
            onMouseEnter={() => {
              setShowNote(true)
            }}
            onMouseLeave={() => {
              setShowNote(false)
            }}
            onClick={() => {
              setShowNote(true)
            }}
          >
            edited
          </button>
          {showNote && week.overrideNote !== null ? (
            <span id={noteId} role="note" className={styles.noteText}>
              {week.overrideNote}
            </span>
          ) : null}
        </>
      ) : null}
      {week.targetSource === 'review' ? <span className={styles.source}>from review</span> : null}
      {estimateM !== null && units !== undefined ? (
        <span className={styles.source}>{estimateAboutText(estimateM, units)}</span>
      ) : null}
    </>
  )
}

/** Beside the minutes run of a week run past its plan: how far they lie over the planned figure. */
function OvershootNote({ ranMin, plannedMin }: { ranMin: number; plannedMin: number }) {
  const note = overshootNote(ranMin, plannedMin)
  return note === null ? null : (
    <span className={styles.source} data-note="overshoot">
      {note}
    </span>
  )
}

const FEASIBILITY_LABELS = {
  comfortable: 'Comfortable',
  tight: 'Tight',
  'not-reachable': 'Not reachable within default limits',
} as const

const SEVERITY_LABELS: Record<EngineWarning['severity'], string> = {
  info: 'Note',
  warn: 'Caution',
  hold: 'Held back',
}

/** A short "Why" control that opens the shared drawer for the given rule ids. */
function WhyButton({
  rules,
  label,
  onOpen,
}: {
  rules: string[]
  label: string
  onOpen: (why: WhyTarget) => void
}) {
  if (rules.length === 0) return null
  return (
    <Button
      variant="quiet"
      aria-label={label}
      onClick={() => {
        onOpen(ruleTarget(rules))
      }}
    >
      Why
    </Button>
  )
}

/**
 * The revision list. Every revision is the shared `RevisionDiff`. A revision the scheduler wrote
 * and the runner has not opened is marked "New" on the summary of the closed panel; opening the
 * panel stamps those revisions as seen, and they keep their marker until the panel is closed so
 * the runner can find them.
 */
function WhatChanged({
  revisions,
  units,
  onWhy,
}: {
  revisions: ReturnType<typeof usePlanRevisions>
  units: Units
  onWhy: (why: WhyTarget) => void
}) {
  const markSeen = useMarkRevisionsSeen()
  const [open, setOpen] = useState(false)
  // The revisions that were unseen when the panel opened, which keep their marker until it closes.
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set())
  const data = revisions.data

  useEffect(() => {
    if (!open || data === undefined) return
    markSeen(data.filter((revision) => revision.seenAt === null).map((revision) => revision.id))
  }, [open, data, markSeen])

  function onToggle(event: SyntheticEvent<HTMLDetailsElement>) {
    const opened = event.currentTarget.open
    setOpen(opened)
    setFresh(
      new Set(
        opened && data !== undefined
          ? data.filter((revision) => revision.seenAt === null).map((revision) => revision.id)
          : [],
      ),
    )
  }

  const waiting = !open && data?.some((revision) => revision.seenAt === null) === true
  let body
  if (revisions.isError) {
    body = (
      <p role="alert" className={styles.error}>
        The list of changes did not load.
      </p>
    )
  } else if (data === undefined) {
    body = <Skeleton lines={2} />
  } else if (data.length === 0) {
    body = <p className={styles.muted}>No changes yet. Updates to the plan are listed here.</p>
  } else {
    body = (
      <ol className={styles.revisions}>
        {data.map((revision) => (
          <li key={revision.id}>
            <RevisionDiff
              revision={revision}
              units={units}
              onWhy={(rules) => {
                onWhy(ruleTarget(rules))
              }}
              isNew={fresh.has(revision.id) || (open && revision.seenAt === null)}
            />
          </li>
        ))}
      </ol>
    )
  }
  return (
    <section aria-labelledby="changed-title" className={styles.panel}>
      <details onToggle={onToggle}>
        <summary>
          <span id="changed-title">What changed</span>
          {waiting ? <span className={styles.newMarker}>{newMarker(units)}</span> : null}
        </summary>
        {body}
      </details>
    </section>
  )
}

/**
 * The load setting in effect, from the plan payload. A position that applies as chosen leads with
 * its name and hint. One that does not apply (held at steady, or read as Standard because of age)
 * leads with the choice and the reason in one line, then the hint of the position in effect, so a
 * runner who has just chosen it reads at once that it is not in use. The trade-off of the choice
 * (the effect of a faster step on a return is not known) comes last. The Why drawer states facts
 * of the plan; the trade-off belongs here and on the Generate form, where the position is chosen
 * and read.
 */
function LoadPanel({ load }: { load: LoadPosition }) {
  const text = loadPanelText(load)
  const [changing, setChanging] = useState(false)
  return (
    <section aria-labelledby="load-title" className={styles.panel}>
      <div className={styles.panelHead}>
        <h2 id="load-title" className={styles.panelTitle}>
          {loadPanelTitle()}
        </h2>
        <Button
          variant="secondary"
          aria-describedby="load-title"
          onClick={() => {
            setChanging(true)
          }}
        >
          {loadChangeLabel()}
        </Button>
      </div>
      {text.lead === null ? (
        <p className={styles.setting}>
          <strong>{text.name}</strong> <span className={styles.muted}>{text.hint.join(' ')}</span>
        </p>
      ) : (
        <>
          <p className={styles.setting}>
            <strong>{text.lead.choice}</strong>
            {text.lead.rest}
          </p>
          <p className={styles.muted}>{text.hint.join(' ')}</p>
        </>
      )}
      <p className={styles.muted}>{loadTradeoff()}</p>
      {changing ? (
        <LoadSettingSheet
          current={load.requested}
          onClose={() => {
            setChanging(false)
          }}
        />
      ) : null}
    </section>
  )
}

/** The two actions on the whole plan, as quiet buttons: update it from the latest data, rebuild it from today. */
function PlanWideActions({ onUpdate, onRebuild }: { onUpdate: () => void; onRebuild: () => void }) {
  return (
    <>
      <Button variant="quiet" onClick={onUpdate}>
        Update plan from latest data
      </Button>
      <Button variant="quiet" onClick={onRebuild}>
        {rebuildText('rebuild.title')}
      </Button>
    </>
  )
}

/**
 * The plan shape in effect [rules P1 to P4]: the shape the plan has, one line of what it does and
 * the grade line. A shape chosen that reads as the plan's own (a goal it is not for, a persistent
 * hold, a novice's start weeks, no base to lengthen) leads with the choice and the reason, as the
 * load setting's panel does. The plan payload says which applies (`PlanWithSessions.method`); the
 * page never works it out. "Change" opens the sheet that changes the shape in place: the weeks
 * after the current one are drawn again, and the current week stays as it was drawn. The two
 * actions on the whole plan, updating it from the latest data and building it again, sit beside it
 * as quiet buttons, so the page header keeps one outlined action.
 */
function ShapePanel({
  method,
  goalId,
  held,
  onWhy,
  onUpdate,
  onRebuild,
}: {
  method: MethodPosition
  goalId: string
  /** The persistent hold the server reports for the runner, which reads a shape as the plan's own. */
  held: PersistentHold | null
  onWhy: (why: WhyTarget) => void
  /** Opens the sheet that updates the plan from the latest data. */
  onUpdate: () => void
  /** Opens the sheet that builds the plan again. */
  onRebuild: () => void
}) {
  const text = planShapePanelText(method)
  const goals = useGoals()
  const [changing, setChanging] = useState(false)
  const goal = goals.data?.find((g) => g.id === goalId)
  const distanceClass = goal?.distanceM != null ? distanceClassOf(goal.distanceM) : null
  return (
    <section aria-labelledby="shape-title" className={styles.panel}>
      <div className={styles.panelHead}>
        <h2 id="shape-title" className={styles.panelTitle}>
          {planShapePanelTitle()}
        </h2>
        <div className={styles.panelActions}>
          <WhyButton rules={planShapeWhyRules(method)} label={planShapeWhyLabel()} onOpen={onWhy} />
          <Button
            variant="secondary"
            aria-label={planShapeChangeName()}
            onClick={() => {
              setChanging(true)
            }}
          >
            {planShapeChangeLabel()}
          </Button>
          <PlanWideActions onUpdate={onUpdate} onRebuild={onRebuild} />
        </div>
      </div>
      {text.lead === null ? (
        <p className={styles.setting}>
          <strong>{text.name}</strong> <span className={styles.muted}>{text.help}</span>
        </p>
      ) : (
        <>
          <p className={styles.setting}>
            <strong>{text.lead.choice}</strong>
            {text.lead.rest}
          </p>
          <p className={styles.muted}>{text.help}</p>
        </>
      )}
      <p className={styles.muted}>{text.grade}</p>
      {changing ? (
        <PlanShapeSheet
          current={method.requested}
          distanceClass={distanceClass}
          held={held}
          onClose={() => {
            setChanging(false)
          }}
        />
      ) : null}
    </section>
  )
}

/**
 * The plan's warnings start with the feasibility notes (`warnings = [...notes, ...]` in the
 * engine), and the Feasibility panel prints those: a warning with the code of a note is not printed
 * a second time.
 */
function warningsToShow(plan: PlanWithSessions) {
  const noteCodes = new Set((plan.feasibility?.notes ?? []).map((note) => note.code))
  return plan.warnings.filter((warning) => !noteCodes.has(warning.code))
}

/** The weightiest first: what holds the plan back, then a caution, then a note. */
const SEVERITY_RANK: Record<EngineWarning['severity'], number> = { hold: 0, warn: 1, info: 2 }

/**
 * One warning as one line: its severity and its sentence on a line that ends in an ellipsis when it
 * is long, and the text in the page whole (a screen reader reads all of it). Tapping the line opens
 * it to its full height, with each message of a grouped warning under it.
 */
function WarningRow({
  group,
  onWhy,
}: {
  group: ReturnType<typeof groupWarnings>[number]
  onWhy: (why: WhyTarget) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <li className={styles.warning}>
      <button
        type="button"
        className={styles.warningToggle}
        aria-expanded={open}
        onClick={() => {
          setOpen((current) => !current)
        }}
      >
        <span className={styles.warningLine}>
          <strong>{SEVERITY_LABELS[group.severity]}</strong> {group.summary}
        </span>
      </button>
      <WhyButton rules={group.rules} label="Why this warning" onOpen={onWhy} />
      {open && group.details.length > 1 ? (
        <ul className={styles.warningList}>
          {group.details.map((detail, index) => (
            <li key={`${String(index)}-${detail}`}>{detail}</li>
          ))}
        </ul>
      ) : null}
    </li>
  )
}

/**
 * The warnings, above the week table: they are the one panel that asks the runner to read before
 * acting on the plan, so each takes one line, the weightiest first, and the week row stays on the
 * first screen however many there are. The explanatory panels (Feasibility, load, shape, checks,
 * changes) follow the table in `PlanOverview`.
 */
function PlanWarnings({
  plan,
  onWhy,
}: {
  plan: PlanWithSessions
  onWhy: (why: WhyTarget) => void
}) {
  const units = useSettings().data?.units ?? 'mi'
  const warnings = warningsToShow(plan)
  if (warnings.length === 0) return null
  // `sort` is stable: warnings of one weight keep the engine's order.
  const groups = groupWarnings(warnings, units).sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity],
  )
  return (
    <div className={styles.overview}>
      <section aria-labelledby="warnings-title" className={`${styles.panel} ${styles.warnings}`}>
        <h2 id="warnings-title" className={styles.panelTitle}>
          Warnings
        </h2>
        <ul className={styles.warningItems}>
          {groups.map((group) => (
            <WarningRow key={group.code} group={group} onWhy={onWhy} />
          ))}
        </ul>
      </section>
    </div>
  )
}

/** Version-2 plans: feasibility, the load setting, the plan shape, the plan checks and the revision list. */
function PlanOverview({
  anchor,
  plan,
  onWhy,
  onUpdate,
  onRebuild,
}: {
  /** The panels' wrapper: the "Plan settings" link in the header scrolls to it. */
  anchor: RefObject<HTMLDivElement>
  plan: PlanWithSessions
  onWhy: (why: WhyTarget) => void
  onUpdate: () => void
  onRebuild: () => void
}) {
  const revisions = usePlanRevisions()
  const units = useSettings().data?.units ?? 'mi'
  const passed = plan.checklist.filter((item) => item.ok).length
  const feasibility = plan.feasibility

  return (
    <div ref={anchor} className={`${styles.overview} ${styles.overviewAfter}`}>
      {feasibility !== null ? (
        <section aria-labelledby="feasibility-title" className={styles.panel}>
          <h2 id="feasibility-title" className={styles.panelTitle}>
            Feasibility
          </h2>
          <p className={styles.feasibility}>
            <strong data-feasibility={feasibility.label}>
              {FEASIBILITY_LABELS[feasibility.label]}
            </strong>{' '}
            <span className={styles.muted}>
              {feasibility.weeksNeeded} weeks needed, {feasibility.weeksAvailable} available.
            </span>
          </p>
          {feasibility.notes.length > 0 ? (
            <ul className={styles.items}>
              {feasibility.notes.map((note, index) => (
                <li key={`${note.code}-${String(index)}`}>
                  <span>{localiseEngineText(note.message, units)}</span>
                  <WhyButton rules={note.rules} label="Why this note" onOpen={onWhy} />
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      {plan.load !== null ? <LoadPanel load={plan.load} /> : null}
      {plan.method !== null ? (
        <ShapePanel
          method={plan.method}
          goalId={plan.goalId}
          held={planShapeHold(plan.method, plan.load)}
          onWhy={onWhy}
          onUpdate={onUpdate}
          onRebuild={onRebuild}
        />
      ) : (
        // The server always reads a method for a version-2 plan; the actions must not depend on it.
        <div className={styles.panelActions}>
          <PlanWideActions onUpdate={onUpdate} onRebuild={onRebuild} />
        </div>
      )}
      {plan.checklist.length > 0 ? (
        <section aria-labelledby="checks-title" className={styles.panel}>
          <details>
            <summary id="checks-title">Plan checks</summary>
            <p className={styles.muted}>
              {passed} of {plan.checklist.length} checks pass
            </p>
            <ul className={styles.items}>
              {plan.checklist.map((item) => (
                <li key={item.id}>
                  <span>
                    <strong>{item.ok ? 'Passed' : 'Not met'}</strong>{' '}
                    {localiseEngineText(item.detail, units)}
                  </span>
                  <WhyButton rules={item.rules} label="Why this check" onOpen={onWhy} />
                </li>
              ))}
            </ul>
          </details>
        </section>
      ) : null}
      <WhatChanged revisions={revisions} units={units} onWhy={onWhy} />
    </div>
  )
}

/**
 * What a session card says under its title: its length, its status, and "Rest window" for a day a
 * window holds. A held day is planned rest, so the status adds nothing there; a session the window
 * back-dated to skipped says both.
 */
function sessionMeta(session: PlanSessionView, units: Units | undefined): string {
  const held = session.flags.includes('rest-window')
  const parts = [sessionSummary(session, units)]
  if (!(held && session.status === 'planned')) parts.push(sessionStatusLabel(session.status))
  if (held) parts.push('Rest window')
  return parts.filter((part) => part !== '').join(', ')
}

/** The sessions the latest plan update changed, by `externalId`; their day cards carry a mark. */
const ChangedSessions = createContext<ReadonlySet<string>>(new Set())

/** How long after the weekly update the strip stays under the header, in days. */
const STRIP_DAYS = 3

/** The session lines of a revision that show the runner something (not a purpose-only rewrite). */
function visibleLines(revision: PlanRevisionView) {
  return (revision.diff?.sessions ?? []).filter(isVisibleLine)
}

/**
 * The most recent update the scheduler wrote that is still worth a line: a weekly revision from the
 * last few days that changed something and has not been undone. Null otherwise. Seen or not, it
 * marks the days it changed; the strip itself shows only while it is unseen.
 */
function latestUpdate(
  revisions: PlanRevisionView[] | undefined,
  server: { date: string; tz: string } | undefined,
): PlanRevisionView | null {
  // The weekly job runs on the runner's clock, so the age and the weekday are read in the runner's zone.
  if (server === undefined) return null
  const found = (revisions ?? []).find(
    (revision) =>
      revision.reason === 'weekly' &&
      revision.auto &&
      revision.undo.undoneAt === null &&
      revision.diff !== null &&
      !revision.diff.empty &&
      (visibleLines(revision).length > 0 ||
        revision.diff.weeks.length > 0 ||
        revision.diff.holds.length > 0) &&
      isoDateInZone(new Date(revision.createdAt), server.tz) >= addDays(server.date, -STRIP_DAYS),
  )
  return found ?? null
}

/**
 * "Updated Monday: 2 sessions changed", with the undo of the revision and the way to the brief. It
 * renders nothing while the revisions load or when the list does not load: the "What changed" panel
 * below reports that failure, and a strip that only repeated it would be noise.
 */
function UpdateStrip({
  revision,
  units,
  tz,
  titleRef,
}: {
  revision: PlanRevisionView
  units: Units
  tz: string
  titleRef: RefObject<HTMLHeadingElement | null>
}) {
  const created = isoDateInZone(new Date(revision.createdAt), tz)
  const markSeen = useMarkRevisionsSeen()
  const online = useOnline()
  const [closing, setClosing] = useState(false)
  const [failed, setFailed] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const section = useRef<HTMLElement>(null)
  // The button stays focused and busy until the answer arrives. The strip then leaves whatever the
  // refetch does, and focus goes to the page title when it was in the strip or already lost. The
  // callbacks run only while the page is mounted, so leaving mid-request moves no focus.
  function close() {
    setFailed(false)
    setClosing(true)
    markSeen([revision.id], {
      onSuccess: () => {
        const active = document.activeElement
        const title = titleRef.current
        if (
          title !== null &&
          (active === null ||
            active === document.body ||
            section.current?.contains(active) === true)
        ) {
          title.tabIndex = -1
          title.focus({ preventScroll: true })
        }
        setDismissed(true)
      },
      onFailed: () => {
        setClosing(false)
        setFailed(true)
      },
    })
  }
  const sentence = planStripSentence(
    formatWeekdayName(created),
    visibleLines(revision).length,
    units,
  )
  if (dismissed) return null
  return (
    <section
      ref={section}
      aria-label={planStripText('plan.strip.label', units)}
      className={styles.updateStrip}
    >
      <p className={styles.updateText}>{sentence}</p>
      <div className={styles.updateActions}>
        <Link to={`/brief/${mondayOf(created)}`} className={styles.updateLink}>
          {planStripText('plan.strip.brief', units)}
        </Link>
        {online ? (
          <Button variant="quiet" busy={closing} onClick={close}>
            {planStripText('plan.strip.close', units)}
          </Button>
        ) : null}
      </div>
      {failed ? (
        <p role="alert" className={styles.updateText}>
          {planStripText('plan.strip.close-failed', units)}
        </p>
      ) : null}
      {revision.undo.available ? <UndoControl revision={revision} units={units} /> : null}
    </section>
  )
}

/** One card per day with sessions; each session opens the session sheet. */
function DayCards({
  week,
  sessions,
  units,
  wrist,
  onOpen,
}: {
  week: PlanWeek
  sessions: PlanSessionView[]
  units: Units | undefined
  /** The state of each run in the next 14 days on its way to the watch, by session id. */
  wrist: ReadonlyMap<string, WristItem>
  onOpen: (id: string) => void
}) {
  const changed = useContext(ChangedSessions)
  const byDate = new Map<string, PlanSessionView[]>()
  for (const session of sessions) {
    byDate.set(session.date, [...(byDate.get(session.date) ?? []), session])
  }
  const dates = [...byDate.keys()].sort()
  return (
    <ul className={styles.days} aria-label={`Days of week of ${formatShortDate(week.weekStart)}`}>
      {dates.map((date) => (
        <li key={date} className={styles.day}>
          <p className={styles.dayName}>
            {formatWeekday(date)} {formatShortDate(date)}
          </p>
          {(byDate.get(date) ?? [])
            .sort((a, b) => a.order - b.order)
            .map((session) => (
              <button
                key={session.id}
                type="button"
                className={styles.sessionButton}
                data-status={session.status}
                onClick={() => {
                  onOpen(session.id)
                }}
              >
                <span className={styles.sessionTitle}>{session.title}</span>
                <span className={styles.sessionMeta}>{sessionMeta(session, units)}</span>
                {changed.has(session.externalId) ? (
                  <span className={styles.changedMark}>
                    {planStripText('plan.strip.changed-mark', units ?? 'mi')}
                  </span>
                ) : null}
                {wrist.has(session.id) ? <WristChip item={wrist.get(session.id)!} /> : null}
              </button>
            ))}
        </li>
      ))}
    </ul>
  )
}

/** Mounted only for plans with sessions, so version-1 plans never ask for settings or the watch. */
function DaysRow({
  week,
  sessions,
  onOpen,
}: {
  week: PlanWeek
  sessions: PlanSessionView[]
  onOpen: (id: string) => void
}) {
  const settings = useSettings()
  // The chips of the next 14 days; nothing while sending is off, offline or unread.
  const { status } = useWristStatus()
  const wrist = new Map<string, WristItem>(
    status?.settings.enabled === true
      ? status.items.flatMap((item): Array<[string, WristItem]> =>
          item.sessionId === null ? [] : [[item.sessionId, item]],
        )
      : [],
  )
  return (
    <tr className={styles.daysRow} data-days-for={week.weekStart}>
      <td colSpan={11}>
        <DayCards
          week={week}
          sessions={sessions}
          units={settings.data?.units}
          wrist={wrist}
          onOpen={onOpen}
        />
        {weekHasRuns(sessions, week.weekStart) ? (
          <a href={weekZipHref(week.weekStart)} download className={styles.weekFiles}>
            {weekLinkLabel(week.weekStart)}
          </a>
        ) : (
          <p className={styles.weekFiles}>{fileRefusalSentence('empty')}</p>
        )}
      </td>
    </tr>
  )
}

/**
 * The phase runs of the weeks a table shows: consecutive weeks that read the same phase label ("Base
 * 1", "Race week", "After the race"). The first week of a run carries the run's heading, the focus
 * line most of its weeks have (the earliest of equals), so a run of ten weeks prints it once. A
 * week whose own focus differs from its run's (a recovery week, a step of the run-walk ladder)
 * keeps its line in its row, so nothing the plan says about a week is left out.
 */
function phaseRuns(
  weeks: readonly PlanWeek[],
): Map<string, { heading: string | null; ownFocus: string | null }> {
  const info = new Map<string, { heading: string | null; ownFocus: string | null }>()
  let start = 0
  while (start < weeks.length) {
    const label = weekPhaseLabel(weeks[start]!)
    let end = start
    while (end < weeks.length && weekPhaseLabel(weeks[end]!) === label) end += 1
    const run = weeks.slice(start, end)
    const counts = new Map<string, number>()
    for (const week of run) {
      const focus = (week.focus ?? '').trim()
      if (focus !== '') counts.set(focus, (counts.get(focus) ?? 0) + 1)
    }
    let common: string | null = null
    let most = 0
    for (const [focus, count] of counts) {
      if (count > most) {
        common = focus
        most = count
      }
    }
    run.forEach((week, index) => {
      const focus = (week.focus ?? '').trim()
      info.set(week.weekStart, {
        heading: index === 0 ? common : null,
        ownFocus: focus !== '' && focus !== common ? focus : null,
      })
    })
    start = end
  }
  return info
}

/** A week the season strip asked for. A new object is a new request, even for the same week. */
interface WeekReveal {
  weekStart: string
}

/**
 * A week's climb in the runner's unit: the sum of its runs' elevation gain, a dash for a week with
 * none to sum. On a phone the figure carries the word "Climb"; on a wide screen the column does.
 */
function ClimbCell({ gainM, units }: { gainM: number | null; units: Units | undefined }) {
  if (gainM === null) {
    return (
      <>
        <span aria-hidden="true">{NO_VALUE}</span>
        <span className="visually-hidden">{weekClimbNone()}</span>
      </>
    )
  }
  return (
    <>
      <span className={styles.climbLabel}>{weekClimbLabel()} </span>
      {formatClimb(gainM, units ?? 'mi')}
    </>
  )
}

function PlanTable({
  plan,
  sessions,
  reveal,
  onOpenSession,
}: {
  plan: PlanWithSessions
  sessions: PlanSessionView[]
  /** A week the season strip asked for: its row is shown, its days opened and the page scrolled to it. */
  reveal: WeekReveal | null
  onOpenSession: (id: string) => void
}) {
  const units = useSettings().data?.units
  const [editing, setEditing] = useState<PlanWeek | null>(null)
  const currentMonday = mondayOf(useRunnerToday())
  const isV2 = plan.generatorVersion >= 2
  const { first, last } = planSpan(plan)
  const weeks = useWeeks(actualRange(plan, currentMonday))
  const actual = new Map((weeks.data ?? []).map((w) => [w.weekStart, w.runMin]))
  const climb = new Map((weeks.data ?? []).map((w) => [w.weekStart, w.climbM]))
  // The current week opens to its days at first; other weeks open on request.
  const [open, setOpen] = useState<Set<string>>(() => new Set([currentMonday]))
  // The weeks before this Monday sit behind one row at the top of the table, closed at first, so the
  // current week stays where it is however far into the plan the runner is. A plan the calendar
  // has not reached or has left shows every week.
  const earlierCount =
    currentMonday >= first && currentMonday <= last
      ? plan.weeks.filter((week) => week.weekStart < currentMonday).length
      : 0
  const [showEarlier, setShowEarlier] = useState(false)
  // The season strip asks for a week: the weeks before this Monday are shown and the week's days
  // opened. The request is handled once, by identity, while rendering, so the row is on the page
  // when the effect scrolls to it.
  const [handled, setHandled] = useState<WeekReveal | null>(null)
  if (reveal !== null && reveal !== handled) {
    setHandled(reveal)
    // A week the plan does not hold (a stale link, a mistyped `?week=`) asks for nothing.
    if (plan.weeks.some((week) => week.weekStart === reveal.weekStart)) {
      if (reveal.weekStart < currentMonday) setShowEarlier(true)
      setOpen((current) => new Set(current).add(reveal.weekStart))
    }
  }
  const body = useRef<HTMLTableSectionElement>(null)
  useEffect(() => {
    if (reveal === null) return
    const row = body.current?.querySelector<HTMLElement>(`tr[data-week="${reveal.weekStart}"]`)
    if (row === null || row === undefined) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    row.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' })
    // Focus follows the scroll, so the next Tab reaches the row's own buttons.
    row.focus({ preventScroll: true })
  }, [reveal])
  const shownWeeks = showEarlier ? plan.weeks : plan.weeks.slice(earlierCount)
  const runs = phaseRuns(shownWeeks)
  const sessionsByWeek = new Map<string, PlanSessionView[]>()
  for (const session of sessions) {
    sessionsByWeek.set(session.weekStart, [
      ...(sessionsByWeek.get(session.weekStart) ?? []),
      session,
    ])
  }

  function toggle(weekStart: string) {
    setOpen((current) => {
      const next = new Set(current)
      if (!next.delete(weekStart)) next.add(weekStart)
      return next
    })
  }

  return (
    <>
      {weeks.isError ? (
        <p role="alert" className={styles.error}>
          Actual hours did not load. Reload the page to try again.
        </p>
      ) : null}
      <table className={styles.table}>
        <caption className="visually-hidden">Weekly plan, target and actual run hours</caption>
        <thead>
          <tr>
            <th scope="col">Week</th>
            <th scope="col">Phase</th>
            <th scope="col">Target</th>
            <th scope="col">Actual</th>
            <th scope="col">Climb</th>
            <th scope="col">Long run</th>
            <th scope="col">Day 2</th>
            <th scope="col">Run days</th>
            <th scope="col">Strength</th>
            <th scope="col">Focus</th>
            <th scope="col">
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody ref={body}>
          {earlierCount > 0 ? (
            <tr className={styles.earlierRow}>
              <td colSpan={11}>
                <button
                  type="button"
                  className={styles.earlierToggle}
                  aria-expanded={showEarlier}
                  onClick={() => {
                    setShowEarlier((current) => !current)
                  }}
                >
                  {`Earlier weeks (${String(earlierCount)})`}
                </button>
              </td>
            </tr>
          ) : null}
          {shownWeeks.map((week) => {
            // A version-2 week carries the engine's own recovery flag (its cycle is 3:1 or 2:1 and
            // ladder weeks are exempt); a version-1 week has none, so its index decides.
            const cutback = isV2
              ? week.flags.includes('recovery')
              : isCutbackIndex(week.index, week.phase)
            const race = week.phase === 'race' && !week.flags.includes('post-race')
            const isCurrent = week.weekStart === currentMonday
            const runMin = week.weekStart <= currentMonday ? actual.get(week.weekStart) : undefined
            const short = formatShortDate(week.weekStart)
            const weekClimbM = runMin === undefined ? null : (climb.get(week.weekStart) ?? null)
            const weekSessions = sessionsByWeek.get(week.weekStart) ?? []
            const expanded = weekSessions.length > 0 && open.has(week.weekStart)
            const run = runs.get(week.weekStart)
            const heading = run?.heading ?? null
            return (
              <Fragment key={week.weekStart}>
                {heading !== null ? (
                  <tr className={styles.phaseHeading}>
                    <td colSpan={11}>{heading}</td>
                  </tr>
                ) : null}
                <tr
                  data-week={week.weekStart}
                  data-cutback={cutback ? 'true' : undefined}
                  data-race={race ? 'true' : undefined}
                  data-taper={week.phase === 'taper' ? 'true' : undefined}
                  aria-current={isCurrent ? 'date' : undefined}
                  tabIndex={-1}
                  className={styles.row}
                >
                  <td className={styles.week}>
                    {short}
                    {/* a space of its own: the margin is only the look, and the name reads "9 Nov This week" */}
                    {isCurrent ? (
                      <>
                        {' '}
                        <span className={styles.thisWeek}>{thisWeekLabel()}</span>
                      </>
                    ) : null}
                  </td>
                  <td className={styles.phase}>
                    <PhaseChip phase={week.phase} flags={week.flags} />
                    {cutback ? <span className={styles.cutback}>cutback</span> : null}
                    {week.flags.includes('disrupted') ? (
                      <span className={styles.windowChip}>Rest window</span>
                    ) : null}
                    {week.flags.includes('disruption-return') ? (
                      <span className={styles.windowChip}>Return week</span>
                    ) : null}
                  </td>
                  <td className={`${styles.target} figure-type`} data-cell="target">
                    <TargetCell week={week} units={units} />
                  </td>
                  <td className={styles.actual} data-cell="actual">
                    {runMin === undefined
                      ? ''
                      : // "of" a week with a target to run toward; a week set at no running (the rest after
                        // a race, a window over the whole week) has none, and "0.3 of 0.0 h" says nothing
                        isCurrent && !week.overshoot && Math.round(shownTargetMin(week)) > 0
                        ? weekRanOfText(runMin, shownTargetMin(week))
                        : weekRanText(runMin)}
                    {week.overshoot && runMin !== undefined ? (
                      <OvershootNote ranMin={runMin} plannedMin={week.plannedRunMin} />
                    ) : null}
                  </td>
                  <td
                    className={styles.climb}
                    data-cell="climb"
                    data-empty={weekClimbM === null ? 'true' : undefined}
                  >
                    <ClimbCell gainM={weekClimbM} units={units} />
                  </td>
                  <td className={styles.summary}>
                    Long run {longRunText(week.longRunMin)}, {week.runDays} run days, strength{' '}
                    {week.strengthSessions}
                  </td>
                  <td className={styles.number} data-cell="long-run">
                    {longRunText(week.longRunMin)}
                  </td>
                  <td className={styles.number} data-cell="day2">
                    {week.day2Min === null ? '—' : `${String(week.day2Min)}${NBSP}min`}
                  </td>
                  <td className={styles.number} data-cell="run-days">
                    {week.runDays}
                  </td>
                  <td className={styles.number} data-cell="strength">
                    {week.strengthSessions}
                  </td>
                  <td className={styles.focus}>{run?.ownFocus ?? ''}</td>
                  <td className={styles.edit}>
                    {weekSessions.length > 0 ? (
                      <Button
                        variant="quiet"
                        aria-label={`Days for week of ${short}`}
                        aria-expanded={expanded}
                        onClick={() => {
                          toggle(week.weekStart)
                        }}
                      >
                        Days
                      </Button>
                    ) : null}
                    <Button
                      variant="quiet"
                      aria-label={`Edit week of ${short}`}
                      onClick={() => {
                        setEditing(week)
                      }}
                    >
                      Edit
                    </Button>
                  </td>
                </tr>
                {expanded ? (
                  <DaysRow week={week} sessions={weekSessions} onOpen={onOpenSession} />
                ) : null}
              </Fragment>
            )
          })}
        </tbody>
      </table>
      {editing !== null ? (
        <EditWeekSheet
          key={editing.weekStart}
          week={editing}
          onClose={() => {
            setEditing(null)
          }}
        />
      ) : null}
    </>
  )
}

/**
 * The windows that are not over, as banners above the plan. Nothing renders until there is one;
 * the server's day is asked for only then. After that the banners stay mounted even when the list
 * empties, because removing a window empties it and its sheet has to stay to show the undo.
 */
function PlanWindows() {
  const windows = useDisruptions()
  const [engaged, setEngaged] = useState(false)
  const live = (windows.data ?? []).filter((window) => window.phase !== 'done')
  if (live.length > 0 && !engaged) setEngaged(true)
  if (live.length === 0 && !engaged) return null
  return <PlanBanners windows={live} />
}

function PlanBanners({ windows }: { windows: DisruptionView[] }) {
  const today = useToday()
  const settings = useSettings()
  if (today.data === undefined) return null
  return (
    <DisruptionBanners
      windows={windows}
      today={today.data.date}
      units={settings.data?.units ?? 'km'}
    />
  )
}

/** Weekly targets from the start date to race week; every week stays editable. */
export function PlanPage() {
  const plan = usePlan()
  const goals = useGoals()
  // Only a runner with no plan can be held at the notice (FS1); a failed read leaves the form, and
  // the server's own gate answers if it should have stood.
  const notice = usePlanNotice({ enabled: plan.data === null })
  const loads = combineQueries([plan, goals])
  const loadView = useLoadView(loads)
  // The sheet that rebuilds the weeks from today, and the one that builds a new plan (which a
  // version-1 plan, with no sessions to rebuild, reaches from the header as "Regenerate plan").
  const [rebuilding, setRebuilding] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [openSessionId, setOpenSessionId] = useState<string | null>(null)
  const [why, setWhy] = useState<WhyTarget | null>(null)
  const [notFull, setNotFull] = useState(false)
  const [updating, setUpdating] = useState(false)
  // `?week=YYYY-MM-DD` (the Race plan's links) asks for a week like the season strip does; the table
  // ignores a week the plan does not hold. It changes no data and is read once, on arrival.
  const weekParam = useSearchParams()[0].get('week')
  const [reveal, setReveal] = useState<WeekReveal | null>(() =>
    weekParam === null ? null : { weekStart: weekParam },
  )
  const settings = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const units = useSettings().data?.units
  // The race plan is one of the reads the service worker keeps; a goal with none (5 km, no goal)
  // keeps the plain header.
  const race = useRacePlan()
  const phoneCopy = usePhoneCopy(race.data)
  const raceNamed = hasRacePlan(race.data) ? (race.data?.plan ?? race.data?.road ?? null) : null
  // Only a plan that has sessions has revisions with a diff to show.
  const revisions = usePlanRevisions({ enabled: (plan.data?.generatorVersion ?? 1) >= 2 })
  // The server's day is asked for only when an update could be worth a strip.
  // A runner with no plan reads it for the first step too (FH1a), the one answer Today shows.
  const serverToday = useToday({
    enabled:
      plan.data === null ||
      (revisions.data ?? []).some(
        (revision) =>
          revision.reason === 'weekly' &&
          revision.auto &&
          revision.undo.undoneAt === null &&
          revision.diff !== null &&
          !revision.diff.empty,
      ),
  }).data
  const update = latestUpdate(revisions.data, serverToday)
  const changedSessions = new Set(
    update === null
      ? []
      : visibleLines(update)
          .filter((line) => line.change !== 'removed')
          .map((line) => line.externalId),
  )

  if (loadView === 'failed' || loadView === 'retrying') {
    return (
      <>
        <PageHeader title="Plan" />
        <ErrorState
          subject="The plan"
          onRetry={loads.retry}
          error={loads.error}
          retrying={loadView === 'retrying'}
        />
      </>
    )
  }
  if (plan.data === undefined || goals.data === undefined) {
    return (
      <>
        <PageHeader title="Plan" />
        <Skeleton lines={5} />
      </>
    )
  }

  const eligible = planGoals(goals.data)
  const firstAction = serverToday?.coach.firstAction

  if (plan.data === null) {
    return (
      <>
        <PageHeader title="Plan" />
        {eligible.length === 0 ? (
          <EmptyState
            title="No plan yet. Choose a goal race, then generate weekly targets."
            body="A plan needs a goal race with a distance. Each week then lists its sessions by day."
            preview={<EmptyPreview columns={['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']} />}
            action={
              <Link to="/goals" className={styles.linkButton}>
                Add goal
              </Link>
            }
          />
        ) : (
          <>
            <EmptyState title={firstActionTitle(firstAction, units ?? 'mi')} />
            <FirstActionLine firstAction={firstAction} units={units ?? 'mi'} />
            {notice.data?.required === true ? (
              <PlanNotice notice={notice.data} />
            ) : (
              <GenerateForm goals={eligible} />
            )}
          </>
        )}
      </>
    )
  }

  // Version-1 plans carry no sessions; their weekly review logic is unchanged.
  const hasSessions = plan.data.generatorVersion >= 2
  const sessions = hasSessions ? plan.data.sessions : []
  const openSession = sessions.find((s) => s.id === openSessionId)
  // "Plan settings" in the header: scroll to the panels under the week table and focus the first
  // heading there (the wrapper itself when it holds none), so the next Tab reaches their buttons.
  const goToSettings = () => {
    const target = settings.current
    if (target === null) return
    const heading = target.querySelector<HTMLElement>('h2, summary') ?? target
    heading.tabIndex = -1
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    heading.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' })
    heading.focus({ preventScroll: true })
  }

  return (
    <>
      <PageHeader
        title="Plan"
        titleRef={title}
        context={
          // Held until the race read settles (data or error), so the line is not swapped after it shows.
          race.isPending ? undefined : raceNamed === null ? (
            `${plan.data.name}. Race week of ${formatShortDate(plan.data.raceWeekStart)}.`
          ) : (
            <>
              {planRaceContextText(
                {
                  name: raceNamed.name,
                  date: raceNamed.date,
                  daysToRace: raceNamed.daysToRace,
                },
                phoneCopy,
                units ?? 'km',
              )}{' '}
              <Link to="/race" className={styles.raceLink}>
                {raceOpenText(units ?? 'km')}
              </Link>
            </>
          )
        }
        actions={
          hasSessions ? (
            <>
              <Button variant="quiet" onClick={goToSettings}>
                {planSettingsLabel()}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setNotFull(true)
                }}
              >
                Not 100%
              </Button>
            </>
          ) : (
            // A version-1 plan has no plan shape panel to hold the action.
            <Button
              variant="secondary"
              onClick={() => {
                setRegenerating(true)
              }}
            >
              Regenerate plan
            </Button>
          )
        }
      />
      {hasSessions ? <PlanWindows /> : null}
      {update !== null && update.seenAt === null ? (
        <UpdateStrip
          revision={update}
          units={units ?? 'mi'}
          tz={serverToday?.tz ?? 'UTC'}
          titleRef={title}
        />
      ) : null}
      <SeasonStrip
        plan={plan.data}
        onSelectWeek={(weekStart) => {
          setReveal({ weekStart })
        }}
      />
      {hasSessions ? <PlanWarnings plan={plan.data} onWhy={setWhy} /> : null}
      <ChangedSessions.Provider value={changedSessions}>
        <PlanTable
          plan={plan.data}
          sessions={sessions}
          reveal={reveal}
          onOpenSession={setOpenSessionId}
        />
      </ChangedSessions.Provider>
      {hasSessions ? <WristStrip sessions={sessions} /> : null}
      {hasSessions ? (
        <PlanOverview
          anchor={settings}
          plan={plan.data}
          onWhy={setWhy}
          onUpdate={() => {
            setUpdating(true)
          }}
          onRebuild={() => {
            setRebuilding(true)
          }}
        />
      ) : null}
      {openSession !== undefined ? (
        <SessionSheet
          key={openSession.id}
          session={openSession}
          onClose={() => {
            setOpenSessionId(null)
          }}
        />
      ) : null}
      <WhyDrawer
        explain={why?.explain}
        rules={why?.rules ?? []}
        open={why !== null}
        onClose={() => {
          setWhy(null)
        }}
      />
      {notFull ? (
        <NotFullSheet
          onClose={() => {
            setNotFull(false)
          }}
        />
      ) : null}
      {updating ? (
        <ReplanSheet
          onClose={() => {
            setUpdating(false)
          }}
        />
      ) : null}
      {rebuilding ? (
        <RebuildSheet
          plan={plan.data}
          onStartNew={() => {
            setRebuilding(false)
            setRegenerating(true)
          }}
          onClose={() => {
            setRebuilding(false)
          }}
        />
      ) : null}
      {regenerating ? (
        <Sheet
          open
          title={hasSessions ? rebuildText('rebuild.new-plan.title') : 'Regenerate plan'}
          onClose={() => {
            setRegenerating(false)
          }}
        >
          <p className={styles.explain}>
            {hasSessions ? 'Starting a new plan builds it' : 'Regenerating builds a new plan'} from
            today. This plan is kept, and you can bring it back from <Link to="/goals">Goals</Link>.
            Edited weeks are not carried over. Reviews are kept.
          </p>
          {eligible.length === 0 ? (
            <p className={styles.explain}>
              No goal is open for planning. <Link to="/goals">Add a goal</Link> first.
            </p>
          ) : (
            <GenerateForm
              goals={eligible}
              initialGoalId={plan.data.goalId}
              initialLoad={plan.data.load?.requested}
              initialCycle={plan.data.recoveryCycle}
              initialMethod={plan.data.method?.requested}
              initialStrength={
                'strengthSessionsInUse' in plan.data
                  ? (plan.data.strengthSessionsInUse ?? plan.data.strengthSessions)
                  : plan.data.strengthSessions
              }
              held={planShapeHold(plan.data.method, plan.data.load)}
              onDone={() => {
                setRegenerating(false)
              }}
            />
          )}
        </Sheet>
      ) : null}
    </>
  )
}
