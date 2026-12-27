import { Terminal } from '@xterm/headless'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { primeTerminalImageAddon } from '@/lib/pane-manager/terminal-rendering/terminal-image-addon-loader'
import { TerminalKittyKeyboardModeTracker } from '#shared/terminal/protocol/input-modes/terminal-kitty-keyboard-mode-tracker'
import { TerminalStreamPosition } from '../../pty-transport/delivery/terminal-stream-position'
import type { ConnectPanePtySession } from '../connect-pane-pty-session'
import { bindSnapshotKittyKeyboardModes } from '../emulation/snapshot-kitty-keyboard-modes'
import { bindFreshSpawnFollowReset } from '../output/fresh-spawn-follow-reset'
import { RendererOrderedSequence } from '../output/renderer-ordered-sequence'
import { bindAbandonHiddenOutputRestore } from './hidden-output-restore-abandon'
import { bindHiddenOutputRestoreChunk } from './hidden-output-restore-chunk'
import { bindHiddenOutputRestoreDrain } from './hidden-output-restore-drain'
import { bindHiddenOutputRestoreRequest } from './hidden-output-restore-request'
import { bindHiddenOutputRestoreSnapshot } from './hidden-output-restore-snapshot'
import {
  bindHiddenOutputRestoreDemand,
  bindHiddenOutputRestorePtyReset,
  bindHiddenOutputRestoreReset,
  initializeHiddenOutputRestoreState
} from './hidden-output-restore-state'
import { bindSerializeHiddenOutputSnapshot } from './hidden-output-snapshot-serialize'

const SNAPSHOT_SEQ = 100
const cellNaming = (imageId: number): string => `\x1b[38;5;${imageId}m\u{10EEEE}\u0305\u0305\x1b[m`

/** Main's snapshot of a full-screen program whose history names image 7 and whose frame names image 9. */
const SNAPSHOT = {
  data: `\x1b[0m\x1b[?1049h\x1b[Hframe${cellNaming(9)}`,
  scrollbackAnsi: `history${cellNaming(7)}`,
  alternateScreen: true,
  cols: 80,
  rows: 24,
  seq: SNAPSHOT_SEQ
}

const imagesFor = (imageIds: number[]): string[] => imageIds.map((id) => `\x1b_Gimage ${id}\x1b\\`)

/** Members as given; every other one is a no-op the restore does not own. */
function paneSessionStub(members: Record<string, unknown>): Record<string, unknown> {
  return new Proxy(members, {
    get: (target, key) => (typeof key === 'string' && key in target ? target[key] : () => undefined)
  })
}

/** A shown pane with live output queued behind a restore, which the caller starts. */
function createShownPane(options: {
  readImages: (imageIds: number[]) => Promise<string[]>
  snapshot?: Promise<typeof SNAPSHOT>
  runReplay?: (replay: () => Promise<void>) => Promise<void>
}) {
  const written: string[] = []
  vi.stubGlobal('window', {
    api: {
      pty: {
        getMainBufferSnapshot: () => options.snapshot ?? Promise.resolve(SNAPSHOT),
        getPlaceholderImages: (_ptyId: string, imageIds: number[]) => options.readImages(imageIds)
      }
    }
  })
  const kittyKeyboardModes = new TerminalKittyKeyboardModeTracker()
  kittyKeyboardModes.reset()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stub answers every member the restore does not own.
  const session = paneSessionStub({
    disposed: false,
    pane: { id: 1, terminal: new Terminal({ allowProposedApi: true }) },
    deps: { isVisibleRef: { current: true }, tabId: 'tab-1' },
    transport: { getPtyId: () => 'pty-1' },
    streamPosition: new TerminalStreamPosition(),
    kittyKeyboardModes,
    structuralReplayCoordinator: { run: options.runReplay ?? ((replay) => replay()) },
    isActiveSplitPane: () => true,
    isPaneOnAlternateScreen: () => false,
    canUseMainBufferSnapshot: () => true,
    canUseHiddenOutputSnapshot: () => true,
    admitStreamBytes: (data: string) => data
  }) as unknown as ConnectPanePtySession
  session.rendererSequence = new RendererOrderedSequence(session)
  initializeHiddenOutputRestoreState(session)
  bindHiddenOutputRestoreDemand(session)
  bindHiddenOutputRestoreReset(session)
  bindHiddenOutputRestorePtyReset(session)
  bindFreshSpawnFollowReset(session)
  bindSnapshotKittyKeyboardModes(session)
  bindHiddenOutputRestoreChunk(session)
  bindHiddenOutputRestoreDrain(session)
  bindAbandonHiddenOutputRestore(session)
  bindSerializeHiddenOutputSnapshot(session)
  bindHiddenOutputRestoreSnapshot(session)
  bindHiddenOutputRestoreRequest(session)
  session.writeReplayData = (data) => written.push(data)
  session.writePtyOutputToXterm = (data) => written.push(data)
  session.queueLiveChunkDuringRestore('live', { seq: SNAPSHOT_SEQ + 4 })
  session.requestHiddenOutputRestoreIfNeeded()
  return { shown: () => written.join('').match(/history|frame|image \d+|live/g) ?? [] }
}

// Loaded up front: fake timers do not wait for an import.
beforeAll(() => primeTerminalImageAddon())
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('brings back the images the restored cells name, before live output resumes', async () => {
  const { shown } = createShownPane({ readImages: async (ids) => imagesFor(ids) })
  await vi.advanceTimersByTimeAsync(100)
  expect(shown().toSorted()).toEqual(['frame', 'history', 'image 7', 'image 9', 'live'])
  expect(shown().at(-1)).toBe('live')
})

it('paints the text without images when their read never answers', async () => {
  const { shown } = createShownPane({ readImages: () => new Promise(() => {}) })
  await vi.advanceTimersByTimeAsync(100)
  expect(shown()).toEqual([])
  await vi.advanceTimersByTimeAsync(900)
  expect(shown()).toEqual(['history', 'frame', 'live'])
})

it('keeps the text and the other images when one read fails', async () => {
  const { shown } = createShownPane({
    readImages: async (ids) => {
      if (ids.includes(7)) {
        throw new Error('read failed')
      }
      return imagesFor(ids)
    }
  })
  await vi.advanceTimersByTimeAsync(100)
  expect(shown()).toEqual(['history', 'frame', 'image 9', 'live'])
})

it('does not let live output overtake the snapshot while images are read', async () => {
  const snapshot = Promise.withResolvers<typeof SNAPSHOT>()
  const imagesRead = Promise.withResolvers<void>()
  const { shown } = createShownPane({
    snapshot: snapshot.promise,
    readImages: (ids) => imagesRead.promise.then(() => (ids.includes(7) ? [] : imagesFor(ids)))
  })
  await vi.advanceTimersByTimeAsync(600)
  snapshot.resolve(SNAPSHOT)
  // The queued output's 750 ms limit would pass in the middle of this read.
  await vi.advanceTimersByTimeAsync(300)
  expect(shown()).toEqual([])
  imagesRead.resolve()
  await vi.advanceTimersByTimeAsync(100)
  expect(shown()).toEqual(['history', 'frame', 'image 9', 'live'])
})

it('still limits how long live output waits once the images are read', async () => {
  const snapshot = Promise.withResolvers<typeof SNAPSHOT>()
  const imagesRead = Promise.withResolvers<void>()
  const { shown } = createShownPane({
    snapshot: snapshot.promise,
    readImages: (ids) => imagesRead.promise.then(() => imagesFor(ids)),
    // An earlier replay that never finishes.
    runReplay: () => new Promise(() => {})
  })
  await vi.advanceTimersByTimeAsync(600)
  snapshot.resolve(SNAPSHOT)
  await vi.advanceTimersByTimeAsync(400)
  imagesRead.resolve()
  await vi.advanceTimersByTimeAsync(100)
  expect(shown()).toEqual([])
  await vi.advanceTimersByTimeAsync(750)
  expect(shown()).toEqual(['live'])
})

it('does not replay an abandoned snapshot over newer output once its turn comes', async () => {
  const earlierReplay = Promise.withResolvers<void>()
  const { shown } = createShownPane({
    readImages: async (ids) => imagesFor(ids),
    runReplay: (replay) => earlierReplay.promise.then(replay)
  })
  await vi.advanceTimersByTimeAsync(1_000)
  expect(shown()).toEqual(['live'])
  earlierReplay.resolve()
  await vi.advanceTimersByTimeAsync(100)
  expect(shown()).toEqual(['live'])
})
