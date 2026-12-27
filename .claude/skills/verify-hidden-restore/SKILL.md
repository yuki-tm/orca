---
name: verify-hidden-restore
description: Model-check how a hidden terminal's output is restored when its pane is shown again, and replay the result on the real code. Use before and after changing anything in terminal-pane/pty-connection/output-restore, the live-data callback, restore markers, the foreground deadline, the structural replay queue, or main's hidden-output gate (src/main/ipc/pty/delivery), and when hidden terminal output is lost, repeated, stale or stuck.
---

# Verify hidden terminal restore

While a terminal pane is hidden, main stops sending its output. When the pane is shown again, it asks main for a snapshot and replays it, and live output waits behind that restore. During the restore the pane can be hidden again, moved to another terminal or closed, and timers can fire. This skill checks the orders in which that can happen.

**The promise:** while a hidden terminal is being restored, its screen never silently loses, repeats or rolls back output, output that waits has a time limit, and only the terminal's current restore writes.

**The harm if it breaks:** a terminal silently shows wrong or missing output, and people act on it.

## Run it

From the worktree root:

```bash
node .claude/skills/verify-hidden-restore/scripts/check.mjs
```

- It takes about a minute or less. It needs the worktree's packages (`pnpm install`) and Java 11 or newer (`java` on the path, or `JAVA_HOME`). If your local instructions give a toolchain wrapper, put it in front of `node`.
- The first run downloads the TLA+ checker, TLC 1.7.4, to `out/verify-hidden-restore/tools` and compares it with a pinned SHA-256.
- To repeat single runs, add their names. `--wide` adds five larger scopes, about two more minutes.
- It exits with 0 when every run ends as expected, 1 when one does not, and 2 when it could not run.

There are two halves, and you need both. The **model** (`model/HiddenRestore.tla`) tries every order of steps within the bounds, but it cannot see an edit to the code. The **replays** (`replay/*.spec.ts`) run the real restore code and main's real gate with fake timers, in chosen orders (`restore-replay.spec.ts`), in 1,200 seeded random ones (`random-orders.spec.ts`) and in the orders of the known bugs (`known-findings.spec.ts`), but they do not try every order. So when you change the logic, run the check and also compare the model with your change.

## Does your change touch it?

Sync commit: `2c3bdb8e220`. The model was last confirmed to describe the code at this commit.

```bash
P=src/renderer/src/components/terminal-pane
git diff --stat 2c3bdb8e220 -- $P/pty-connection/output-restore $P/pty-connection/output \
  $P/pty-transport/delivery/terminal-stream-position.ts \
  src/renderer/src/lib/pane-manager/terminal-replay/terminal-structural-replay-coordinator.ts \
  src/main/ipc/pty/delivery src/main/ipc/pty/ipc/snapshot.ts ':!*.test.ts'
```

An empty result means that the covered code is the same. Otherwise look for the changed function here. Paths without a folder are in `pty-connection/output-restore`.

| Code                                                                                                                                                                              | In the model                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hidden-output-restore-request.ts`: `requestHiddenOutputRestoreIfNeeded` and its loop                                                                                             | `Request`, `AskSnapshot`, `OnReply`, `AfterReplay`, `Finish`, `Stale`                                                                              |
| `hidden-output-restore-progress.ts`: `HiddenOutputRestoreProgress` (what is owed, the running restore, its timers)                                                                | the fields of `pane`; `finishReplay` in `AfterReplay`, `needsSnapshotAfter` in `DeadlinePasses`, `reset` in `ClearRestore`, `abandon` in `Abandon` |
| `hidden-output-restore-queue.ts`, `hidden-output-restore-budget.ts`                                                                                                               | `pane.pending`, `pane.overflow`, `Queue`; `retryAttempts`, `abandonCycles`                                                                         |
| `hidden-output-restore-snapshot.ts`: `applyMainBufferSnapshot`, `ackHiddenOutputRestoreApplied`                                                                                   | `Apply`, `RunReplays`, `ReplayFinishes`, `Ack`                                                                                                     |
| `hidden-output-restore-images.ts`: `readSnapshotImages`                                                                                                                           | `Apply`, `ImageReadEnds`                                                                                                                           |
| `hidden-inline-image-redraw.ts`: `mustRestoreAgainForInlineImages`, `requestInlineImageRedraw`                                                                                    | `pictureOwed` in `AfterReplay`, `AskRedraw`                                                                                                        |
| `hidden-output-restore-drain.ts`: `armHiddenOutputRestoreForegroundDeadline`, `rearmHiddenOutputRestoreInsteadOfWarning`, `drainPendingLiveChunksAfterSnapshot`                   | `ArmDeadline`, `DeadlinePasses`, `Abandon`, `WritePending`                                                                                         |
| `hidden-output-restore-abandon.ts`: `abandonHiddenOutputRestoreAndDrainPendingForeground`                                                                                         | `Abandon`                                                                                                                                          |
| `hidden-output-restore-state.ts`: `markHiddenOutputRestoreNeeded`, `markHiddenOutputRestoreAfterGap`, `scheduleHiddenOutputRestoreDeferredRetry`, `clearHiddenOutputRestoreState` | `MarkNeeded`, `OnSentinel`, `ScheduleRetry`, `RetryIsDue`, `ClearRestore`                                                                          |
| `hidden-output-restore-chunk.ts`: `queueLiveChunkDuringRestore`, `getChunkDataAfterSnapshot`, `reconcileChunkAgainstRestoredSnapshot`                                             | `Queue`, `Slice`, `Reconcile`                                                                                                                      |
| `hidden-output-flood-repaint.ts`, `restore-flood-cooldown.ts`: `isForegroundRestoreBackpressureContext`, `noteHiddenOutputRestoreFloodBackpressure`, `RestoreFloodCooldown`       | `Backpressure`, `NoteFlood`, `FloodRepaintIsDue`, `FloodSuppressionEnds`                                                                           |
| `hidden-unhide-snapshot-coverage.ts`: `handleUnhideRestoreBackpressure`, `repairUnhandledMarker`                                                                                  | `OnUnhideBackpressure`, `Finish`                                                                                                                   |
| `hidden-output-tail-replay.ts`: `canContinueFromHiddenTail`, `replayHiddenOutputTail`                                                                                             | `TailContinues`, `OnMarker`                                                                                                                        |
| `restored-snapshot-baseline.ts`: `set`, `clear`, `advanceTo`, `reconcile`, `covers`                                                                                               | `SetBaseline`, `ClearBaseline`, `Expect`, `Reconcile`, `OnMarker`                                                                                  |
| `hidden-drop-episodes.ts`                                                                                                                                                         | `latestEpisode`, `disclosed` and `lostPicture` of `pane`                                                                                           |
| `../output/foreground-output-refresh.ts`: `syncHiddenRendererPtyDelivery`                                                                                                         | `PaneIsHidden`, `PaneIsRevealed`                                                                                                                   |
| `../output/model-restore-needed-subscription.ts`                                                                                                                                  | `OnMarker`, `MarkGap`                                                                                                                              |
| `../output/live-data-callback.ts`: `dataCallback`                                                                                                                                 | `OnData`, `TakeLive`, `OnSentinel`                                                                                                                 |
| `pty-transport/delivery/terminal-stream-position.ts`: `admit`                                                                                                                     | `Admit`, `GapReset`                                                                                                                                |
| `terminal-structural-replay-coordinator.ts`                                                                                                                                       | `RunReplays`, `OtherRebuildStarts`, `OtherRebuildFinishes`                                                                                         |
| `src/main/ipc/pty/delivery/pty-hidden-delivery-gate.ts`: `recordHiddenRendererPtyDataDrop`, `consumeHiddenRendererPtyDropMemory`, `unmarkHiddenRendererPty`                       | `RecordDrop`, `Ack`, `RevealInMain`                                                                                                                |
| `src/main/ipc/pty/delivery/hidden-transition.ts`: `updateHiddenRendererPtyClaim`, `dropHiddenPendingPtyData`, `keepQueriesForMountedPane`, `revealHiddenRendererPty`              | `HideInMain`, `RevealInMain`                                                                                                                       |
| `src/main/ipc/pty/delivery/pty-inline-image-output.ts`                                                                                                                            | the `draws` argument of `TerminalPrints` and `PaneIsHidden`                                                                                        |
| `src/main/ipc/pty/delivery/pending.ts`, `accept.ts`, `flush.ts`                                                                                                                   | `TerminalPrints`, `MainSendsOutput`, `MainQueueOverflows`                                                                                          |
| `src/main/ipc/pty/ipc/snapshot.ts`                                                                                                                                                | `MainAnswersSnapshot`                                                                                                                              |

One step in the model is the code between two waits: until the next `await`, timer or message.

## Read the result

Read every model result with the pstack `/statechart` skill. Each run leaves its model, settings and output in `out/verify-hidden-restore/runs/<run name>`. The replays leave `vitest.out` there.

Runs called `finding-…` and `broken-…` must break the promise. They show that each part of the promise can fail:

| Part                              | Meaning                                                                                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `NewerOutputStaysOnScreen`        | A snapshot never replaces newer output that was already shown.                                                                              |
| `OutputIsInOrder`                 | Nothing is shown twice or in the wrong order.                                                                                               |
| `OnlyTheCurrentTerminalIsWritten` | A restore never writes to another terminal or a closed pane.                                                                                |
| `EveryGapHasARepair`              | Missing output is on its way, being repaired, or disclosed by the "skipped hidden terminal output" banner.                                  |
| `WaitingOutputHasALimit`          | On a visible pane, output held behind a restore always has the deadline timer or the image read's own limit.                                |
| `LostPicturesAreAskedFor`         | No snapshot carries a picture that a program drew. A picture lost while hidden stays on record until the program is asked to draw it again. |

`ModelHasEnoughTasks` is not part of the promise. If it breaks, the run needs a larger `MaxTasks`.

When a run is `UNEXPECTED`:

1. **A model run breaks the promise.** Write its steps down in the code's words and script them in a replay with the rig in `replay/restore-rig.ts`, which joins the real pane code (`restore-pane.ts`) to a stand-in for main (`main-stand-in.ts`). Letters stand for output: the n-th character printed is the n-th letter, so the screen shows what is missing.
   - The real code shows the same wrong screen: a real bug. Report the steps and the harm. Do not weaken the promise.
   - The real code behaves: the model is wrong. Find the first step where the two differ, correct the model there, and run everything again.
2. **A `broken-…` or `finding-…` run stops breaking.** The check has lost its ability to see that bug. Find out why before you trust any pass.
3. **A replay of the promise fails.** The real code broke it. A random order prints its seed and steps. Undo your change to confirm that it is the cause.
4. **A replay in `known-findings.spec.ts` fails.** If you fixed that bug, see "Take a fixed bug off the list". Otherwise your change altered the bug: read the new screen.

## Known findings

The code breaks the promise in four ways. All four were replayed on the real code. The passing runs treat them as fixed (the constant `Fixes`), so that they do not hide a new bug. The replays pass while the bugs are there.

- **`abandoned-replay`: newer output disappears.** The pane is revealed, but another rebuild of the terminal holds the replay queue. Live output waits 750 ms, then the restore is abandoned and that output is shown. When the queue is free, the abandoned snapshot is replayed anyway and removes it. New output then follows a gap until the repaint, up to 2 s after the abandon or later if you are scrolled up. Cause: `hidden-output-restore-abandon.ts` gives the replay the new generation even if it has not started.
- **`repaint-during-restore`: a gap stays.** The pane is hidden and shown again while a restore runs, so the repair is left to the 2 s repaint. If the restore is still running then, the repaint only sets `hiddenRestore.needed`, and the end of that restore clears it. The gap stays until something else causes a restore. This needs a restore of more than 2 s.
- **`deadline-after-reveal`: output waits without a limit.** Live output waits, the pane is hidden, main has no snapshot, and the pane is shown again. The new restore starts without the 750 ms deadline, so the waiting output stays invisible until main answers or more output arrives.
- **`sentinel-during-restore`: a gap stays.** More output is dropped after a restore's snapshot, and the pane is hidden before main's drop notice arrives. The notice sets `hiddenRestore.needed` but does not call `requireFreshSnapshot()`, and the end of the restore clears `needed`. Two things make main send such a notice, and each has its own model run and replay:
  - Main's queue overflows.
  - A program's question to the terminal still waits in main's queue when the pane is hidden. Main keeps the question as a drop notice and drops the output behind it until the notice is sent. No flood is needed.

## What it covers

- **Bounds:** 3 numbered pieces of output, 2 hides, 3 restores alive at once, 2 waiting chunks, and in separate runs up to 2 unanswered snapshots, 1 queue overflow, 1 move to another terminal with closing, 1 other rebuild, a split without focus, a hidden tail, snapshots without images, lost pictures, and questions that wait when the pane is hidden. `--wide` goes to 4 outputs, 3 hides and 5 restores, and combines some of these. The code's counters are smaller in the model: 1 retry instead of 3, 1 re-arm instead of 5, and 2 loops instead of 3.
- **Assumptions:** messages from main arrive in order, snapshot answers too. Calls from the pane to main take effect at once. xterm draws a write at once. Each piece of output starts and ends outside an escape sequence. Moving to another terminal clears the restore state first, and a new terminal starts at the bottom, which lets a held repaint go. The deadline (750 ms) is longer than the image read (500 ms); a replay checks this.
- **Pictures:** the check ends where the pane asks the program to draw again (`requestRemoteProgramRedraw`). It does not cover whether the program does, the setting that turns pictures off, or a picture that main's overflowing queue drops on a visible pane, because main does not flag that one.
- **Not covered:** what the images look like or on which screen they land, escape sequences cut in half, a snapshot of another width, the user clearing the terminal, reattaching, xterm's own backlog, terminals on a paired Orca server, and whether a repair ends (only that one is under way). A pass covers the model and the replayed orders, not all of Orca.

## Update it

- **You changed covered logic on purpose:** change the matching operator, keep one step per wait, and run the check. If you removed or added a guard, add a `Broken` variant without it, and a run in `scripts/check.mjs` that names the part it must break. Then break the real code the same way for a moment: a replay must fail.
- **The sync commit:** move it forward, in both places above, only after you have compared the diff with the model and the check ends as expected. A green run alone is not enough, because the model does not read the code.

## Take a fixed bug off the list

Do this in the same change as the fix. `<name>` is the bug's name, for example `deadline-after-reveal`.

1. **The replays.** Run the check with your fix. The replays called `<name>: …` in `replay/known-findings.spec.ts` must now fail. If one still passes, the fix does not reach that order. Move them to `replay/restore-replay.spec.ts`, name them after the promise, and make them expect the complete screen (for `deadline-after-reveal`: the waiting output on the screen after 750 ms). They must fail without your fix.
2. **The model.** Search `model/HiddenRestore.tla` for `"<name>" \in Fixes`. Write there what your code does now. If you fixed it in another way than the model assumed, change the model to match your code. Keep the old logic behind `Broken = "<name>"`.
3. **The runs.** In `scripts/check.mjs`, remove the name from `FINDINGS`. Rename each run `finding-<name>…` to `broken-<name>…` and replace its `Fixes: without('<name>')` with `Broken: '<name>'`. It must still break the same part.
4. **Other runs that use the bug.** Search `scripts/check.mjs` for more uses of `without('<name>')`. Today there is one: `broken-deadline-runs-during-image-read` needs `abandoned-replay` unfixed. When that bug is fixed, the order cannot happen in the model any more. Remove that run and its `Broken` variant, and keep the replay "live output from before the image read still waits for the snapshot", which guards the same code.
5. **This file.** Remove the bug from "Known findings" and correct the number there. When the last one is gone, also remove the constant `Fixes`, `FINDINGS`, `without` and the message that prints them.
6. Run the check with `--wide`. A fix can open a new order. Then move the sync commit.
