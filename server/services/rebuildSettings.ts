// The options a rebuild from today changes, and what stays (ADR 0007, addendum 2026-12-02). A pure
// reading of the plan's stored options against the settings the runner asked for: which of them
// differ, the options to store, and the record an undo needs. An option that already holds the
// value asked for is not a change (absent options read as their defaults), so the same request
// twice writes nothing the second time, as `commitLoadSetting` and `commitMethod` do.
import type { EngineInput, RecoveryCycle } from '../../shared/engine/types.ts'
import type { RebuildOption, RebuildSettings } from '../../shared/types.ts'
import type { UndoPayload } from './replan.ts'

type Setting = NonNullable<UndoPayload['setting']>

export interface RebuildOutcome {
  /** The options whose asked value differs from the one the plan holds, in a fixed order. */
  changed: RebuildOption[]
  /** The plan's options as stored after the rebuild: only the changed options differ from before. */
  options: EngineInput['options']
  /** What an undo puts back; null when nothing changed. */
  setting: Setting | null
}

const heldCycle = (stored: EngineInput['options']): RecoveryCycle | null =>
  stored.recoveryCycle === '2:1' || stored.recoveryCycle === '3:1' ? stored.recoveryCycle : null

const heldTid = (stored: EngineInput['options']): 'polarized' | null =>
  stored.tidModel === 'polarized' ? 'polarized' : null

/**
 * The options of the plan with every setting asked for applied, changed or not: what the weeks are
 * drawn with. `settleRebuild` then says which of them were changes.
 */
export function askedOptions(
  stored: EngineInput['options'],
  settings: RebuildSettings,
): EngineInput['options'] {
  const { recoveryCycle: _cycle, tidModel: _tid, ...rest } = stored
  const cycle =
    settings.recoveryCycle === undefined
      ? heldCycle(stored)
      : settings.recoveryCycle === 'auto'
        ? null
        : settings.recoveryCycle
  const tid = settings.tidModel === undefined ? heldTid(stored) : settings.tidModel
  return {
    ...rest,
    ...(cycle === null ? {} : { recoveryCycle: cycle }),
    ...(tid === 'polarized' ? { tidModel: 'polarized' as const } : {}),
    ...(settings.strengthSessions === undefined
      ? {}
      : { strengthSessions: settings.strengthSessions }),
    ...(settings.loadAppetite === undefined ? {} : { loadAppetite: settings.loadAppetite }),
    ...(settings.method === undefined ? {} : { method: settings.method }),
  }
}

/**
 * Which settings differ from the plan's options, the options to store and the undo record.
 * `defaultStrength` is what the plan reads when it stores no strength choice (`requestedStrength`).
 */
export function settleRebuild(
  stored: EngineInput['options'],
  settings: RebuildSettings,
  defaultStrength: number,
): RebuildOutcome {
  const changed: RebuildOption[] = []
  const options: EngineInput['options'] = { ...stored }
  const setting: Setting = {}

  if (
    settings.strengthSessions !== undefined &&
    settings.strengthSessions !== (stored.strengthSessions ?? defaultStrength)
  ) {
    changed.push('strengthSessions')
    options.strengthSessions = settings.strengthSessions
    setting.strengthSessions = {
      before: stored.strengthSessions ?? null,
      after: settings.strengthSessions,
    }
  }

  if (settings.recoveryCycle !== undefined) {
    const asked = settings.recoveryCycle === 'auto' ? null : settings.recoveryCycle
    if (asked !== heldCycle(stored)) {
      changed.push('recoveryCycle')
      if (asked === null) delete options.recoveryCycle
      else options.recoveryCycle = asked
      setting.recoveryCycle = { before: heldCycle(stored), after: asked }
    }
  }

  if (settings.tidModel !== undefined) {
    const asked = settings.tidModel === 'polarized' ? 'polarized' : null
    if (asked !== heldTid(stored)) {
      changed.push('tidModel')
      if (asked === null) delete options.tidModel
      else options.tidModel = asked
      setting.tidModel = { before: heldTid(stored), after: asked }
    }
  }

  if (
    settings.loadAppetite !== undefined &&
    settings.loadAppetite !== (stored.loadAppetite ?? 'steady')
  ) {
    changed.push('loadAppetite')
    options.loadAppetite = settings.loadAppetite
    setting.loadAppetite = { before: stored.loadAppetite ?? null, after: settings.loadAppetite }
  }

  if (settings.method !== undefined && settings.method !== (stored.method ?? 'default')) {
    changed.push('method')
    options.method = settings.method
    setting.method = { before: stored.method ?? null, after: settings.method }
  }

  return { changed, options, setting: changed.length === 0 ? null : setting }
}
