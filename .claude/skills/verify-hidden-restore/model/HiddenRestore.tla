---------------------------- MODULE HiddenRestore ----------------------------
(* One terminal pane whose hidden output is restored from a snapshot.        *)
(* Output is numbered: 1 is the first character the terminal printed.        *)
(* `main` is the main process, `wire` its messages to the pane in order,     *)
(* `pane` the session's restore state objects, `tasks` the running restore    *)
(* loops, `replays` the pane's rebuild queue. A "picture" is an inline image  *)
(* that the terminal's program drew; no snapshot carries one.                *)
(* SKILL.md maps every operator to its function in the code.                 *)
EXTENDS Integers, Sequences, FiniteSets

CONSTANTS
  MaxOut,         \* characters the terminal prints
  MaxHides,       \* times the pane is hidden
  MaxTasks,       \* restore loops alive at once, outdated ones included
  MaxNulls,       \* snapshot requests main answers with nothing
  MaxCapDrops,    \* times main's own queue overflows
  MaxRebinds,     \* times the pane moves to another terminal
  MaxOthers,      \* other rebuilds of the same terminal that take the queue
  PendingCap,     \* chunks the pane keeps while a restore runs
  RetryMax, RearmMax, LoopMax,
  Images,         \* a snapshot names images, so the replay waits for them
  Pictures,       \* output that main drops may draw a picture
  KeptQueries,    \* output that waits when the pane hides may ask the terminal something
  TailReplay,     \* main keeps a short hidden tail to replay
  InactiveSplit,  \* the pane is not the focused split, so restores are spread
  CanDispose,
  Broken,         \* one broken variant of the code, or "none"
  Fixes           \* findings treated as fixed; the code today is {}

VARIABLES main, wire, pane, tasks, replays
vars == <<main, wire, pane, tasks, replays>>

Null == -1
Max(a, b) == IF a > b THEN a ELSE b
Min(a, b) == IF a < b THEN a ELSE b
Last(s) == s[Len(s)]
Range(s) == {s[i] : i \in 1..Len(s)}
Count(from, to) == [i \in 1..(to - from) |-> from + i]
TaskIds == 1..MaxTasks
NoTask == [phase |-> "none"]
NoLatch == [state |-> "none", episode |-> 0, tailStart |-> Null, picture |-> FALSE]
World == [m |-> main, w |-> wire, p |-> pane, t |-> tasks, r |-> replays]
Become(x) == /\ main' = x.m /\ wire' = x.w /\ pane' = x.p
             /\ tasks' = x.t /\ replays' = x.r

(* ---------------- main: gate, queue and markers ---------------- *)

SendMarker(x, reason, episode, tailStart, picture) ==
  [x EXCEPT !.w = Append(@, [kind |-> "marker", reason |-> reason, seq |-> x.m.out,
                             episode |-> episode, tailStart |-> tailStart,
                             picture |-> picture])]

\* recordHiddenRendererPtyDataDrop; tailStart is Null when the drop cannot be kept
RecordDrop(x, tailStart, keeps, draws) ==
  LET latch == x.m.latch IN
  IF latch.state = "unrevealed"
  THEN LET y == [x EXCEPT !.m.latch.picture = @ \/ draws,
                          !.m.lostPicture = IF draws THEN latch.episode ELSE @] IN
       IF latch.tailStart # Null /\ ~keeps
       THEN SendMarker([y EXCEPT !.m.latch.tailStart = Null],
                       "hidden-drop", latch.episode, Null, FALSE)
       ELSE y
  ELSE LET episode == x.m.nextEpisode
           start == IF keeps THEN tailStart ELSE Null
           y == [x EXCEPT !.m.nextEpisode = @ + 1,
                          !.m.lostPicture = IF draws THEN episode ELSE @,
                          !.m.latch = [state |-> "unrevealed", episode |-> episode,
                                       tailStart |-> start,
                                       picture |-> draws \/ latch.picture]]
       IN IF keeps THEN y ELSE SendMarker(y, "hidden-drop", episode, Null, FALSE)

\* consumeHiddenRendererPtyDropMemory
Ack(x, episode) ==
  IF \/ x.m.latch.state = "awaiting-paint" /\ x.m.latch.episode = episode
     \/ Broken = "ack-retires-any-episode" /\ x.m.latch.state # "none"
  THEN [x EXCEPT !.m.latch = NoLatch] ELSE x

\* revealHiddenRendererPty
RevealInMain(x, sealed) ==
  LET latch == x.m.latch
      shown == [x EXCEPT !.m.hidden = FALSE] IN
  IF latch.state = "none" THEN shown
  ELSE SendMarker(
    [shown EXCEPT !.m.latch = IF Broken = "issue-15504" THEN NoLatch
                              ELSE [latch EXCEPT !.state = "awaiting-paint", !.tailStart = Null]],
    "unhide", latch.episode, IF sealed THEN latch.tailStart ELSE Null, latch.picture)

OutputWaits == main.sent < main.out \/ main.capped

\* updateHiddenRendererPtyClaim; queries that waited stay queued as a drop sentinel
HideInMain(x, asks, draws) ==
  LET y == [x EXCEPT !.m.hidden = TRUE] IN
  IF OutputWaits
  THEN RecordDrop([y EXCEPT !.m.sent = x.m.out, !.m.capped = asks], Null, FALSE, draws)
  ELSE y

(* ---------------- pane: xterm and the stream position ---------------- *)

\* TerminalStreamPosition.admit then a write; a refused chunk leaves `ok` FALSE
Admit(x, c) ==
  LET p == x.p
      ok == \/ p.streamSeq = Null /\ c.from = 0
            \/ p.streamSeq # Null /\ p.streamExact /\ c.from <= p.streamSeq
            \/ c.whole
  IN [ok |-> ok,
      x |-> IF ok
            THEN [x EXCEPT !.p.streamSeq = c.to, !.p.streamExact = TRUE,
                           !.p.screen = @ \o Count(c.from, c.to),
                           !.p.newestShown = Max(@, c.to)]
            ELSE x]

GapReset(x) == [x EXCEPT !.p.streamExact = FALSE]

\* Everything main sent or dropped that is no longer on its way to the pane.
Arrived(x) ==
  LET data == {i \in 1..Len(x.w) : x.w[i].kind = "data"} IN
  IF data = {} THEN x.m.sent
  ELSE x.w[CHOOSE i \in data : \A j \in data : i <= j].from

(* ---------------- pane: restore bookkeeping ---------------- *)

ArmDeadline(x) ==
  LET p == x.p IN
  IF /\ ~p.disposed /\ p.deadline = "off" /\ p.visible /\ p.restorePty
     /\ (p.pending # <<>> \/ p.overflow)
  THEN [x EXCEPT !.p.deadline =
         IF \E t \in TaskIds : x.t[t].phase = "read" THEN "during-read" ELSE "armed"]
  ELSE x

ClearDeadline(x) == [x EXCEPT !.p.deadline = "off"]

\* noteHiddenOutputRestoreFloodBackpressure
NoteFlood(x) == [x EXCEPT !.p.suppressed = TRUE, !.p.floodTimer = "on"]

Backpressure(x) == x.p.visible /\ (x.p.inFlight # 0 \/ x.p.suppressed)

\* The program was asked to draw again, which covers every picture the pane heard of.
Redrawn(x) ==
  [x EXCEPT !.m.lostPicture = IF x.p.visible /\ @ <= x.p.latestEpisode THEN 0 ELSE @]

\* requestInlineImageRedraw
AskRedraw(x) ==
  IF ~x.p.lostPicture \/ x.p.floodTimer # "off" THEN x
  ELSE Redrawn([x EXCEPT !.p.lostPicture = FALSE])

ClearBaseline(x) ==
  [x EXCEPT !.p.baseline = Null, !.p.expected = Null, !.p.windowStart = Null]

SetBaseline(x, seq, windowStart) ==
  IF windowStart >= seq THEN ClearBaseline(x)
  ELSE [x EXCEPT !.p.baseline = seq, !.p.expected = seq, !.p.windowStart = windowStart]

Expect(x, seq) ==
  IF x.p.expected = Null THEN x ELSE [x EXCEPT !.p.expected = Max(@, seq)]

\* A generation change makes every running restore outdated.
Outdate(x) ==
  [x EXCEPT !.t = [t \in TaskIds |->
     IF @[t].phase = "none" THEN NoTask
     ELSE [@[t] EXCEPT !.current = FALSE, !.replayCurrent = FALSE]]]

\* getChunkDataAfterSnapshot; `from = to` when the snapshot covers the chunk
Slice(c, seq) ==
  IF seq = Null \/ seq <= c.from THEN c
  ELSE [from |-> Min(seq, c.to), to |-> c.to, whole |-> FALSE]

RECURSIVE WritePending(_, _, _)
\* Result: [x, skipped]
WritePending(x, chunks, seq) ==
  IF chunks = <<>> THEN [x |-> x, skipped |-> FALSE]
  ELSE LET c == Slice(Head(chunks), seq)
           y == Expect(x, c.to)
           a == IF c.from = c.to THEN [ok |-> TRUE, x |-> y] ELSE Admit(y, c)
           rest == WritePending(a.x, Tail(chunks), seq)
       IN [x |-> rest.x, skipped |-> ~a.ok \/ rest.skipped]

\* abandonHiddenOutputRestoreAndDrainPendingForeground
Abandon(x, quiet, snapshotPending, preserve) ==
  IF ~x.p.restorePty THEN x ELSE
  LET p == x.p
      asksAgain == ~quiet /\ snapshotPending
      rearmed == asksAgain /\ p.abandonCycles < RearmMax
      a == IF ~asksAgain THEN x
           ELSE IF rearmed
                THEN GapReset(NoteFlood([x EXCEPT !.p.abandonCycles = @ + 1]))
                ELSE [x EXCEPT !.p.abandonCycles = 0]
      kept(t) == /\ t = p.scrollRestore /\ x.t[t].valid
                 /\ ("abandoned-replay" \in Fixes => x.t[t].started)
      b == [Outdate(a) EXCEPT
             !.t = [t \in TaskIds |-> IF t \in TaskIds /\ @[t].phase # "none" /\ kept(t)
                                      THEN [@[t] EXCEPT !.replayCurrent = TRUE] ELSE @[t]],
             !.p.replaying = Null, !.p.replayingStart = Null, !.p.unhideSeq = Null,
             !.p.inFlight = 0, !.p.needed = FALSE, !.p.restorePty = FALSE,
             !.p.pending = <<>>, !.p.overflow = FALSE, !.p.fresh = FALSE,
             !.p.retryDeferred = FALSE, !.p.scheduled = FALSE, !.p.retryTimer = FALSE,
             !.p.deadline = "off", !.p.retryAttempts = 0]
      banner == ~quiet /\ ~rearmed
      c == IF banner
           THEN GapReset([Redrawn(b) EXCEPT !.p.floodTimer = "off",
                  !.p.disclosed = IF p.visible /\ p.latestEpisode # 0 THEN p.latestEpisode ELSE @,
                  !.p.told = IF p.visible THEN Max(@, Arrived(x)) ELSE @])
           ELSE IF ~rearmed /\ ~preserve THEN GapReset(b) ELSE b
      d == IF p.replaying = Null THEN c ELSE SetBaseline(c, p.replaying, p.replayingStart)
  IN IF p.overflow THEN c ELSE WritePending(d, p.pending, p.replaying).x

\* clearHiddenOutputRestoreState
ClearRestore(x) ==
  LET y == Outdate(x) IN
  [y EXCEPT !.p.scrollRestore = 0,
            !.t = [t \in TaskIds |-> IF t = x.p.scrollRestore THEN [@[t] EXCEPT !.valid = FALSE] ELSE @[t]],
            !.p.pending = <<>>, !.p.overflow = FALSE, !.p.fresh = FALSE,
            !.p.retryDeferred = FALSE, !.p.scheduled = FALSE, !.p.retryTimer = FALSE,
            !.p.deadline = "off", !.p.retryAttempts = 0, !.p.abandonCycles = 0,
            !.p.needed = FALSE, !.p.restorePty = FALSE, !.p.replaying = Null,
            !.p.replayingStart = Null, !.p.unhideSeq = Null]

(* ---------------- pane: the restore loop ---------------- *)

\* Top of the loop: forget `needed`, remember the drops known by now, ask main.
AskSnapshot(x, t, iterations) ==
  [x EXCEPT !.p.needed = FALSE,
            !.t[t] = [phase |-> "asked", pty |-> x.p.pty, current |-> TRUE,
                      episode |-> x.p.latestEpisode, iterations |-> iterations,
                      seq |-> Null, start |-> Null,
                      valid |-> FALSE, started |-> FALSE, replayCurrent |-> FALSE]]

\* requestHiddenOutputRestoreIfNeeded
Request(x, bypassScheduler) ==
  IF ~x.p.needed /\ x.p.pending = <<>> THEN x ELSE
  LET z == [x EXCEPT !.p.restorePty = TRUE]
      y == IF "deadline-after-reveal" \in Fixes THEN ArmDeadline(z) ELSE z IN
  IF y.p.inFlight # 0 THEN ArmDeadline(y)
  ELSE IF InactiveSplit /\ ~bypassScheduler THEN [y EXCEPT !.p.scheduled = TRUE]
  ELSE LET free == {t \in TaskIds : y.t[t].phase = "none"} IN
       IF free = {} THEN [y EXCEPT !.p.outOfTasks = TRUE]
       ELSE LET t == CHOOSE i \in free : \A j \in free : i <= j IN
            AskSnapshot([y EXCEPT !.p.scheduled = FALSE, !.p.retryTimer = FALSE,
                                  !.p.retryDeferred = FALSE, !.p.inFlight = t], t, 0)

\* markHiddenOutputRestoreNeeded
MarkNeeded(x) ==
  LET y == [x EXCEPT !.p.restorePty = TRUE, !.p.needed = TRUE] IN
  IF y.p.visible THEN Request(y, FALSE) ELSE y

\* The loop's `finally`, which outdated loops run too
Finish(x, t) ==
  LET p == x.p
      mine == p.inFlight = t
      a == IF mine /\ ~p.disposed /\ p.unhideSeq # Null /\ ~p.needed /\ ~p.retryDeferred
           THEN NoteFlood([x EXCEPT !.p.unhideSeq = Null]) ELSE x
      b == [a EXCEPT !.p.inFlight = IF mine THEN 0 ELSE @, !.t[t] = NoTask]
      c == IF b.p.pending # <<>> \/ b.p.overflow
           THEN ArmDeadline([b EXCEPT !.p.needed = TRUE]) ELSE b
  IN IF p.disposed THEN b
     ELSE IF ~c.p.retryDeferred /\ c.p.needed /\ c.p.visible THEN Request(c, FALSE) ELSE c

\* scheduleHiddenOutputRestoreDeferredRetry
ScheduleRetry(x) ==
  IF x.p.retryTimer \/ (~x.p.visible /\ Broken # "issue-15504") THEN x
  ELSE IF x.p.retryAttempts >= RetryMax THEN Abandon(x, FALSE, FALSE, FALSE)
  ELSE [x EXCEPT !.p.retryAttempts = @ + 1, !.p.retryTimer = TRUE]

Stale(x, t) ==
  x.p.disposed \/ ~x.t[t].current \/ x.t[t].pty # x.p.pty \/ ~x.p.restorePty

\* The loop after `await applyMainBufferSnapshot`
AfterReplay(x, t) ==
  IF Stale(x, t) THEN Finish(x, t) ELSE
  LET task == x.t[t]
      a == Ack(SetBaseline(x, task.seq, task.start), task.episode)
      uncovered == a.p.unhideSeq # Null /\ task.seq < a.p.unhideSeq
      \* mustRestoreAgainForInlineImages
      pictureOwed == /\ a.p.lostPicture /\ ~a.p.visible
                     /\ Broken # "lost-picture-not-owed-while-hidden"
      needsFresh == a.p.fresh \/ uncovered \/ pictureOwed
      b == [a EXCEPT !.p.replaying = Null, !.p.replayingStart = Null, !.p.fresh = FALSE,
                     !.p.unhideSeq = IF uncovered THEN @ ELSE Null]
      chunks == b.p.pending
      c == [b EXCEPT !.p.pending = <<>>, !.p.overflow = FALSE]
      written == IF b.p.overflow THEN [x |-> c, skipped |-> FALSE]
                 ELSE WritePending(c, chunks, task.seq)
      d == written.x
      quit(y) == Finish(Abandon(NoteFlood(y), TRUE, FALSE, FALSE), t)
  IN IF ~b.p.overflow /\ ~written.skipped /\ ~needsFresh
     THEN Finish(AskRedraw(ClearDeadline(
            [d EXCEPT !.p.needed = FALSE, !.p.restorePty = FALSE])), t)
     ELSE IF ~d.p.visible THEN Finish([d EXCEPT !.p.needed = TRUE], t)
     ELSE IF b.p.overflow \/ task.iterations >= LoopMax THEN quit(d)
     ELSE AskSnapshot(d, t, task.iterations)

RECURSIVE RunReplays(_)
\* structuralReplayCoordinator: the head of the queue runs, or is skipped if outdated
RunReplays(x) ==
  IF x.r = <<>> \/ Head(x.r) = 0 THEN x ELSE
  LET t == Head(x.r)
      task == x.t[t]
      allowed == /\ task.valid /\ ~x.p.disposed /\ task.pty = x.p.pty /\ task.replayCurrent
      closed == [x EXCEPT !.r = Tail(@), !.p.scrollRestore = IF @ = t THEN 0 ELSE @]
  IN IF task.phase # "queued" THEN x
     ELSE IF ~allowed /\ Broken # "no-check-before-replay"
     THEN RunReplays(AfterReplay(closed, t))
     ELSE [x EXCEPT
            !.t[t].phase = "replaying", !.t[t].started = TRUE,
            !.p.replaying = task.seq, !.p.replayingStart = task.start,
            !.p.screen = Count(0, task.seq), !.p.newestShown = Max(@, task.seq),
            !.p.streamSeq = task.seq, !.p.streamExact = TRUE,
            !.p.foreignWrite = @ \/ x.p.disposed \/ task.pty # x.p.pty]

\* applyMainBufferSnapshot up to its first wait
Apply(x, t, seq, start) ==
  LET old == x.p.scrollRestore
      a == IF old = 0 THEN x ELSE [x EXCEPT !.t[old].valid = FALSE]
      b == [a EXCEPT !.p.scrollRestore = t, !.p.retryAttempts = 0, !.p.abandonCycles = 0,
                     !.t[t] = [@ EXCEPT !.seq = seq, !.start = start, !.iterations = @ + 1,
                                        !.valid = TRUE, !.started = FALSE, !.replayCurrent = TRUE]]
  IN IF Images
     THEN LET c == [b EXCEPT !.t[t].phase = "read"] IN
          IF Broken = "deadline-runs-during-image-read" THEN c ELSE ClearDeadline(c)
     ELSE RunReplays([b EXCEPT !.t[t].phase = "queued", !.r = Append(@, t)])

(* ---------------- pane: messages from main ---------------- *)

\* queueLiveChunkDuringRestore
Queue(x, c) ==
  LET y == [x EXCEPT !.p.restorePty = TRUE, !.p.needed = TRUE] IN
  ArmDeadline(
    IF y.p.overflow THEN y
    ELSE IF Len(y.p.pending) >= PendingCap
    THEN [y EXCEPT !.p.pending = <<>>, !.p.overflow = TRUE]
    ELSE [y EXCEPT !.p.pending = Append(@, c)])

MarkGap(x) ==
  LET y == MarkNeeded(x) IN
  IF x.p.inFlight # 0 /\ Broken # "mid-restore-gap-not-noted"
  THEN [y EXCEPT !.p.fresh = TRUE] ELSE y

\* reconcileChunkAgainstRestoredSnapshot
Reconcile(x, c) ==
  LET p == x.p
      y == [x EXCEPT !.p.expected = IF @ = Null THEN c.to ELSE Max(@, c.to)] IN
  IF p.baseline = Null THEN [action |-> "write", x |-> x, c |-> c]
  ELSE IF c.to <= p.windowStart THEN [action |-> "write", x |-> ClearBaseline(x), c |-> c]
  ELSE IF p.expected # Null /\ c.from > p.expected THEN [action |-> "refetch", x |-> y, c |-> c]
  ELSE IF c.to <= p.baseline THEN [action |-> "drop", x |-> y, c |-> c]
  ELSE [action |-> "write", x |-> y, c |-> Slice(c, p.baseline)]

\* The rest of dataCallback, after reconciliation
TakeLive(x, c) ==
  LET p == x.p IN
  IF (p.needed \/ p.inFlight # 0) /\ p.restorePty
  THEN IF p.visible THEN Request(Queue(x, c), FALSE)
       ELSE IF p.inFlight # 0
       THEN [x EXCEPT !.p.needed = TRUE,
                      !.p.fresh = IF Broken = "mid-restore-gap-not-noted" THEN @ ELSE TRUE]
       ELSE x
  ELSE LET a == Admit(x, c) IN
       IF a.ok THEN a.x
       ELSE IF Backpressure(x) THEN NoteFlood(x)
       ELSE IF ~p.needed /\ p.inFlight = 0 THEN MarkNeeded(x) ELSE x

OnData(x, c) ==
  LET r == Reconcile(x, c) IN
  CASE r.action = "drop" -> r.x
    [] r.action = "write" -> TakeLive(r.x, r.c)
    [] r.action = "refetch" ->
         IF Backpressure(r.x) THEN TakeLive(ClearBaseline(NoteFlood(r.x)), c) ELSE MarkGap(r.x)

\* The drop sentinel main sends after its queue overflowed
OnSentinel(x) ==
  IF Backpressure(x) THEN NoteFlood(x)
  ELSE IF "sentinel-during-restore" \in Fixes THEN MarkGap(x) ELSE MarkNeeded(x)

\* canContinueFromHiddenTail
TailContinues(x, start) ==
  LET p == x.p IN
  /\ p.visible /\ ~p.needed /\ p.inFlight = 0 /\ ~p.scheduled /\ ~p.retryDeferred
  /\ p.pending = <<>> /\ ~p.overflow /\ ~p.suppressed
  /\ \A t \in TaskIds : x.t[t].phase # "replaying"
  /\ \/ p.streamExact /\ p.streamSeq = start
     \/ start = 0 /\ p.streamSeq = Null

\* handleUnhideRestoreBackpressure
OnUnhideBackpressure(x, msg, previous) ==
  LET p == x.p IN
  IF \/ msg.reason # "unhide" \/ p.inFlight = 0 \/ ~p.restorePty
     \/ previous = 0 \/ previous # msg.episode \/ p.floodTimer # "off"
  THEN NoteFlood([x EXCEPT !.p.unhideSeq = IF p.restorePty THEN Null ELSE @])
  ELSE [x EXCEPT !.p.unhideSeq = Max(@, msg.seq), !.p.suppressed = TRUE]

\* handleModelRestoreNeededMarker
OnMarker(x, msg) ==
  LET p == x.p
      seen == [x EXCEPT !.p.latestEpisode = IF msg.episode = 0 THEN @ ELSE msg.episode] IN
  IF msg.episode # 0 /\ p.disclosed = msg.episode THEN x
  ELSE IF msg.episode = 0 /\ p.baseline # Null /\ msg.seq <= p.baseline THEN x
  ELSE IF msg.tailStart # Null /\ TailContinues(seen, msg.tailStart)
  THEN Ack(Expect(Admit(Redrawn(seen), [from |-> msg.tailStart, to |-> msg.seq, whole |-> TRUE]).x,
                  msg.seq), msg.episode)
  ELSE LET noted == [seen EXCEPT !.p.lostPicture = @ \/ msg.picture] IN
       IF Backpressure(noted) THEN OnUnhideBackpressure(noted, msg, p.latestEpisode)
       ELSE MarkGap(GapReset(noted))

\* The loop after `await serializeHiddenOutputSnapshot`
OnReply(x, msg) ==
  LET t == msg.task IN
  IF Stale(x, t) THEN Finish(x, t)
  ELSE IF msg.seq = Null
  THEN Finish(ScheduleRetry([x EXCEPT !.p.needed = TRUE, !.p.fresh = FALSE,
                                      !.p.retryDeferred = TRUE]), t)
  ELSE Apply(x, t, msg.seq, msg.start)

(* ---------------- steps ---------------- *)

Init ==
  /\ main = [out |-> 0, sent |-> 0, hidden |-> FALSE, capped |-> FALSE,
             latch |-> NoLatch, nextEpisode |-> 1, lostPicture |-> 0,
             hides |-> 0, nulls |-> 0, capDrops |-> 0, others |-> 0]
  /\ wire = <<>>
  /\ pane = [visible |-> TRUE, disposed |-> FALSE, pty |-> 1,
             needed |-> FALSE, restorePty |-> FALSE, inFlight |-> 0,
             pending |-> <<>>, overflow |-> FALSE, fresh |-> FALSE,
             retryDeferred |-> FALSE, retryTimer |-> FALSE, retryAttempts |-> 0,
             scheduled |-> FALSE, abandonCycles |-> 0,
             replaying |-> Null, replayingStart |-> Null, unhideSeq |-> Null,
             scrollRestore |-> 0, latestEpisode |-> 0, disclosed |-> 0,
             lostPicture |-> FALSE, baseline |-> Null, expected |-> Null, windowStart |-> Null,
             deadline |-> "off", floodTimer |-> "off", suppressed |-> FALSE,
             streamSeq |-> Null, streamExact |-> FALSE,
             screen |-> <<>>, newestShown |-> 0, told |-> 0,
             foreignWrite |-> FALSE, outOfTasks |-> FALSE]
  /\ tasks = [t \in TaskIds |-> NoTask]
  /\ replays = <<>>

Alive == ~pane.disposed

TerminalPrints(keeps, draws) ==
  /\ Alive /\ main.out < MaxOut
  /\ draws => Pictures /\ main.hidden
  /\ keeps => TailReplay /\ main.hidden /\ ~main.capped
              /\ (main.latch.state = "unrevealed" => main.latch.tailStart # Null)
  /\ LET x == [World EXCEPT !.m.out = @ + 1,
                            !.m.sent = IF main.hidden \/ main.capped THEN main.out + 1 ELSE @] IN
     Become(IF main.hidden THEN RecordDrop(x, main.out, keeps, draws) ELSE x)

MainSendsOutput ==
  /\ Alive /\ OutputWaits /\ (~main.hidden \/ main.capped)
  /\ Become([World EXCEPT !.m.sent = main.out, !.m.capped = FALSE,
       !.w = Append(@, IF main.capped THEN [kind |-> "sentinel", to |-> main.out]
                       ELSE [kind |-> "data", from |-> main.sent, to |-> main.out])])

MainQueueOverflows ==
  /\ Alive /\ ~main.hidden /\ ~main.capped /\ main.sent < main.out
  /\ main.capDrops < MaxCapDrops
  /\ Become(SendMarker([World EXCEPT !.m.sent = main.out, !.m.capped = TRUE, !.m.capDrops = @ + 1],
                       "pending-cap", 0, Null, FALSE))

PaneIsHidden(asks, draws) ==
  /\ Alive /\ pane.visible /\ main.hides < MaxHides
  /\ asks => KeptQueries /\ OutputWaits
  /\ draws => Pictures /\ OutputWaits
  /\ Become(HideInMain([World EXCEPT !.p.visible = FALSE, !.m.hides = @ + 1], asks, draws))

PaneIsRevealed(sealed) ==
  /\ Alive /\ ~pane.visible
  /\ sealed => main.latch.tailStart # Null
  /\ Become(Request(RevealInMain([World EXCEPT !.p.visible = TRUE], sealed), FALSE))

\* getMainBufferSnapshot; the answer travels in order with output and markers
MainAnswersSnapshot(t, empty) ==
  /\ tasks[t].phase = "asked"
  /\ empty => main.nulls < MaxNulls
  /\ LET foreign == tasks[t].pty # pane.pty IN
     Become([World EXCEPT !.t[t].phase = "answered",
       !.m.nulls = IF empty THEN @ + 1 ELSE @,
       !.w = Append(@, [kind |-> "reply", task |-> t,
                        seq |-> IF empty THEN Null ELSE IF foreign THEN 1 ELSE main.out,
                        start |-> IF empty THEN Null ELSE IF foreign THEN 1 ELSE main.sent])])

MessageArrives ==
  /\ wire # <<>>
  /\ LET msg == Head(wire)
         x == [World EXCEPT !.w = Tail(@)] IN
     Become(CASE msg.kind = "reply" -> OnReply(x, msg)
              [] pane.disposed -> x
              [] msg.kind = "data" -> OnData(x, [from |-> msg.from, to |-> msg.to, whole |-> TRUE])
              [] msg.kind = "sentinel" -> OnSentinel(x)
              [] msg.kind = "marker" -> OnMarker(x, msg))

\* readSnapshotImages settles, or its 500 ms run out
ImageReadEnds(t) ==
  /\ tasks[t].phase = "read"
  /\ LET a == ClearDeadline([World EXCEPT !.t[t].phase = "queued"])
         b == IF Broken = "deadline-not-rearmed-after-image-read" THEN a ELSE ArmDeadline(a)
     IN Become(RunReplays([b EXCEPT !.r = Append(@, t)]))

\* xterm parsed the replay and the pane's fit completed
ReplayFinishes ==
  /\ replays # <<>> /\ Head(replays) # 0
  /\ LET t == Head(replays) IN
     Become(RunReplays(AfterReplay(
       [World EXCEPT !.r = Tail(@), !.p.scrollRestore = IF @ = t THEN 0 ELSE @], t)))

OtherRebuildStarts ==
  /\ Alive /\ main.others < MaxOthers
  /\ Become([World EXCEPT !.m.others = @ + 1, !.r = Append(@, 0)])

OtherRebuildFinishes ==
  /\ replays # <<>> /\ Head(replays) = 0
  /\ Become(RunReplays([World EXCEPT !.r = Tail(@)]))

\* 750 ms outlast the 500 ms image read, so a deadline armed during one waits for it.
DeadlinePasses ==
  /\ Alive /\ pane.deadline # "off"
  /\ pane.deadline = "during-read" => \A t \in TaskIds : tasks[t].phase # "read"
  /\ LET x == ClearDeadline(World)
         p == pane
         replayed == p.replaying # Null
         needsRepaint == \/ p.overflow \/ p.fresh
                         \/ p.unhideSeq # Null /\ p.replaying < p.unhideSeq
         y == IF ~replayed THEN x
              ELSE LET z == SetBaseline(x, p.replaying, p.replayingStart) IN
                   IF needsRepaint THEN NoteFlood(z) ELSE z
     IN Become(IF ~p.restorePty \/ ~p.visible THEN x
               ELSE AskRedraw(
                 Abandon(y, replayed, ~replayed /\ p.inFlight # 0, replayed /\ ~needsRepaint)))

FloodRepaintIsDue ==
  /\ Alive /\ pane.floodTimer # "off"
  /\ LET x == [World EXCEPT !.p.floodTimer = "off",
                              !.p.fresh = @ \/ ("repaint-during-restore" \in Fixes /\ pane.inFlight # 0)] IN
     Become(IF pane.floodTimer = "on" THEN MarkNeeded(x) ELSE x)

\* The repaint timer starts together with the suppression, so it never outlasts it.
FloodSuppressionEnds ==
  /\ Alive /\ pane.suppressed /\ pane.floodTimer # "stale"
  /\ Become([World EXCEPT !.p.suppressed = FALSE])

RetryIsDue ==
  /\ Alive /\ pane.retryTimer
  /\ LET x == [World EXCEPT !.p.retryTimer = FALSE] IN
     Become(IF pane.needed THEN Request([x EXCEPT !.p.retryDeferred = FALSE], FALSE) ELSE x)

ScheduledRestoreRuns ==
  /\ Alive /\ pane.scheduled
  /\ LET x == [World EXCEPT !.p.scheduled = FALSE] IN
     Become(IF pane.visible /\ pane.restorePty THEN Request(x, TRUE) ELSE x)

PaneMovesToAnotherTerminal ==
  /\ Alive /\ pane.pty <= MaxRebinds
  /\ LET x == ClearRestore(World) IN
     Become([x EXCEPT
       !.p.pty = @ + 1, !.p.latestEpisode = 0, !.p.disclosed = 0, !.p.lostPicture = FALSE,
       !.p.baseline = Null, !.p.expected = Null, !.p.windowStart = Null,
       \* A repaint held for a scrolled-up user is let go when the new terminal starts.
       !.p.floodTimer = IF @ = "on" /\ pane.suppressed THEN "stale" ELSE "off",
       !.p.streamSeq = Null, !.p.streamExact = FALSE,
       !.p.screen = <<>>, !.p.newestShown = 0, !.p.told = 0,
       !.m.out = 0, !.m.sent = 0, !.m.capped = FALSE, !.m.latch = NoLatch,
       !.m.lostPicture = 0,
       !.w = SelectSeq(@, LAMBDA msg : msg.kind = "reply")])

PaneIsClosed ==
  /\ Alive /\ CanDispose
  /\ LET old == pane.scrollRestore
         x == [World EXCEPT !.p.disposed = TRUE, !.p.scrollRestore = 0] IN
     Become(IF old = 0 THEN x ELSE [x EXCEPT !.t[old].valid = FALSE])

Next ==
  \/ \E keeps, draws \in BOOLEAN : TerminalPrints(keeps, draws)
  \/ MainSendsOutput
  \/ MainQueueOverflows
  \/ \E asks, draws \in BOOLEAN : PaneIsHidden(asks, draws)
  \/ \E sealed \in BOOLEAN : PaneIsRevealed(sealed)
  \/ \E t \in TaskIds, empty \in BOOLEAN : MainAnswersSnapshot(t, empty)
  \/ MessageArrives
  \/ \E t \in TaskIds : ImageReadEnds(t)
  \/ ReplayFinishes
  \/ OtherRebuildStarts
  \/ OtherRebuildFinishes
  \/ DeadlinePasses
  \/ FloodRepaintIsDue
  \/ FloodSuppressionEnds
  \/ RetryIsDue
  \/ ScheduledRestoreRuns
  \/ PaneMovesToAnotherTerminal
  \/ PaneIsClosed

Spec == Init /\ [][Next]_vars

(* ---------------- the promise ---------------- *)

\* A snapshot never replaces output that is newer than it and was already shown.
NewerOutputStaysOnScreen ==
  pane.newestShown = IF pane.screen = <<>> THEN 0 ELSE Last(pane.screen)

\* Nothing is shown twice or in the wrong order.
OutputIsInOrder ==
  \A i \in 1..(Len(pane.screen) - 1) : pane.screen[i] < pane.screen[i + 1]

\* A restore never writes to another terminal's screen or to a closed pane.
OnlyTheCurrentTerminalIsWritten == ~pane.foreignWrite

RepairIsOwed(n) ==
  \/ main.capped
  \/ main.hidden /\ main.latch.state # "none"
  \/ \E i \in 1..Len(wire) : \/ wire[i].kind = "marker" /\ wire[i].seq >= n
                             \/ wire[i].kind = "sentinel" /\ wire[i].to >= n
  \/ pane.floodTimer = "on"
  \/ /\ pane.inFlight # 0
     /\ LET task == tasks[pane.inFlight]
            answers == {i \in 1..Len(wire) : wire[i].kind = "reply" /\ wire[i].task = pane.inFlight}
            seq == IF task.phase = "answered" THEN wire[CHOOSE i \in answers : TRUE].seq ELSE task.seq
        IN \/ task.phase = "asked" \/ seq = Null \/ seq >= n
           \/ pane.fresh \/ pane.overflow \/ pane.unhideSeq > seq
  \/ /\ pane.inFlight = 0 /\ pane.needed
     /\ ~pane.visible \/ pane.scheduled \/ pane.retryTimer

\* Lost output is always on its way, being repaired, or disclosed by the banner.
EveryGapHasARepair ==
  pane.disposed \/
  \A n \in 1..main.sent :
    \/ n \in Range(pane.screen) \/ n <= pane.told
    \/ \E i \in 1..Len(pane.pending) : pane.pending[i].from < n /\ n <= pane.pending[i].to
    \/ \E i \in 1..Len(wire) : wire[i].kind = "data" /\ wire[i].from < n /\ n <= wire[i].to
    \/ RepairIsOwed(n)

\* Output held back behind a restore on a visible pane always has a time limit.
WaitingOutputHasALimit ==
  (/\ ~pane.disposed /\ pane.visible /\ (pane.pending # <<>> \/ pane.overflow))
  => pane.deadline # "off" \/ \E t \in TaskIds : tasks[t].phase = "read"

\* A picture that main dropped is on record until the program is asked to draw it again.
LostPicturesAreAskedFor ==
  \/ pane.disposed \/ main.lostPicture = 0
  \/ main.hidden /\ main.latch.state # "none" /\ main.latch.picture
  \/ \E i \in 1..Len(wire) : wire[i].kind = "marker" /\ wire[i].picture
  \/ /\ pane.lostPicture
     /\ \/ pane.inFlight # 0 \/ pane.floodTimer = "on"
        \/ pane.needed /\ (~pane.visible \/ pane.scheduled \/ pane.retryTimer)

\* Not a promise of the app: the bound MaxTasks was large enough.
ModelHasEnoughTasks == ~pane.outOfTasks
=============================================================================
