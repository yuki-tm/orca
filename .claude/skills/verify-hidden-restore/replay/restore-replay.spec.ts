import { describe, expect, it, vi } from 'vitest'
import {
  HIDDEN_OUTPUT_RESTORE_FOREGROUND_TIMEOUT_MS,
  HIDDEN_OUTPUT_RESTORE_IMAGE_READ_TIMEOUT_MS
} from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output-restore/hidden-output-restore-limits'
import { createRestoreRig, type RestoreRig } from './restore-rig'
import {
  finishEverything,
  LONG_WAIT_MS,
  openFits,
  PAST_DEADLINE_MS,
  PAST_REPAINT_MS,
  printLive,
  revealAfterHiddenOutput,
  setUpFakeTime
} from './restore-steps'

vi.mock('../../../../src/renderer/src/lib/pane-manager/terminal-fit/pane-fit', async (original) =>
  (await import('./restore-steps')).heldPaneFit(original)
)
setUpFakeTime()

/** The snapshot of a terminal that drew a picture while hidden is being replayed. */
async function loseAPicture(): Promise<RestoreRig> {
  const rig = createRestoreRig({ openFits })
  await rig.hide()
  rig.print(1, { picture: true })
  await rig.reveal()
  await rig.deliverAll()
  rig.answerSnapshot()
  await rig.deliverAll()
  expect(rig.screen()).toBe('a')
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

  it('output that reaches a pane hidden again during its restore is not forgotten', async () => {
    const rig = createRestoreRig({ openFits })
    await rig.hide()
    rig.print()
    await rig.reveal()
    await rig.deliver()
    rig.answerSnapshot()
    rig.print()
    rig.flush()
    await rig.hide()
    await rig.deliverAll()
    await rig.finishReplay()
    await finishEverything(rig)
    expect(rig.screen()).toBe('ab')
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

  it('a picture lost while hidden is asked for again after the restore', async () => {
    const rig = await loseAPicture()
    await rig.finishReplay()
    expect(rig.redraws).toEqual(['restore-inline-images'])
  })

  it('a pane hidden again before the replay ends still asks for the lost picture', async () => {
    const rig = await loseAPicture()
    await rig.hide()
    await rig.finishReplay()
    expect(rig.redraws).toEqual([])
    await finishEverything(rig)
    expect(rig.screen()).toBe('a')
    expect(rig.redraws).toEqual(['restore-inline-images'])
  })

  it('a picture lost right after a move to another terminal is asked for again', async () => {
    const rig = await revealAfterHiddenOutput(false)
    await printLive(rig)
    await rig.advance(PAST_DEADLINE_MS)
    await rig.hide()
    await rig.rebind()
    rig.print(1, { picture: true })
    await finishEverything(rig)
    expect(rig.screen()).toBe('A')
    expect(rig.redraws).toEqual(['restore-inline-images'])
  })

  it('output dropped by an overflowing queue during a restore comes back after a hide', async () => {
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
    await finishEverything(rig)
    expect(rig.screen()).toBe('ab')
  })

  it('output dropped behind a waiting question during a restore comes back after a hide', async () => {
    const rig = createRestoreRig({ openFits, images: true })
    rig.print(1, { query: true })
    await rig.hide()
    await rig.reveal()
    await rig.deliver()
    rig.answerSnapshot()
    rig.print()
    rig.flush()
    await rig.deliver()
    await rig.hide()
    await rig.deliverAll()
    await rig.answerImages()
    await rig.finishReplay()
    await finishEverything(rig)
    expect(rig.screen()).toBe('ab')
  })

  it('a repair that comes due during a slow restore is still done', async () => {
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
    expect(rig.openSnapshotRequests()).toBe(1)
    await finishEverything(rig)
    expect(rig.screen()).toBe('ab')
  })

  it.each([true, false])(
    'an abandoned restore does not remove newer output (images: %s)',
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
      expect(rig.screen()).toBe('abe')
      await finishEverything(rig)
      expect(rig.screen()).toBe('abcde')
    }
  )

  it('output that still waits after a second reveal is shown in time', async () => {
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
    await rig.advance(PAST_DEADLINE_MS)
    expect(rig.screen()).toBe('b')
    await finishEverything(rig)
    expect(rig.screen()).toBe('ab')
  })
})
