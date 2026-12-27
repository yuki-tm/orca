import { vi } from 'vitest'
import {
  _resetHiddenRendererPtyDeliveryGateForTest,
  consumeHiddenRendererPtyDropMemory,
  isHiddenRendererPty,
  markHiddenRendererPty,
  recordHiddenRendererPtyDataDrop,
  releaseWithheldHiddenDropMarker,
  setRendererHiddenClaim,
  unmarkHiddenRendererPty
} from '../../../../src/main/ipc/pty/delivery/pty-hidden-delivery-gate'
import { sealHiddenPtyTail } from '../../../../src/main/ipc/pty/delivery/pty-hidden-delivery-tail'
import { ptySizes } from '../../../../src/main/ipc/pty/delivery/visibility-state'

export const GRID = { cols: 80, rows: 24 }
const IMAGE_CELL = '\x1b[38;5;7m\u{10EEEE}\u0305\u0305\x1b[m'

// The app attaches to main's marker channel once per process, so every rig shares the listener.
let onMarker: (event: unknown) => void = () => {}

export type Pty = {
  id: string
  firstLetter: string
  out: number
  sent: number
  capped?: boolean
  /** Output that waits in main's queue asks the terminal a question. */
  queuedQuery?: boolean
  /** Output that waits in main's queue draws a picture. */
  queuedPicture?: boolean
}

export function printedText(pty: Pty, from: number, to: number): string {
  return Array.from({ length: to - from }, (_, index) =>
    String.fromCharCode(pty.firstLetter.charCodeAt(0) + from + index)
  ).join('')
}

/**
 * Main as the pane sees it: `wire` holds its messages in order until the rig delivers them.
 * The hidden-output gate is the real module; the output queue around it is the stand-in.
 */
export function createMainStandIn(options: { images?: boolean; retainTail?: boolean }) {
  _resetHiddenRendererPtyDeliveryGateForTest()
  const ptys: Pty[] = [
    { id: 'pty-1', firstLetter: 'a', out: 0, sent: 0 },
    { id: 'pty-2', firstLetter: 'A', out: 0, sent: 0 }
  ]
  for (const pty of ptys) {
    ptySizes.set(pty.id, GRID)
  }
  const wire: (() => void)[] = []
  const snapshotRequests: { pty: Pty; answer: (snapshot: unknown) => void }[] = []
  const imageReads: ((commands: string[]) => void)[] = []

  const sendMarker = (
    pty: Pty,
    reason: string,
    episode?: number,
    revealed: { hiddenTail?: unknown; droppedInlineImage?: true } = {}
  ): void => {
    const event = {
      id: pty.id,
      reason,
      markerSeq: pty.out,
      ...(episode === undefined ? {} : { hiddenDropEpisode: episode }),
      ...revealed
    }
    wire.push(() => onMarker(event))
  }
  const recordDrop = (pty: Pty, chars: number, picture: boolean, tailStart?: number): void => {
    const drop = recordHiddenRendererPtyDataDrop(
      pty.id,
      chars,
      true,
      tailStart === undefined
        ? undefined
        : { data: printedText(pty, tailStart, pty.out), startSeq: tailStart, startsAtGround: true },
      picture
    )
    if (drop.shouldEmitRestoreMarker) {
      sendMarker(pty, 'hidden-drop', drop.hiddenDropEpisode)
    }
  }
  const setHidden = (ptyId: string, hidden: boolean, _graphics?: boolean, tail?: boolean): void => {
    const pty = ptys.find((candidate) => candidate.id === ptyId)
    if (!pty) {
      return
    }
    setRendererHiddenClaim(ptyId, hidden, false, tail === true && options.retainTail === true)
    if (hidden) {
      if (!(tail && options.retainTail)) {
        const owed = releaseWithheldHiddenDropMarker(ptyId)
        if (owed !== undefined) {
          sendMarker(pty, 'hidden-drop', owed)
        }
      }
      markHiddenRendererPty(ptyId)
      if (pty.sent < pty.out || pty.capped) {
        const chars = pty.out - pty.sent
        pty.sent = pty.out
        // Main keeps the questions of a mounted pane, and drops output until they are sent.
        pty.capped = pty.queuedQuery === true
        recordDrop(pty, chars, pty.queuedPicture === true)
        pty.queuedPicture = false
      }
      return
    }
    const revealed = unmarkHiddenRendererPty(ptyId)
    if (revealed.droppedWhileHidden) {
      const hiddenTail = sealHiddenPtyTail(ptyId, revealed.hiddenTail, pty.out)
      sendMarker(pty, 'unhide', revealed.hiddenDropEpisode, {
        ...(hiddenTail ? { hiddenTail } : {}),
        ...(revealed.droppedInlineImage ? { droppedInlineImage: true } : {})
      })
    }
  }

  vi.stubGlobal('window', {
    api: {
      pty: {
        getMainBufferSnapshot: (ptyId: string) =>
          new Promise((resolve) => {
            const pty = ptys.find((candidate) => candidate.id === ptyId)
            if (pty) {
              snapshotRequests.push({ pty, answer: resolve })
            }
          }),
        getPlaceholderImages: () =>
          new Promise<string[]>((resolve) => {
            imageReads.push(resolve)
          }),
        setHiddenRendererPty: setHidden,
        ackHiddenOutputRestoreApplied: (ptyId: string, episode?: number) =>
          consumeHiddenRendererPtyDropMemory(ptyId, episode),
        onModelRestoreNeeded: (listener: (event: unknown) => void) => {
          onMarker = listener
        },
        signal: () => {}
      }
    }
  })

  return {
    ptys,
    wire,
    snapshotRequests,
    imageReads,
    print(pty: Pty, carries: { picture?: boolean; query?: boolean } = {}): void {
      const startSeq = pty.out
      pty.out += 1
      if (isHiddenRendererPty(pty.id)) {
        const queued = pty.sent < startSeq || pty.capped
        pty.sent = pty.out
        recordDrop(
          pty,
          1,
          carries.picture === true,
          options.retainTail && !queued ? startSeq : undefined
        )
      } else if (pty.capped) {
        pty.sent = pty.out
      } else {
        pty.queuedPicture ||= carries.picture
        pty.queuedQuery ||= carries.query
      }
    },
    /** The queue overflows: main drops these bytes and all that follow until the next flush. */
    overflow(pty: Pty): void {
      pty.capped = true
      pty.sent = pty.out
      sendMarker(pty, 'pending-cap')
    },
    /** Serializes the oldest requested snapshot; its answer joins the message queue. */
    answerSnapshot(result: 'screen' | 'unavailable'): void {
      const request = snapshotRequests.shift()
      if (!request) {
        throw new Error('the pane asked for no snapshot')
      }
      const { pty, answer } = request
      const snapshot =
        result === 'unavailable'
          ? null
          : {
              data: `${printedText(pty, 0, pty.out)}${options.images ? IMAGE_CELL : ''}`,
              ...GRID,
              seq: pty.out,
              pendingDeliveryStartSeq: Math.min(pty.sent, pty.out)
            }
      wire.push(() => answer(snapshot))
    }
  }
}
