import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest'
import { primeTerminalImageAddon } from '../../../../src/renderer/src/lib/pane-manager/terminal-rendering/terminal-image-addon-loader'
import {
  HIDDEN_OUTPUT_RESTORE_FLOOD_SUPPRESS_MS,
  HIDDEN_OUTPUT_RESTORE_FOREGROUND_TIMEOUT_MS
} from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output-restore/hidden-output-restore-limits'
import { createRestoreRig, type RestoreRig } from './restore-rig'

export const PAST_DEADLINE_MS = HIDDEN_OUTPUT_RESTORE_FOREGROUND_TIMEOUT_MS + 50
export const PAST_REPAINT_MS = HIDDEN_OUTPUT_RESTORE_FLOOD_SUPPRESS_MS + 100
export const LONG_WAIT_MS = 20_000

export const openFits: (() => void)[] = []

/** Stands in for the pane-fit module: a fit ends when the rig says so. */
export async function heldPaneFit(
  original: () => Promise<Record<string, unknown>>
): Promise<Record<string, unknown>> {
  return {
    ...(await original()),
    safeFitAndThen: () => {
      const fit = Promise.withResolvers<boolean>()
      const finish = (): void => fit.resolve(true)
      openFits.push(finish)
      return { completion: fit.promise, cancel: finish }
    }
  }
}

export function setUpFakeTime(): void {
  beforeAll(() => primeTerminalImageAddon())
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
}

export async function printLive(rig: RestoreRig, count = 1): Promise<void> {
  rig.print(count)
  rig.flush()
  await rig.deliverAll()
}

/** Shows `ab`, prints `cd` while hidden, and reveals: one snapshot request is open. */
export async function revealAfterHiddenOutput(images: boolean): Promise<RestoreRig> {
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

/** Answers everything that is still open until nothing moves any more. */
export async function finishEverything(rig: RestoreRig): Promise<void> {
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
