import { Terminal } from '@xterm/headless'
import { createTerminalStructuralReplayCoordinator } from '../../../../src/renderer/src/lib/pane-manager/terminal-replay/terminal-structural-replay-coordinator'
import type { ConnectPanePtySession } from '../../../../src/renderer/src/components/terminal-pane/pty-connection/connect-pane-pty-session'
import { bindSnapshotKittyKeyboardModes } from '../../../../src/renderer/src/components/terminal-pane/pty-connection/emulation/snapshot-kitty-keyboard-modes'
import { bindFreshSpawnFollowReset } from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output/fresh-spawn-follow-reset'
import { bindForegroundOutputRefresh } from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output/foreground-output-refresh'
import { bindLiveDataCallback } from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output/live-data-callback'
import { RendererOrderedSequence } from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output/renderer-ordered-sequence'
import { bindWritePtyOutputToXterm } from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output/write-pty-output-to-xterm'
import { bindHiddenOutputFloodRepaint } from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output-restore/hidden-output-flood-repaint'
import { bindAbandonHiddenOutputRestore } from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output-restore/hidden-output-restore-abandon'
import { bindHiddenOutputRestoreChunk } from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output-restore/hidden-output-restore-chunk'
import { bindHiddenOutputRestoreDrain } from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output-restore/hidden-output-restore-drain'
import { bindHiddenOutputRestoreRequest } from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output-restore/hidden-output-restore-request'
import { bindHiddenOutputRestoreSnapshot } from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output-restore/hidden-output-restore-snapshot'
import {
  bindHiddenOutputRestoreDemand,
  bindHiddenOutputRestorePtyReset,
  bindHiddenOutputRestoreReset,
  initializeHiddenOutputRestoreState
} from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output-restore/hidden-output-restore-state'
import { bindSerializeHiddenOutputSnapshot } from '../../../../src/renderer/src/components/terminal-pane/pty-connection/output-restore/hidden-output-snapshot-serialize'
import { TerminalStreamPosition } from '../../../../src/renderer/src/components/terminal-pane/pty-transport/delivery/terminal-stream-position'
import { TerminalKittyKeyboardModeTracker } from '../../../../src/shared/terminal/protocol/input-modes/terminal-kitty-keyboard-mode-tracker'
import { GRID } from './main-stand-in'

type Loose = Record<string, unknown>

function named<T>(value: unknown): T {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a rig stands in for app objects and supplies the members this path reads.
  return value as T
}

/** Members as given; every other one is a no-op the restore does not own. */
function paneSessionStub(members: Loose): Loose {
  return new Proxy(members, {
    get: (target, key) => (typeof key === 'string' && key in target ? target[key] : () => undefined)
  })
}

/** A pane session with the app's own restore functions bound to a headless terminal. */
export function createRestorePane(getPtyId: () => string) {
  const terminal = new Terminal({ allowProposedApi: true, ...GRID })
  const kittyKeyboardModes = new TerminalKittyKeyboardModeTracker()
  kittyKeyboardModes.reset()
  const isVisibleRef = { current: true }
  const transport = { getPtyId }
  const session = named<ConnectPanePtySession>(
    paneSessionStub({
      disposed: false,
      pane: { id: 1, leafId: 'leaf-1', terminal },
      manager: {},
      deps: {
        tabId: 'tab-1',
        worktreeId: 'worktree-1',
        isVisibleRef,
        isActiveRef: { current: true },
        paneTransportsRef: { current: new Map([[1, transport]]) },
        replayingPanesRef: { current: new Map() }
      },
      transport,
      transportStreamGeneration: 1,
      structuralReplayCoordinator: createTerminalStructuralReplayCoordinator(named(terminal)),
      streamPosition: new TerminalStreamPosition(),
      kittyKeyboardModes,
      agentCompletionCoordinator: {
        observeOutputActivity: () => {},
        observeHiddenOutputActivity: () => {}
      },
      startupTiming: undefined,
      idleCursorReset: { processOutput: (data: string) => data, request: () => '' },
      paneStartup: null,
      mainSideEffectAuthority: true,
      reattachDeferral: { active: false },
      pendingReplayData: null,
      pendingHiddenSnapshotFit: null,
      legacyRelayBridgePtyId: null,
      modelRestoreSubscribedPtyId: null,
      hiddenDeliverySyncedPtyId: null,
      releaseHiddenDeliveryClaim: null,
      remoteOutputGatedPtyId: null,
      unregisterModelRestoreNeeded: null,
      codexBackfillErrorDetector: null,
      commandCodeOutputStatusDetector: null,
      hiddenStartupRendererQueryPending: '',
      skippedQueryCarry: null,
      isPaneOnAlternateScreen: () => false,
      canUseMainBufferSnapshot: (id: string | null) => id !== null,
      canUseHiddenOutputSnapshot: (id: string | null) => id !== null,
      isHiddenDeliveryGateManagedPty: (id: string | null) => id !== null,
      takeHiddenStartupRendererQueryPendingForForeground: () => null,
      metaAfterConsumingCurrentChars: (meta: unknown) => meta,
      shouldSkipHiddenRendererOutput: () => false
    })
  )
  initializeHiddenOutputRestoreState(session)
  session.rendererSequence = new RendererOrderedSequence(session)
  bindFreshSpawnFollowReset(session)
  bindSnapshotKittyKeyboardModes(session)
  bindForegroundOutputRefresh(session)
  bindHiddenOutputFloodRepaint(session)
  bindHiddenOutputRestoreDemand(session)
  bindHiddenOutputRestoreReset(session)
  bindHiddenOutputRestorePtyReset(session)
  bindHiddenOutputRestoreChunk(session)
  bindHiddenOutputRestoreDrain(session)
  bindAbandonHiddenOutputRestore(session)
  bindSerializeHiddenOutputSnapshot(session)
  bindHiddenOutputRestoreSnapshot(session)
  bindHiddenOutputRestoreRequest(session)
  bindWritePtyOutputToXterm(session)
  bindLiveDataCallback(session)
  const redraws: string[] = []
  const loose = named<Loose>(session)
  loose.requestRemoteProgramRedraw = (reason: string): void => void redraws.push(reason)
  loose.writePtyOutputToXterm = (data: string): void => terminal.write(data)
  loose.writeReplayData = (data: string): void => terminal.write(data)
  loose.schedulePendingStartupCommandDelivery = (): void => {}
  loose.writeReplayEpilogue = (data: string): void => terminal.write(data)
  return { session, terminal, isVisibleRef, redraws }
}
