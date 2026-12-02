# 0007. The weekly re-plan stays automatic, and every re-plan is visible and undoable

Status: Accepted 2026-10-23 (#546)

## Context

The rewrite design (`docs/superpowers/specs/2026-10-21-running-app-rewrite-design.md`, section 2)
lists as an anti-goal "any automatic change to a training target without the owner's decision".
The scheduler already re-plans every active version-2 plan on Monday at 03:00 local time
(`REPLAN_SLOT` in `server/jobs/scheduler.ts`) and writes a `PlanRevision` with week-level field
changes, which the Plan page lists in a collapsed "What changed" panel. Nothing tells the runner a
change happened, nothing shows which sessions moved, and nothing reverses it.

The phase 3 audit (2026-10-22) found that this adaptation is invisible, so the app reads as one that
does not adapt, and that the plan is about to be published to a watch (ADR 0008): a watch fed by a
plan that waits for acceptance goes stale whenever the runner does not open the app on Monday. The
owner's mandate is a self-adjusting coach.

Two designs for phase 3a (the explanations epic and the disruptions epic) each proposed a revision
model and an undo route for the same table. They differed in storage (full-row snapshots against a
row-level payload), in what blocks an undo (edits to touched rows against any newer revision) and in
safety (inform against refuse). One model is chosen here.

## Decision

The engine may re-plan on a schedule, when a review is saved and on request. Each re-plan, each
owner edit of a session and each disruption window is stored as a `PlanRevision` with a
session-level diff and a row-level undo payload: the rows the change created, the full rows it
deleted, the changed columns of rows it updated, and a content hash of each row's state after the
change. A what-if preview, built by the same code as the commit, shows the diff before any
owner-initiated change, undo included, is applied.

A revision can be undone in one action while all of these hold:

1. it is effective (has a payload, is not undone, is not itself an undo) and its plan is active;
2. it is younger than `revision.undoWindowDays` (7 days, a grade D default);
3. no session, week or rest window it created or changed has changed since (by content hash); a
   later change to other rows does not block it;
4. none of its sessions has been run or linked to an activity since;
5. no safety rule it cites (n-1 to n-4 in `research/engine-rules.md`) is still active, except that
   a rest window the runner reported can always be withdrawn;
6. the restored plan passes the plan quality checklist.

Undo restores sessions dated today or later and leaves the past as it is, except the back-dated
skips of a rest window that the undone revision created. An undo is itself a revision; it has no
undo of its own. Undo restores the plan, not the data: the next re-plan can make the same change
when the data still supports it, and the confirm text says so. Targets the owner set by hand (week
overrides) and rest windows are not overwritten by a re-plan; a re-plan may still lower a week below
an owner's target when a limit requires it (G6). Sessions the owner moved, adjusted (shortened or
swapped) or skipped are kept for `macroDesign.keepOwnerEditsDays` (14 days, a grade D default) from
today, and the rest of those weeks is planned around them; a session dated later is rebuilt with its
week, and the revision shows it and can be undone (`keptByReplan` in `shared/engine/index.ts`). A
rest window releases the edits that fall on a day it holds (rule J9). Each revision has one `seenAt`
marker, which Today, the Plan page and the weekly brief share.

Amended 2026-10-23 (phase 3a close review): the paragraph first said that moved, shortened and
skipped sessions "are not overwritten by a re-plan". The shipped rule has the 14-day horizon, which
the engine already carried when this ADR was written (#529), so the text is brought to the code.
The horizon is a default that no evidence picks (**Preference**: grade D). The anti-goal holds
beyond it (**Fact**: checked 2026-10-23 in `server/services/planEngine.ts` and `replan.ts`): the
rebuilt session is in the revision's diff and the undo payload is built from the rows written.

The anti-goal is amended to: "Any change to a training target that the owner cannot see and
reverse. Changes the engine makes on schedule are shown as revisions and can be undone; targets the
owner set by hand are kept unless a safety limit requires a lower week, and the change is shown as a
revision."

Reasons:

- **Rule:** `research/engine-rules.md` G6 ("Safety first") makes the more conservative rule win, so
  undo cannot restore load that n-1 to n-4 hold back.
- **Rule:** ADR 0005 and G1 keep every plan decision and every sentence about it deterministic; the
  diff text is built from templates over the stored diff, not by a model.
- **Fact:** the weekly re-plan already runs automatically (`REPLAN_SLOT` in
  `server/jobs/scheduler.ts`, checked 2026-10-22), so this decision adds visibility and reversal, not
  a new automatic behaviour.
- **Fact:** a re-plan rewrites only a handful of sessions once session identity keeps unchanged rows
  in place (design spec section 4.1), so a row-level payload is a few kilobytes per Monday; the
  full-row snapshot proposed in the explanations design was estimated at about 100 KB per Monday
  (phase 3a design review, 2026-10-22).
- **Fact:** the audit's Runna lens (2026-10-22, third-party reviews) reports that the most repeated
  complaint about that app is a plan that does not adjust after a disrupted week, and its Strava lens
  found no visible record of plan changes.
- **Opinion:** a change the runner can read and reverse in one tap costs less trust than a proposal
  that waits for acceptance; with a proposal, a runner who skips Monday trains on, and publishes to
  the watch, a plan that has gone stale.
- **Opinion:** blocking an undo only on the rows the update touched keeps Monday's undo available
  after the runner moves one session on Tuesday; the hash check, the safety rule and the checklist
  bound the risk of restoring rows next to changed ones.
- **Opinion:** comparing content hashes rather than `updatedAt` keeps a run being linked to a
  session (which updates the row) from reading as an edit; it is reported as its own reason.
- **Preference:** one-tap undo over per-change accept or decline, because the owner asked for a
  self-adjusting coach.
- **Preference:** a 7-day undo window; the length is a default, not a result.

Alternatives:

- **A weekly proposal that waits for acceptance.** Against (**Opinion**): the stale-watch case
  above. Against (**Fact**): every change is already bounded by the engine's limits G-1 to G-3 and
  the quality checklist, so a proposal adds a decision without adding safety.
- **Keep the silent weekly re-plan.** Against (**Rule**): the amended anti-goal. Against
  (**Opinion**): adaptation nobody sees reads as none.
- **Last-in-first-out undo (only the newest revision).** Against (**Opinion**): one later edit,
  however unrelated, would cancel the undo of a Monday update the runner has not opened yet.
- **Inform about an active safety flag but allow the undo.** Against (**Rule**): G6.
- **Full-plan snapshot per revision.** Against (**Fact**): the size estimate above; against
  (**Opinion**): restoring whole weeks would overwrite owner edits made after the update.
- **No undo window.** Against (**Opinion**): an undo weeks later restores sessions planned from
  data that no longer describes the runner; the touched-row rule alone does not bound that.
- **Per-field locks on targets.** Against (**Opinion**): configuration nobody sets, which the
  rewrite design lists as an anti-goal; a hand-set target is already kept.

## Consequences

- `PlanRevision` gains `auto`, `decision`, `diff`, `undo`, `undoneAt`, `undoneById`, `undoOf`,
  `seenAt` and `disruptionId`; existing rows get `auto` for weekly and break revisions and
  `seenAt = createdAt`, and have no diff and no undo.
- `computeReplan` (reads only), `applyReplan` and `recordPlanWrite` in `server/services/replan.ts`
  become the only way to write a re-plan or a revision; `replanActivePlan` keeps its signature as a
  wrapper. One `computeAction` builds both a preview and its commit.
- Re-plans write row-level changes through the session identity of the foundation epic, so unchanged
  sessions keep their ids and published workouts are updated rather than duplicated.
- Undo answers with a reason when refused: an edit to a touched row, a run linked since, an active
  safety rule, a failing checklist, an expired window, an archived plan or an earlier undo.
- A restart after the Monday slot no longer skips the week's update: a catch-up runs the re-plan when
  no weekly revision exists for the current week.
- The rewrite design's anti-goal and the training-engine design section 5 are edited in the same
  change as this ADR's acceptance.
- A change to the 14-day horizon is a change to `macroDesign.keepOwnerEditsDays` through
  `research-update`, and amends the Decision above.

## Addendum 2026-11-20

A re-plan after a reported window applies the J7 step-back once (owner decision 2026-11-20, "Cut once,
per the rules"): while a hold of the window explains the days since the last run (`breakHeldBy`), the
generator does not cut the typical week for the layoff (`afterBreak`) and `replanAnchor` carries on from
the plan being replaced. Rule J9 says the restart is "never applied twice to one break"; the weeks after
a hold had been cut by the hold and by the layoff, and moved at each Monday as the anchor switched
between the two.

## Addendum 2026-11-21

A week a window under 7 days took days from carries the flag `window-free-<n>`, the running minutes it
holds without the window (owner decision 2026-11-20, "Fix both", part b). The plan stores no other record
of a week already run, so the next re-plan reads the flag to enter that week in the ramp at its own figure
and not at the minutes the window left; a stored week of the plan without a flag is read at the minutes it
was planned at, at no more than the minutes run plus the minutes the window took. The weeks after the window
are then the weeks of the plan without it. This reverses, for windows under 7 days only, the choice of
2026-10-31 (RF2, rule J9) that the weeks after a window step from the last week run; a hold of 7 days or
more keeps the J7 share. The minutes inside the window are not added back to any day or week.

## Addendum 2026-11-24

The trim of the next quality session after a much harder run (design 4.3, `trimNextQuality` in
`server/services/execution.ts`) is a revision with reason `trim`, written by `recordPlanWrite` in the
transaction of the row it changes, with `auto` set. It had been a bare row update, so an earlier
revision that wrote the same session read it as edited since (check 3) and nothing could give the
row back. The trim now has its own diff and undo payload; undoing it restores the row, and the
earlier revision is then undoable again.

- **Fact:** the refusal was reproduced 2026-11-24 in `tests/api/execution.test.ts` (an earlier
  revision writes the session, a trim follows, the earlier revision is listed as not undoable and no
  revision names the trim).
- **Opinion:** recording the trim is better than reading a trimmed row as the engine's in the undo
  check. That reading would let the undo of the earlier revision overwrite the trim silently, with
  the evidence that called for it still standing, and it would add a second kind of row to the hash
  check; a revision keeps the one rule (a row changed since blocks the undo) and gives the runner
  the way out.

## Addendum 2026-12-02

A change of the plan's options for the same goal is a re-plan of the plan in force, not a new plan
(owner decision 2026-12-02, "Rebuild in place + preview"). The action is `rebuild`: the preview is
`POST /api/plan/preview` with `{ type: 'rebuild', settings }`, the commit is `POST /api/plan/rebuild`
with `{ settings, expectHash }` (`commitRebuild`, `server/services/planActions.ts`), and both call
`computeReplan` with `rebuild` set, then `applyReplan`, so `recordPlanWrite` stays the only writer of
a revision. The reason is `rebuild`, worded "Rebuilt from today". The settings are the five options
the Generate form offered that forced a regenerate: strength sessions (0, 1 or 2), recovery cycle
(`3:1`, `2:1` or `auto`), load, method and the intensity model (`polarized` only for a 5 to 10 km
goal, a 400 otherwise). The goal and its date are not settings: they belong to the goal.

- **Kept** (the stored plan's, as in any re-plan): the plan id and every session id and
  `externalId`; the weeks before the current Monday and the finished sessions of the current week;
  the revision log; the strength block's place (`pastStrengthBlock` reads the stored
  `strength-block` flags) and the recovery count (`keepCadenceAcrossReplan`), so a rebuild cannot
  restart either; the weekly decisions on stored revisions, `break-repeat` flags and part-week
  readings; rest windows, which keep holding their days; entered races; weeks whose target the
  runner set by hand or a review set, up to the usual limits; owner edits of a session for 14 days
  (the horizon above); the options the settings do not name.
- **Redrawn:** the weeks from the current Monday (targets, long run, run days, quality and strength
  session counts, recovery flags, phase), the sessions dated today or later, `Plan.options`
  (only the options that differ are stored), the params version, feasibility, warnings, checklist
  and one prediction refresh. A session that does not change keeps its id, so a published workout
  updates in place.
- **Released, and shown before the commit:** a week target the runner set by hand or a review set,
  when the new settings make a rule set that week's figure (a `2:1` cycle puts a recovery week on
  it). The week is written as the plan's own, the preview lists it (`releasedTargets`) and the undo
  restores the target and its note. Moving the recovery week around a hand-set target would be an
  engine change under rule E3; not made.
- **Data since the last update comes in too.** A rebuild is an update plus the new options. The
  preview counts how much of its diff a plain update would write (`fromData`), so the effect of
  the options reads apart from the effect of runs since Monday.
- **No-op:** a setting equal to the plan's option (an absent option reads as its default; `auto`
  equals no stored cycle) is not a change. With no change nothing is written, the preview has an
  empty diff and `noop: true`, and the commit answers `revision: null`, as `PUT /load` and
  `PUT /method` do for the position they already hold. A second identical rebuild is therefore a
  fixed point.
- **Hash:** `sha256` of the canonical JSON of the diff, the id of the newest revision, the runner's
  day and the settings. The week table, `releasedTargets` and `fromData` are not hashed. A commit
  whose hash differs, or that meets a revision written meanwhile (`StaleWrite`), answers 409
  `stale-preview` with the new preview in full. The commit path builds none of the preview-only
  facts, which would cost a second re-plan. Limit, as for `commitReplan`: the hash covers the diff
  and the head revision, not the stored rows, so a data change that moves nothing in the diff does
  not make it stale.
- **Undo:** `UndoPayload.setting` gains the keys `strengthSessions` (`before` 0, 1, 2 or null),
  `recoveryCycle` (`before` and `after` `'3:1'`, `'2:1'` or null for the plan's own choice) and
  `tidModel` (`'polarized'` or null), beside `loadAppetite` and `method`. A null is an absent key.
  Each holds only the options the rebuild changed. The undo puts `before` back with the rows, and
  is refused as edited since once the plan holds another value than `after` (`scopeUndo`), as for
  the two existing keys. A payload stored before this addendum has none of the keys and undoes as
  it did.
- **Revision readers:** the allowlists of weekly and review reasons do not name `rebuild`, so it
  cannot be read as a weekly update or a review. `revisionDiff` attributes a rebuild to the runner.

- **Fact:** the in-place side is pinned by `tests/unit/engine/rebuild-in-place.test.ts` on the twelve
  matrix athletes, on the day the plan is made and on the Wednesday after four weeks run as planned
  (checked 2026-12-02): a second rebuild changes nothing in 24 of 24 cases, and a strength change
  leaves past weeks, `strength-block` weeks and every run unchanged in all 24 x 3 cases.
  `REBUILD_REPORT=1` prints the comparison with a regenerate at week 4, which moved the strength
  block or the next recovery week for 11 of 12 athletes (measured 2026-12-02).
- **Fact:** `PUT /load` and `PUT /method` stay as shortcuts, and a rebuild of the load or the shape
  alone stores the same options and draws the same weeks as they do (`tests/api/plan-rebuild.test.ts`).
  Both writers of `options.method` now exist, so the two cannot differ.
- **Opinion:** one route family with the existing preview and hash beats a `PUT /api/plan/settings`
  that takes a preview flag. A second preview mechanism would sit beside the hash convention that
  re-plan, undo, adjust and the rest windows already share; the cost is one preview call before each
  commit, which the Update sheet already asks for.
- **Opinion:** keeping the hand-set target rule of an ordinary re-plan, and showing the one case
  that releases a target, is better than moving a recovery week around a target: it needs no
  engine change, and only a cycle change produces the case.
