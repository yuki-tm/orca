import { describe, expect, it, vi } from 'vitest'
import { createRestoreRig } from './restore-rig'
import { finishEverything, openFits, PAST_DEADLINE_MS, setUpFakeTime } from './restore-steps'

vi.mock('../../../../src/renderer/src/lib/pane-manager/terminal-fit/pane-fit', async (original) =>
  (await import('./restore-steps')).heldPaneFit(original)
)
setUpFakeTime()

describe('the promise in random orders', () => {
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
      let redrawsNeeded = 0
      const check = (): void => {
        const screen = rig.screen()
        const told = `seed ${seed}: ${steps.join(', ')} -> "${screen}"`
        expect([...screen].toSorted().join(''), told).toBe(screen)
        expect(new Set(screen).size, told).toBe(screen.length)
        expect(screen.slice(-1) >= newest, told).toBe(true)
        newest = screen.slice(-1)
      }
      const losePicture = (): void => {
        redrawsNeeded = rig.redraws.length + 1
        rig.print(1, { picture: true })
      }
      const moves: [name: string, possible: () => boolean, run: () => unknown][] = [
        ['print', () => rig.printed().length < 20, () => rig.print()],
        ['picture', () => !visible && rig.printed().length < 20, () => losePicture()],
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
      expect(rig.redraws.length, `seed ${seed}: ${steps.join(', ')}`).toBeGreaterThanOrEqual(
        redrawsNeeded
      )
      rig.dispose()
      vi.clearAllTimers()
    }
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
