import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useCallback, useRef } from 'react'
import type { EngineInput, LoadAppetite, PresetId } from '../../shared/engine/types.ts'
import type {
  AdjustResult,
  ArchivedPlanView,
  GeneratePreview,
  LoadSettingResult,
  MethodChangeResult,
  RaiseResult,
  PlanAction,
  PlanAdjustment,
  PlanGuardView,
  PlanPreview,
  PlanRevisionView,
  PlanSession,
  PlanWeek,
  PlanWithSessions,
  RebuildResult,
  RebuildSettings,
  RestorePlanResult,
  SessionWorkoutView,
  UndoResult,
} from '../../shared/types.ts'
import {
  ApiError,
  api,
  fieldErrors,
  invalidateNewPlan,
  invalidatePlanReaders,
  keys,
  NEW_PLAN_KEYS,
} from './client.ts'

export interface GeneratePlanRequest {
  goalId: string
  baselineRunMin?: number
  startDate?: string
  strengthPreference?: 0 | 1 | 2
  /** Version-2 engine options: recovery cycle, strength sessions, TID model, load setting, method preset. */
  options?: EngineInput['options']
  /** The hash of the preview the runner read; a plan that moved since answers 409 `stale-preview`. */
  expectHash?: string
}

export interface PlanWeekPatch {
  targetRunMin?: number
  longRunMin?: number
  day2Min?: number | null
  runDays?: number
  strengthSessions?: number
  focus?: string
  overrideNote?: string | null
}

/**
 * The active plan, or null before one is generated. Version-2 plans carry sessions, feasibility,
 * warnings, the checklist and zones; a version-1 plan has empty sessions.
 */
export function usePlan(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [keys.plan],
    queryFn: () => api<PlanWithSessions | null>('GET', '/plan'),
    enabled: options.enabled ?? true,
  })
}

/**
 * Every revision of the active plan, newest first: the "What changed" list. A surface that shows it
 * only on request (Today's change sheet) asks for it once it is open.
 */
export function usePlanRevisions(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [keys.planRevisions],
    queryFn: () => api<PlanRevisionView[]>('GET', '/plan/revisions'),
    enabled: options.enabled ?? true,
  })
}

/**
 * What undoing a revision would do, from the code that commits it: the diff it restores, the guards
 * and the reasons it would be refused. Writes nothing; the hash goes back with the commit.
 */
export function usePreviewUndo() {
  return useMutation({
    mutationFn: (revisionId: string) =>
      api<PlanPreview>('POST', '/plan/preview', { type: 'undo', revisionId }),
  })
}

/** The cache key of the preview of one action. It sits under the plan's key, beside the dry runs. */
export function planPreviewKey(action: PlanAction | null) {
  return [keys.plan, 'preview', action] as const
}

/**
 * Whether a query holds a preview or a dry run. A write that has just applied what such a query
 * showed leaves it alone: asked again, it would read "nothing to change".
 */
export function isPreviewQuery(queryKey: readonly unknown[]): boolean {
  return queryKey[0] === keys.plan && (queryKey[1] === 'preview' || queryKey[1] === 'adjust')
}

/**
 * What an action would do, from the code that commits it (`POST /api/plan/preview`): the diff, a
 * summary, the warnings, why it cannot be applied, and the hash the commit sends back as
 * `expectHash`. Writes nothing. Nothing is asked for without an action, and a result is not kept
 * once the sheet that asked for it is gone.
 */
export function usePlanPreview(action: PlanAction | null) {
  return useQuery({
    queryKey: planPreviewKey(action),
    queryFn: () => api<PlanPreview>('POST', '/plan/preview', action),
    enabled: action !== null,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** The newer preview a 409 `stale-preview` carries, or null for any other answer. */
export function stalePreviewOf(details: unknown): PlanPreview | null {
  if (!isRecord(details) || details['code'] !== 'stale-preview') return null
  const preview = details['preview']
  return isRecord(preview) && typeof preview['hash'] === 'string'
    ? (preview as unknown as PlanPreview)
    : null
}

/**
 * What a failed request means for the preview the runner was reading: the plan moved (`stale`, with
 * the new preview), a guard or the plan checks refuse the action (`refused`, `blocked`), the body was
 * not accepted (`invalid`, by field), the server was not reached (`offline`), or something else.
 */
export type CommitFailure =
  | { kind: 'stale'; preview: PlanPreview }
  | { kind: 'refused'; message: string; guards: PlanGuardView[] }
  | { kind: 'blocked'; message: string }
  | { kind: 'invalid'; message: string; fields: Record<string, string> }
  | { kind: 'offline' }
  | { kind: 'error'; message: string }

export function commitFailure(error: unknown): CommitFailure {
  if (!(error instanceof ApiError)) return { kind: 'error', message: 'Something went wrong.' }
  if (error.status === 0) return { kind: 'offline' }
  if (error.status === 409) {
    const preview = stalePreviewOf(error.details)
    if (preview !== null) return { kind: 'stale', preview }
    const guards = isRecord(error.details) ? error.details['guards'] : undefined
    if (Array.isArray(guards)) {
      return { kind: 'refused', message: error.message, guards: guards as PlanGuardView[] }
    }
    return { kind: 'blocked', message: error.message }
  }
  if (error.status === 422) return { kind: 'blocked', message: error.message }
  if (error.code === 'validation') {
    return { kind: 'invalid', message: error.message, fields: fieldErrors(error) }
  }
  return { kind: 'error', message: error.message }
}

/**
 * Undoes a revision the preview was made for. A 409 carries `reasons` or a newer preview
 * (`stale-preview`); a 422 carries the checklist the restored plan fails. A success changes the plan
 * and the revision list, and the brief, the athlete state and Today read both. An undo can restore
 * or withdraw a rest window, and it moves the plan targets that the reviews read, so the window list
 * and the reviews are refreshed as they are after any other change to the plan.
 */
export function useUndoRevision() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, expectHash }: { id: string; expectHash: string }) =>
      api<UndoResult>('POST', `/plan/revisions/${encodeURIComponent(id)}/undo`, { expectHash }),
    // Undoing a window withdraws it, so the banner reads the windows again.
    onSuccess: () => invalidatePlanReaders(queryClient),
  })
}

/**
 * Stamps revisions as seen (the one marker Today, the Plan page and the brief share). Returns a
 * function that sends each id once for the life of the component and refreshes what shows the
 * marker; the answer is 204 and idempotent, so a lost request is repaired by the next open. A caller
 * that waits on the answer (a close control) passes callbacks, which run only while it is mounted.
 */
export interface MarkSeenCallbacks {
  /** Called when the stamp was stored, before the refetch of what shows the marker has finished. */
  onSuccess?: () => void
  onFailed?: () => void
}

export function useMarkRevisionsSeen(): (
  ids: readonly string[],
  callbacks?: MarkSeenCallbacks,
) => void {
  const queryClient = useQueryClient()
  const sent = useRef(new Set<string>())
  const mutation = useMutation({
    mutationFn: (ids: string[]) =>
      Promise.all(
        ids.map((id) => api<undefined>('POST', `/plan/revisions/${encodeURIComponent(id)}/seen`)),
      ),
    // The refetch is not awaited: a caller's `onSuccess` must not wait on a slow or failing read.
    onSuccess: () => {
      for (const key of [keys.planRevisions, keys.brief, keys.today]) {
        void queryClient.invalidateQueries({ queryKey: [key] })
      }
    },
    // Nothing is shown for a failure: the marker stays, and the next open sends the ids again.
    onError: (_error, ids) => {
      for (const id of ids) sent.current.delete(id)
    },
  })
  const { mutate } = mutation
  return useCallback(
    (ids: readonly string[], callbacks?: MarkSeenCallbacks) => {
      const fresh = ids.filter((id) => !sent.current.has(id))
      if (fresh.length === 0) return
      for (const id of fresh) sent.current.add(id)
      mutate(fresh, { onSuccess: callbacks?.onSuccess, onError: callbacks?.onFailed })
    },
    [mutate],
  )
}

/** The plans a newer one replaced (up to five), with whether each can be restored. */
export function useArchivedPlans() {
  return useQuery({
    queryKey: [keys.planArchived],
    queryFn: () => api<ArchivedPlanView[]>('GET', '/plan/archived'),
  })
}

/** Brings an archived plan back as the active plan, and its goal as the active goal. */
export function useRestorePlan() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      api<RestorePlanResult>('POST', `/plan/archived/${encodeURIComponent(id)}/restore`),
    onSuccess: () => invalidateNewPlan(queryClient),
  })
}

/**
 * Re-plans from the updated state; the past and completed sessions stay. `expectHash` is the hash of
 * the preview the runner read: a plan that has moved since answers 409 with a newer preview.
 */
export function useReplan() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (expectHash?: string) =>
      api<PlanRevisionView>(
        'POST',
        '/plan/replan',
        expectHash === undefined ? undefined : { expectHash },
      ),
    onSuccess: () => invalidatePlanReaders(queryClient, isPreviewQuery),
  })
}

/**
 * Changes the load setting of the plan (`PUT /api/plan/load`): the server stores the position and
 * draws the weeks ahead again with it, as one revision. The readers of the plan are read again
 * (`invalidatePlanReaders`): the panel, the weeks, the revision list, the brief and Today follow
 * the plan.
 */
export function useChangeLoadSetting() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (loadAppetite: LoadAppetite) =>
      api<LoadSettingResult>('PUT', '/plan/load', { loadAppetite }),
    onSuccess: () => invalidatePlanReaders(queryClient, isPreviewQuery),
  })
}

/**
 * Changes the method preset of the plan (`PUT /api/plan/method`): the server stores the preset and
 * draws the weeks after the current one again with it, as one revision that undoes like any other.
 * The readers of the plan are read again (`invalidatePlanReaders`): the panel, the weeks, the
 * revision list, the brief and Today follow the plan.
 */
export function useChangeMethod() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (method: PresetId) => api<MethodChangeResult>('PUT', '/plan/method', { method }),
    onSuccess: () => invalidatePlanReaders(queryClient, isPreviewQuery),
  })
}

/** The action whose preview the Rebuild from today sheet reads: the settings that differ from the plan's. */
export function rebuildAction(settings: RebuildSettings): PlanAction {
  return { type: 'rebuild', settings }
}

/**
 * Rebuilds the weeks from today with new settings, for the same goal (`POST /api/plan/rebuild`): one
 * revision that undoes like any other, or `revision: null` when no setting differed from the plan's.
 * `expectHash` is the hash of the preview the runner read; a plan that has moved since answers 409
 * with a newer preview (`commitFailure`). The readers of the plan are read again, as after any
 * other re-plan; the preview the runner just applied is left alone.
 */
export function useRebuildPlan() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ settings, expectHash }: { settings: RebuildSettings; expectHash: string }) =>
      api<RebuildResult>('POST', '/plan/rebuild', { settings, expectHash }),
    onSuccess: () => invalidatePlanReaders(queryClient, isPreviewQuery),
  })
}

/**
 * The runner's yes to the offer to raise the plan to match recent weeks (`POST /api/plan/raise`,
 * rule E7): one re-plan and one revision that undoes like any other. `weekStart` and `raisedMin` are
 * the week and figure the offer showed; the server refuses (409) when either no longer stands. The
 * readers of the plan are read again, the reviews included, so the offer goes.
 */
export function useRaisePlan() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: {
      weekStart: string
      fromWeek: string
      currentMin: number
      raisedMin: number
    }) => api<RaiseResult>('POST', '/plan/raise', body),
    onSuccess: () => invalidatePlanReaders(queryClient, isPreviewQuery),
    // a refused yes means the offer on screen is out of date: read it again
    onError: (error) => {
      if (error instanceof ApiError && (error.status === 409 || error.status === 400)) {
        void invalidatePlanReaders(queryClient, isPreviewQuery)
      }
    },
  })
}

/** What a dry run of an owner edit says: the guards, the diff and the hash the commit sends back. */
export type AdjustPreview = Pick<AdjustResult, 'allowed' | 'guards' | 'diff' | 'hash'>

/** The newer preview of a stale commit, in the shape of a dry run. */
export function adjustPreviewOf(preview: PlanPreview): AdjustPreview {
  return {
    allowed: !preview.blocked,
    guards: preview.guards,
    diff: preview.diff,
    hash: preview.hash,
  }
}

/** The cache key of one dry run. It sits under the plan's key, beside the previews. */
export function adjustPreviewKey(sessionId: string, adjustment: PlanAdjustment | null) {
  return [keys.plan, 'adjust', sessionId, adjustment] as const
}

/**
 * The live dry run of an owner edit of one session (`POST /api/plan/sessions/:id/adjust` with
 * `dryRun`): the guards that would refuse or qualify it, and the diff it would write. Writes
 * nothing. Nothing is asked for without an adjustment, and a result is not kept once the control
 * that asked for it is gone.
 */
export function useAdjustPreview(sessionId: string, adjustment: PlanAdjustment | null) {
  return useQuery({
    queryKey: adjustPreviewKey(sessionId, adjustment),
    queryFn: async (): Promise<AdjustPreview> => {
      const { allowed, guards, diff, hash } = await api<AdjustResult>(
        'POST',
        `/plan/sessions/${encodeURIComponent(sessionId)}/adjust`,
        { adjustment, dryRun: true },
      )
      return { allowed, guards, diff, hash }
    },
    enabled: adjustment !== null,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

/**
 * Applies an owner edit of one session that a dry run was made for. A 409 carries `details.guards`
 * when a guard now refuses it, or a newer preview (`stale-preview`) when the plan moved.
 */
export function useAdjustSession() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      adjustment,
      expectHash,
    }: {
      id: string
      adjustment: PlanAdjustment
      expectHash: string
    }) =>
      api<AdjustResult>('POST', `/plan/sessions/${encodeURIComponent(id)}/adjust`, {
        adjustment,
        expectHash,
      }),
    onSuccess: () => invalidatePlanReaders(queryClient, isPreviewQuery),
  })
}

/** Links, relinks (`activityId`) or unlinks (`null`) the activity that fulfils a session. */
export function useLinkPlanSession() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, activityId }: { id: string; activityId: string | null }) =>
      api<PlanSession>('POST', `/plan/sessions/${encodeURIComponent(id)}/link`, { activityId }),
    // The session the run fulfils counts as done on the plan, the watch status and Today, and a
    // changed session that now has a run linked can no longer be undone (the brief's undo).
    onSuccess: () =>
      invalidatePlanReaders(queryClient, undefined, [keys.activities, keys.activityDetail]),
  })
}

/**
 * What the session sheet shows of a session's workout: the targets as the resolver gives them
 * today (current zones, the day's heat), whether readiness eased the day for the watch, and
 * whether the workout file can be made. The key sits under the plan's, so every change to the plan
 * reads it again.
 */
export function useSessionWorkout(sessionId: string) {
  return useQuery({
    queryKey: [keys.plan, 'workout', sessionId],
    queryFn: () =>
      api<SessionWorkoutView>('GET', `/plan/sessions/${encodeURIComponent(sessionId)}/workout`),
  })
}

/**
 * Generates a plan for a goal. A new plan replaces the old one, so everything that reads the plan
 * is read again (`invalidatePlanReaders`), and so are the goals (the plan's goal becomes the active
 * goal), the archived plans (the old plan is archived) and the predictions.
 */
export function useGeneratePlan() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (request: GeneratePlanRequest) =>
      api<PlanWithSessions>('POST', '/plan/generate', request),
    // The server's gate (FS1): a refused first plan reads the notice again, and the plan page turns
    // into the notice.
    onError: () => queryClient.invalidateQueries({ queryKey: [keys.planNotice] }),
    onSuccess: () => {
      const awaitedHere = (queryKey: readonly unknown[]) =>
        queryKey[0] === keys.plan || queryKey[0] === keys.reviews
      // Only the plan and its reviews are awaited (the call below). Once the plan arrives the page
      // swaps the form out, and the caller's success callback (the toast) only runs if this promise
      // settles before that unmount, so the other refetches (Today, the goals, the watch status)
      // run on their own.
      void invalidatePlanReaders(queryClient, awaitedHere, NEW_PLAN_KEYS)
      return Promise.all(
        [keys.plan, keys.reviews].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
      )
    },
  })
}

/**
 * What a generate would build and what it would replace (`POST /api/plan/generate/preview`): the
 * weeks, the plan it archives and a hash to send back with the generate. It writes nothing, so it
 * invalidates nothing.
 */
export function useGeneratePreview() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (request: Omit<GeneratePlanRequest, 'expectHash'>) =>
      api<GeneratePreview>('POST', '/plan/generate/preview', request),
    // The server's gate (FS1) answers the preview too: a refused first plan reads the notice
    // again, and the plan page turns into the notice.
    onError: () => queryClient.invalidateQueries({ queryKey: [keys.planNotice] }),
  })
}

/** The newest archived plans, read afresh: the one a generate just replaced is among them. */
export function fetchArchivedPlans(queryClient: QueryClient): Promise<ArchivedPlanView[]> {
  return queryClient.fetchQuery({
    queryKey: [keys.planArchived],
    queryFn: () => api<ArchivedPlanView[]>('GET', '/plan/archived'),
    staleTime: 0,
  })
}

/**
 * Saves the owner's edit of one week. The readers of the plan are read again
 * (`invalidatePlanReaders`), as after any other change to it: the reviews read the week's target,
 * and the revisions, the brief and Today follow the plan.
 */
export function useUpdatePlanWeek() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ weekStart, patch }: { weekStart: string; patch: PlanWeekPatch }) =>
      api<PlanWeek>('PUT', `/plan/weeks/${encodeURIComponent(weekStart)}`, patch),
    onSuccess: () => invalidatePlanReaders(queryClient),
  })
}
