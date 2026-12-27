import { describe, expect, it, vi } from 'vitest'
import { createRestoreRig } from './restore-rig'
import { finishEverything, openFits, PAST_DEADLINE_MS, setUpFakeTime } from './restore-steps'

const SEEDS = 800

vi.mock('../../../../src/renderer/src/lib/pane-manager/terminal-fit/pane-fit', async (original) =>
  (await import('./restore-steps')).heldPaneFit(original)
)
setUpFakeTime()

describe('the promise in random orders', () => {
  // Up to 3.2 s of waiting per walk, so the 750 ms limit and the 2 s repaint can both fall inside it.
  it.each([
    ['images', true, false],
    ['no images', false, false],
    ['a hidden tail', false, true]
  ])('random orders with %s end complete and never go back', async (_name, images, retainTail) => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const rig = createRestoreRig({ openFits, images, retainTail })
      const random = createRandom(seed)
      const steps: string[] = []
      let newest = ''
      let visible = true
      let waits = 12
      let overflows = 1
      let refusals = 2
      let rebuilds = 1
      let release: (() => Promise<void>) | null = null
      let redrawsNeeded = 0
      const check = (): void => {
        const screen = rig.screen()
        const told = `seed ${seed}: ${steps.join(', ')} -> "${screen}"`
        expect([...screen].toSorted().join(''), told).toBe(screen)
        expect(new Set(screen).size, told).toBe(screen.length)
        expect(screen.slice(-1) >= newest, told).toBe(true)
        const waitsWithoutLimit =
          visible &&
          rig.session.hiddenRestoreQueue.blocksOutput &&
          !rig.session.hiddenRestore.foregroundDeadlineArmed &&
          rig.openImageReads() === 0
        expect(waitsWithoutLimit, told).toBe(false)
        newest = screen.slice(-1)
      }
      const losePicture = (): void => {
        redrawsNeeded = rig.redraws.length + 1
        rig.print(1, { picture: true })
      }
      const moves: [name: string, possible: () => boolean, run: () => unknown][] = [
        ['print', () => rig.printed().length < 20, () => rig.print()],
        ['picture', () => !visible && rig.printed().length < 20, () => losePicture()],
        [
          'question',
          () => visible && rig.printed().length < 20,
          () => rig.print(1, { query: true })
        ],
        ['flush', () => visible || rig.mainOwesNotice(), () => rig.flush()],
        [
          'overflow',
          () => visible && overflows > 0 && !rig.mainOwesNotice(),
          () => {
            overflows -= 1
            rig.overflowMainQueue()
          }
        ],
        ['deliver', () => rig.wireLength() > 0, () => rig.deliver()],
        ['deliver', () => rig.wireLength() > 0, () => rig.deliver()],
        ['hide', () => visible, () => rig.hide()],
        ['reveal', () => !visible, () => rig.reveal()],
        ['snapshot', () => rig.openSnapshotRequests() > 0, () => rig.answerSnapshot()],
        [
          'no snapshot',
          () => rig.openSnapshotRequests() > 0 && refusals > 0,
          () => {
            refusals -= 1
            rig.answerSnapshot('unavailable')
          }
        ],
        ['images', () => rig.openImageReads() > 0, () => rig.answerImages()],
        ['fit', () => openFits.length > 0, () => rig.finishReplay()],
        [
          'other rebuild',
          () => rebuilds > 0,
          () => {
            rebuilds -= 1
            release = rig.occupyReplayQueue()
          }
        ],
        [
          'other rebuild ends',
          () => release !== null,
          async () => {
            await release?.()
            release = null
          }
        ],
        ['wait', () => waits > 0, () => rig.advance((waits -= 1) && PAST_DEADLINE_MS / 3)]
      ]
      for (let step = 0; step < 48; step += 1) {
        const open = moves.filter(([, possible]) => possible())
        const [name, , run] = open[Math.floor(random() * open.length)]
        visible = name === 'reveal' || (visible && name !== 'hide')
        steps.push(name)
        await run()
        check()
      }
      await release?.()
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
