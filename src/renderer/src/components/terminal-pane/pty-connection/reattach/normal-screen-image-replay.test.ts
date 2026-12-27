import { Terminal } from '@xterm/headless'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { primeTerminalImageAddon } from '@/lib/pane-manager/terminal-rendering/terminal-image-addon-loader'
import { buildMainModelSnapshotReplayWrites } from '../../snapshots/terminal-snapshot-replay-paint'
import { insertNormalScreenImages } from '../output-restore/hidden-output-restore-images'
import { createPlaceholderImageReplay } from './placeholder-image-restore'
import type { ReattachPayloadContext } from './reattach-payload-context'

const ENTER = '\x1b[?1049h'
const cellNaming = (imageId: number): string => `\x1b[38;5;${imageId}m\u{10EEEE}\u0305\u0305\x1b[m`
const imageCommand = (imageId: number): string => `\x1b_Gi=${imageId}\x1b\\`

/** Main's snapshot of a full-screen program: its frame carries its own entry, which the replay repeats. */
const SNAPSHOT_WRITES = buildMainModelSnapshotReplayWrites(
  {
    data: `\x1b[0m${ENTER}\x1b[Hframe`,
    scrollbackAnsi: `${cellNaming(7)} shell`,
    alternateScreen: true
  },
  { paneOnAlternateScreen: false }
)

beforeAll(() => primeTerminalImageAddon())
beforeEach(() => {
  vi.stubGlobal('window', {
    api: {
      pty: { getPlaceholderImages: async (_: string, ids: number[]) => ids.map(imageCommand) }
    }
  })
})
afterEach(() => vi.unstubAllGlobals())

/** The screen each image lands on; leaving the alternate screen wipes the images written there. */
async function screensOfImages(writes: string[]): Promise<Record<string, string>> {
  const terminal = new Terminal({ allowProposedApi: true })
  const screens: Record<string, string> = {}
  for (const write of writes) {
    const imageId = /_Gi=(\d+)/.exec(write)?.[1]
    if (imageId) {
      screens[imageId] = terminal.buffer.active.type
    }
    await new Promise<void>((resolve) => terminal.write(write, resolve))
  }
  expect(terminal.buffer.active.type).toBe('alternate')
  terminal.dispose()
  return screens
}

async function reattachWrites(replay: string[]): Promise<string[]> {
  const written: string[] = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the replay reads only these two members.
  const ctx = {
    ptyId: 'pty-1',
    isCurrentReattachPayload: () => true
  } as unknown as ReattachPayloadContext
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the replay reads only the terminal and the writer.
  const session = {
    pane: { terminal: new Terminal({ allowProposedApi: true }) },
    writeReplayData: (data: string) => written.push(data)
  } as unknown as Parameters<typeof createPlaceholderImageReplay>[0]
  const { writeReplayText, restoreImagesAfterPresent } = createPlaceholderImageReplay(session, ctx)
  await writeReplayText(replay)
  await restoreImagesAfterPresent()
  return written
}

it('puts a shell image on the normal screen when a hidden full-screen program is restored', async () => {
  const writes = insertNormalScreenImages(SNAPSHOT_WRITES, [imageCommand(7)])
  expect(await screensOfImages(writes)).toEqual({ 7: 'normal' })
})

it('puts a shell image on the normal screen when a full-screen program is reattached', async () => {
  const writes = await reattachWrites(SNAPSHOT_WRITES)
  expect(await screensOfImages(writes)).toEqual({ 7: 'normal' })
})

// A relay replays raw output, where the shell may have shown an image between two programs.
it.each([
  ['exits', '\x1b[?1049l'],
  ['is cleared by a terminal reset', '\x1bc']
])('keeps images shown after an earlier program %s', async (_, leave) => {
  const replay = `${cellNaming(7)}${ENTER}first${leave}${cellNaming(8)}${ENTER}second`
  const writes = await reattachWrites([replay])
  expect(await screensOfImages(writes)).toEqual({ 7: 'normal', 8: 'normal' })
})
