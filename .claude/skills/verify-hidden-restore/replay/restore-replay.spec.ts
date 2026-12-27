import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { primeTerminalImageAddon } from '../../../../src/renderer/src/lib/pane-manager/terminal-rendering/terminal-image-addon-loader'
import {
  HIDDEN_OUTPUT_RESTORE_FLOOD_SUPPRESS_MS,
  HIDDEN_OUTPUT_RESTORE_FOREGROUND_TIMEOUT_MS,
  HIDDEN_OUTPUT_RESTORE_IMAGE_READ_TIMEOUT_MS
} from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output-restore/hidden-output-restore-limits'
import { createRestoreRig, type RestoreRig } from './restore-rig'

const openFits = vi.hoisted((): (() => void)[] => [])
vi.mock(
  '../../../../src/renderer/src/lib/pane-manager/terminal-fit/pane-fit',
  async (original) => ({
    ...(await original<Record<string, unknown>>()),
    safeFitAndThen: () => {
      const fit = Promise.withResolvers<boolean>()
      const finish = (): void => fit.resolve(true)
      openFits.push(finish)
      return { completion: fit.promise, cancel: finish }
    }
  })
)

const PAST_DEADLINE_MS = HIDDEN_OUTPUT_RESTORE_FOREGROUND_TIMEOUT_MS + 50
const PAST_REPAINT_MS = HIDDEN_OUTPUT_RESTORE_FLOOD_SUPPRESS_MS + 100
const LONG_WAIT_MS = 20_000

beforeAll(() => primeTerminalImageAddon())
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function printLive(rig: RestoreRig, count = 1): Promise<void> {
  rig.print(count)
  rig.flush()
  await rig.deliverAll()
}

/** Shows `ab`, prints `cd` while hidden, and reveals: one snapshot request is open. */
async function revealAfterHiddenOutput(images: boolean): Promise<RestoreRig> {
  const rig = createRestoreRig({ openFits, images })
  await printLive(rig, 2)
  await rig.hide()
  rig.print(2)
  await rig.deliverAll()
  await rig.reveal()
  await rig.deliverAll()
  expect(rig.screen()).toBe('ab')
  expect(rig.openSnapshotRequests()).toBe(1)
  return rig
}

async function readImagesWithLiveOutputWaiting(): Promise<RestoreRig> {
  const rig = await revealAfterHiddenOutput(true)
  rig.answerSnapshot()
  await rig.deliverAll()
  expect(rig.openImageReads()).toBe(1)
  await printLive(rig)
  expect(rig.screen()).toBe('ab')
  return rig
}

/** Answers everything that is still open until nothing moves any more. */
async function finishEverything(rig: RestoreRig): Promise<void> {
  for (let round = 0; round < 12; round += 1) {
    await rig.reveal()
    rig.flush()
    for (let turn = 0; turn < 12; turn += 1) {
      await rig.deliverAll()
      while (rig.openSnapshotRequests() > 0) {
        rig.answerSnapshot()
      }
      await rig.deliverAll()
      await rig.answerImages()
      await rig.finishReplay()
    }
    await rig.advance(PAST_REPAINT_MS)
  }
}

describe('the promise on the real code', () => {
  it('assumes that the deadline outlasts the image read', () => {
    expect(HIDDEN_OUTPUT_RESTORE_FOREGROUND_TIMEOUT_MS).toBeGreaterThan(
      HIDDEN_OUTPUT_RESTORE_IMAGE_READ_TIMEOUT_MS
    )
  })

  it('live output waits for the snapshot and its images', async () => {
    const rig = await readImagesWithLiveOutputWaiting()
    await rig.answerImages()
    expect(rig.screen()).toBe('abcd')
    await rig.finishReplay()
    expect(rig.screen()).toBe('abcde')
  })

  it('live output from before the image read still waits for the snapshot', async () => {
    const rig = await revealAfterHiddenOutput(true)
    await printLive(rig)
    await rig.advance(HIDDEN_OUTPUT_RESTORE_FOREGROUND_TIMEOUT_MS - 100)
    rig.answerSnapshot()
    await rig.deliverAll()
    await rig.advance(200)
    expect(rig.screen()).toBe('ab')
    await rig.answerImages()
    await rig.finishReplay()
    expect(rig.screen()).toBe('abcde')
  })

  it('waiting output is shown when the replay never ends after the image read', async () => {
    const rig = await readImagesWithLiveOutputWaiting()
    await rig.answerImages()
    await rig.advance(PAST_DEADLINE_MS)
    expect(rig.screen()).toBe('abcde')
  })

  it('a pane hidden again during the image read catches up', async () => {
    const rig = await readImagesWithLiveOutputWaiting()
    await rig.hide()
    rig.print()
    await rig.answerImages()
    await rig.reveal()
    await finishEverything(rig)
    expect(rig.screen()).toBe('abcdef')
  })

  it('a restore requested during the image read does not write twice', async () => {
    const rig = await readImagesWithLiveOutputWaiting()
    rig.session.requestHiddenOutputRestoreIfNeeded()
    await finishEverything(rig)
    expect(rig.screen()).toBe('abcde')
  })

  it('a pane that moved to another terminal is not written to', async () => {
    const rig = await readImagesWithLiveOutputWaiting()
    await rig.rebind()
    const before = rig.screen()
    await rig.answerImages()
    await rig.finishReplay()
    await rig.advance(LONG_WAIT_MS)
    expect(rig.screen()).toBe(before)
  })

  it('a closed pane is not written to', async () => {
    const rig = await readImagesWithLiveOutputWaiting()
    rig.dispose()
    await rig.answerImages()
    await rig.finishReplay()
    await rig.advance(LONG_WAIT_MS)
    expect(rig.screen()).toBe('ab')
  })

  // Each walk stays under the 2 s repaint, because a later one meets the known findings.
  it.each([
    ['images', true, false],
    ['no images', false, false],
    ['a hidden tail', false, true]
  ])('random orders with %s end complete and never go back', async (_name, images, retainTail) => {
    for (let seed = 1; seed <= 400; seed += 1) {
      const rig = createRestoreRig({ openFits, images, retainTail })
      const random = createRandom(seed)
      const steps: string[] = []
      let newest = ''
      let visible = true
      let waits = 4
      const check = (): void => {
        const screen = rig.screen()
        const told = `seed ${seed}: ${steps.join(', ')} -> "${screen}"`
        expect([...screen].toSorted().join(''), told).toBe(screen)
        expect(new Set(screen).size, told).toBe(screen.length)
        expect(screen.slice(-1) >= newest, told).toBe(true)
        newest = screen.slice(-1)
      }
      const moves: [name: string, possible: () => boolean, run: () => unknown][] = [
        ['print', () => rig.printed().length < 20, () => rig.print()],
        ['flush', () => visible, () => rig.flush()],
        ['deliver', () => rig.wireLength() > 0, () => rig.deliver()],
        ['deliver', () => rig.wireLength() > 0, () => rig.deliver()],
        ['hide', () => visible, () => rig.hide()],
        ['reveal', () => !visible, () => rig.reveal()],
        ['snapshot', () => rig.openSnapshotRequests() > 0, () => rig.answerSnapshot()],
        ['images', () => rig.openImageReads() > 0, () => rig.answerImages()],
        ['fit', () => openFits.length > 0, () => rig.finishReplay()],
        ['wait', () => waits > 0, () => rig.advance((waits -= 1) && PAST_DEADLINE_MS / 3)]
      ]
      for (let step = 0; step < 36; step += 1) {
        const open = moves.filter(([, possible]) => possible())
        const [name, , run] = open[Math.floor(random() * open.length)]
        visible = name === 'reveal' || (visible && name !== 'hide')
        steps.push(name)
        await run()
        check()
      }
      await finishEverything(rig)
      check()
      expect(rig.screen(), `seed ${seed}: ${steps.join(', ')}`).toBe(rig.printed())
      rig.dispose()
      vi.clearAllTimers()
    }
  })
})

// These pass while the bug is there. When one fails, SKILL.md says what to do.
describe('known findings on the real code', () => {
  it.each([true, false])(
    'abandoned-replay: an abandoned restore removes newer output (images: %s)',
    async (images) => {
      const rig = await revealAfterHiddenOutput(images)
      const release = rig.occupyReplayQueue()
      rig.answerSnapshot()
      await rig.deliverAll()
      await rig.answerImages()
      await printLive(rig)
      await rig.advance(PAST_DEADLINE_MS)
      expect(rig.screen()).toBe('abe')
      await release()
      expect(rig.screen()).toBe('abcd')
      await rig.finishReplay()
      await printLive(rig)
      expect(rig.screen()).toBe('abcdf')
    }
  )

  it('repaint-during-restore: a repair that comes due during a slow restore is forgotten', async () => {
    const rig = createRestoreRig({ openFits })
    rig.print()
    await rig.hide()
    await rig.deliverAll()
    await rig.reveal()
    rig.answerSnapshot()
    await rig.deliverAll()
    await rig.hide()
    rig.print()
    await rig.reveal()
    await rig.deliverAll()
    await rig.advance(PAST_REPAINT_MS)
    await rig.finishReplay()
    await rig.advance(LONG_WAIT_MS)
    expect(rig.openSnapshotRequests()).toBe(0)
    await printLive(rig)
    await rig.advance(LONG_WAIT_MS)
    expect(rig.screen()).toBe('ac')
  })

  it('deadline-after-reveal: waiting output has no time limit after a second reveal', async () => {
    const rig = createRestoreRig({ openFits })
    await rig.hide()
    rig.print()
    await rig.reveal()
    await printLive(rig)
    rig.answerSnapshot('unavailable')
    await rig.hide()
    await rig.deliverAll()
    await rig.advance(PAST_DEADLINE_MS)
    await rig.reveal()
    await rig.deliverAll()
    await rig.advance(LONG_WAIT_MS)
    expect(rig.session.hiddenOutputRestorePendingChunks).toHaveLength(1)
    expect(rig.session.hiddenOutputRestoreForegroundDeadlineTimer).toBeNull()
    expect(rig.screen()).toBe('')
  })

  it('sentinel-during-restore: a gap reported by a drop notice is forgotten', async () => {
    const rig = createRestoreRig({ openFits, images: true })
    rig.print()
    rig.overflowMainQueue()
    await rig.deliverAll()
    rig.answerSnapshot()
    rig.print()
    rig.flush()
    await rig.hide()
    await rig.deliverAll()
    await rig.answerImages()
    await rig.finishReplay()
    await rig.reveal()
    await rig.deliverAll()
    await rig.advance(LONG_WAIT_MS)
    expect(rig.openSnapshotRequests()).toBe(0)
    await printLive(rig)
    await rig.advance(LONG_WAIT_MS)
    expect(rig.screen()).toBe('ac')
  })
})

function createRandom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}
