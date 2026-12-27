import { withTimeout } from '../../../../../../shared/concurrency/promise-timeout-fallback'
import { splitAtAlternateScreenEntry } from '../../../../../../shared/terminal/protocol/escape/terminal-alternate-screen-split'
import { buildMainModelSnapshotReplayWrites } from '../../snapshots/terminal-snapshot-replay-paint'
import { namePlaceholderImages, readPlaceholderImages } from '../reattach/placeholder-image-restore'
import type { ConnectPanePtySession } from '../connect-pane-pty-session'
import type { HiddenRestoreProgress } from '../pane-session-field-groups'
import { HIDDEN_OUTPUT_RESTORE_IMAGE_READ_TIMEOUT_MS } from './hidden-output-restore-limits'

type SnapshotImageSession = HiddenRestoreProgress &
  Pick<ConnectPanePtySession, 'armHiddenOutputRestoreForegroundDeadline'>

/** Commands that rebuild a snapshot's images, split by the screen they must be written on. */
type SnapshotImages = { normal: string[]; later: string[] }

/** Read before the replay, whose writes must not be split by a wait; null when no cell names an image. */
export function readSnapshotImages(
  session: SnapshotImageSession,
  ptyId: string | null,
  snapshot: Parameters<typeof buildMainModelSnapshotReplayWrites>[0]
): Promise<SnapshotImages | null> | null {
  const named =
    ptyId &&
    namePlaceholderImages(
      ptyId,
      buildMainModelSnapshotReplayWrites(snapshot, { paneOnAlternateScreen: false })
    )
  if (!named || named.normalIds.length + named.laterIds.length === 0) {
    return null
  }
  const read = (ids: number[]): Promise<string[]> | string[] =>
    ids.length > 0 ? readPlaceholderImages(ptyId, ids) : []
  // Why: the deadline would drain live output ahead of the snapshot, so it restarts after the read.
  session.hiddenRestore.cancelForegroundDeadline()
  return withTimeout(
    Promise.all([read(named.normalIds), read(named.laterIds)]).then(([normal, later]) => ({
      normal,
      later
    })),
    HIDDEN_OUTPUT_RESTORE_IMAGE_READ_TIMEOUT_MS,
    null
  ).finally(() => {
    session.hiddenRestore.cancelForegroundDeadline()
    session.armHiddenOutputRestoreForegroundDeadline()
  })
}

/** Puts images before the alternate screen's entry, because leaving that screen wipes later ones. */
export function insertNormalScreenImages(writes: string[], commands: string[]): string[] {
  if (commands.length === 0) {
    return writes
  }
  const ansi = writes.join('')
  const entry = splitAtAlternateScreenEntry(ansi)?.normalAnsi.length ?? 0
  return [ansi.slice(0, entry), ...commands, ansi.slice(entry)]
}
