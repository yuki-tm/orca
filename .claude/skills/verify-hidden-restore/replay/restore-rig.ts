import { vi } from 'vitest'
import { createMainStandIn, printedText } from './main-stand-in'
import { createRestorePane } from './restore-pane'

const REPLIES_SETTLE_MS = 20

/**
 * One terminal pane running the real restore code, fed by a small stand-in for main.
 * The n-th character a terminal prints is the n-th letter, so the screen shows what was lost.
 */
export function createRestoreRig(options: {
  /** The fits the mocked pane-fit module is waiting on; a replay ends when its fit does. */
  openFits: (() => void)[]
  images?: boolean
  retainTail?: boolean
}) {
  options.openFits.length = 0
  const main = createMainStandIn(options)
  const { wire } = main
  let bound = main.ptys[0]
  const { session, terminal, isVisibleRef, redraws } = createRestorePane(() => bound.id)
  session.syncHiddenRendererPtyDelivery()

  const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(REPLIES_SETTLE_MS)

  return {
    session,
    settle,
    advance: (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms),
    redraws,
    print(count = 1, carries?: { picture?: boolean; query?: boolean }): void {
      for (let printed = 0; printed < count; printed += 1) {
        main.print(bound, carries)
      }
    },
    /** Main hands its queued output to the pane as one message. */
    flush(): void {
      const pty = bound
      const from = pty.sent
      const to = pty.out
      pty.queuedPicture = false
      pty.queuedQuery = false
      if (pty.capped) {
        pty.capped = false
        wire.push(() => {
          if (bound === pty) {
            session.dataCallback('', { droppedOutput: true })
          }
        })
        return
      }
      if (from === to) {
        return
      }
      pty.sent = to
      wire.push(() => {
        if (bound === pty) {
          session.dataCallback(printedText(pty, from, to), { seq: to, rawLength: to - from })
        }
      })
    },
    overflowMainQueue: (): void => main.overflow(bound),
    async deliver(count = 1): Promise<void> {
      for (let delivered = 0; delivered < count; delivered += 1) {
        const message = wire.shift()
        if (!message) {
          throw new Error('no message is on its way to the pane')
        }
        message()
        await settle()
      }
    },
    async deliverAll(): Promise<void> {
      while (wire.length > 0) {
        await this.deliver()
      }
    },
    async hide(): Promise<void> {
      isVisibleRef.current = false
      session.syncHiddenRendererPtyDelivery()
      await settle()
    },
    async reveal(): Promise<void> {
      isVisibleRef.current = true
      session.syncHiddenRendererPtyDelivery()
      session.requestHiddenOutputRestoreIfNeeded()
      await settle()
    },
    answerSnapshot: (result: 'screen' | 'unavailable' = 'screen'): void =>
      main.answerSnapshot(result),
    async answerImages(): Promise<void> {
      main.imageReads.shift()?.([])
      await settle()
    },
    async finishReplay(): Promise<void> {
      options.openFits.shift()?.()
      await settle()
    },
    /** Another rebuild of the same terminal takes the replay queue until released. */
    occupyReplayQueue(): () => Promise<void> {
      const held = Promise.withResolvers<void>()
      void session.structuralReplayCoordinator.run(() => held.promise)
      return async () => {
        held.resolve()
        await settle()
      }
    },
    async rebind(): Promise<void> {
      session.clearHiddenOutputRestoreState()
      session.transportStreamGeneration += 1
      bound = main.ptys[1]
      session.syncHiddenRendererPtyDelivery()
      await settle()
    },
    dispose(): void {
      session.disposed = true
      session.cancelHiddenOutputSnapshotScrollRestore()
      session.structuralReplayCoordinator.dispose()
      session.releaseHiddenRendererPtyDelivery()
    },
    screen(): string {
      const buffer = terminal.buffer.active
      return Array.from({ length: buffer.length }, (_, row) =>
        (buffer.getLine(row)?.translateToString(true) ?? '').replace(/[^\x20-\x7e]/g, '')
      )
        .join('')
        .trim()
    },
    printed: (): string => printedText(bound, 0, bound.out),
    mainOwesNotice: (): boolean => bound.capped === true,
    wireLength: (): number => wire.length,
    openSnapshotRequests: (): number => main.snapshotRequests.length,
    openImageReads: (): number => main.imageReads.length
  }
}

export type RestoreRig = ReturnType<typeof createRestoreRig>
