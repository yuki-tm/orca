import { describe, expect, it, vi } from 'vitest'
import { createRestoreRig } from './restore-rig'
import {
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
    expect(rig.session.hiddenRestoreQueue.chunks).toHaveLength(1)
    expect(rig.session.hiddenRestore.foregroundDeadlineArmed).toBe(false)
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

  it('sentinel-during-restore: a waiting question makes main drop output without a flood', async () => {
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
    await rig.reveal()
    await rig.deliverAll()
    await rig.advance(LONG_WAIT_MS)
    expect(rig.openSnapshotRequests()).toBe(0)
    await printLive(rig)
    await rig.advance(LONG_WAIT_MS)
    expect(rig.screen()).toBe('ac')
  })
})
