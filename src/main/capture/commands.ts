import type { CaptureRegion } from '../../shared/capture/region'
import { findPopup } from '../windows/popup'
import { getRegionSelector } from './region'
import { screen } from 'electron'
import { setTimeout as delay } from 'node:timers/promises'
import type { ActorRefFrom } from 'xstate'
import { errorCodeOf, KeyrecError } from '../../shared/errors'
import type { recordingMachine } from '../../shared/machine/recordingMachine'
import { getPermissionsService } from '../services/permissions'
import { getPathsService } from '../services/paths'
import { getSettingsService } from '../services/settings'
import { getCaptureCapabilities } from './capabilities'
import { getCaptureWindow, isScreenRefusal } from './capture-window'
import { ChunkWriter } from './chunk-writer'
import { checkRecordingSpace, monitorRecordingSpace } from './disk-guard'
import { armDisplayMedia } from './display-media'
import { CaptureService } from './service'
import { getSourceLister } from './sources'
import type { RecordingSource } from '../../shared/ipc/recording'
import { captureFaults, faultyChunkFs } from './test-faults'
import {
  getRecordingSnapshot,
  setCountdown,
  setRecordingInputs,
  setRecordingSource,
} from './recording-snapshot'
import { emitRecordingWarning } from './recording-warnings'

/** How often a start blocked for want of disk asks the volume again. */
const DISK_RECHECK_MS = 2000

export class RecordingCommands {
  private pending: Promise<void> = Promise.resolve()
  private preparation?: AbortController
  private session?: CaptureService
  private removeListeners: (() => void)[] = []
  private disposed = false
  private diskTimer?: ReturnType<typeof setInterval>

  constructor(private readonly actor: ActorRefFrom<typeof recordingMachine>) {}

  private enqueue(command: () => Promise<void>): Promise<void> {
    const result = this.pending.then(command)
    this.pending = result.catch(() => undefined)
    return result
  }

  toggle(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    if (this.preparation) {
      this.preparation.abort()
      return getCaptureWindow().cancel()
    }
    if (this.session) return this.enqueue(() => this.finish())
    return this.start(false)
  }

  /**
   * Opens the region overlay. `fallback` is the source to go back to when Esc closes it while no area
   * is kept (the source before REGION was chosen in Sources).
   */
  startRegion(fallback?: RecordingSource): Promise<void> {
    if (this.disposed || this.preparation || this.session) return Promise.resolve()
    return this.start(true, fallback)
  }

  /**
   * The choice of the Sources view (DESIGN_SPEC 4.2): it holds for the next recording. REGION opens
   * the crosshair overlay at once; Enter there goes back to Sources with the area kept (the machine's
   * `regionConfirmed`), and the next start, from Sources or from Idle, records that area. Esc keeps
   * the area kept before, if there is one, or else goes back to the source chosen before. Any other
   * source forgets the area (`forgetRegion`).
   */
  chooseSource(source: RecordingSource): Promise<void> {
    if (this.disposed) return Promise.resolve()
    const before = getRecordingSnapshot().source
    setRecordingSource(source)
    if (source.kind === 'region') return this.startRegion(before)
    this.actor.send({ type: 'forgetRegion' })
    return Promise.resolve()
  }

  private start(regionRequested: boolean, fallback?: RecordingSource): Promise<void> {
    if (this.actor.getSnapshot().matches('done')) this.actor.send({ type: 'newRecording' })
    if (this.actor.getSnapshot().matches('error')) this.actor.send({ type: 'back' })
    const from = this.actor.getSnapshot()
    const fromSources =
      from.matches('sourceSelect') && (regionRequested || this.keptRegion() !== null)
    if (!from.matches('idle') && !fromSources) return Promise.resolve()
    const controller = new AbortController()
    this.preparation = controller
    return this.enqueue(() => this.prepare(controller.signal, regionRequested, fallback)).finally(
      () => {
        this.preparation = undefined
      },
    )
  }

  /**
   * The area confirmed in the overlay, while REGION is still the choice: what a start from Idle or
   * from Sources records. `null` otherwise.
   */
  private keptRegion(): CaptureRegion | null {
    const snapshot = this.actor.getSnapshot()
    if (!snapshot.matches('idle') && !snapshot.matches('sourceSelect')) return null
    if (getRecordingSnapshot().source.kind !== 'region') return null
    return snapshot.context.region
  }

  togglePause(): Promise<void> {
    const session = this.session
    return this.enqueue(async () => {
      if (!this.disposed && session && session === this.session) await session.togglePause()
    })
  }

  /** The mute of the ⋯ menu (`recording.setMicMuted`). Nothing when nothing records. */
  setMicMuted(muted: boolean): Promise<void> {
    const session = this.session
    return this.enqueue(async () => {
      if (!this.disposed && session && session === this.session) await session.setMicMuted(muted)
    })
  }

  /**
   * The Mute mic hotkey (`hotkeys.micMute`, DESIGN_SPEC 4.4): mutes the mic of the recording that
   * runs, or brings it back. Nothing when nothing records or the recording has no microphone.
   */
  toggleMicMuted(): Promise<void> {
    return this.setMicMuted(!this.actor.getSnapshot().context.micMuted)
  }

  /** Mute system of the pill (`recording.setSystemMuted`). Nothing when nothing records. */
  setSystemMuted(muted: boolean): Promise<void> {
    const session = this.session
    return this.enqueue(async () => {
      if (!this.disposed && session && session === this.session) await session.setSystemMuted(muted)
    })
  }

  /** Add marker of the ⋯ menu (`recording.addMarker`): its time in the media, or null. */
  async addMarker(): Promise<{ atMs: number } | null> {
    const session = this.session
    if (this.disposed || !session) return null
    return session.addMarker()
  }

  /**
   * Add marker from the global hotkey (DESIGN_SPEC 5): as the ⋯ menu's, and like it nothing while
   * paused (4.5: a marker would fall on the cut).
   */
  async addMarkerFromHotkey(): Promise<{ atMs: number } | null> {
    if (!this.actor.getSnapshot().matches('recording')) return null
    return this.addMarker()
  }

  /** Discard of the ⋯ menu (`recording.discard`): stops, trashes, and goes back to Idle. */
  discard(): Promise<void> {
    const session = this.session
    if (this.disposed || !session) return Promise.resolve()
    return this.enqueue(async () => {
      if (session !== this.session) return
      this.clearListeners()
      try {
        await session.discard()
      } finally {
        this.session = undefined
      }
    })
  }

  pauseIfRecording(): Promise<void> {
    const session = this.session
    return this.enqueue(async () => {
      if (session && session === this.session && this.actor.getSnapshot().matches('recording'))
        await session.togglePause()
    })
  }

  private async prepare(
    signal: AbortSignal,
    regionRequested: boolean,
    fallback?: RecordingSource,
  ): Promise<void> {
    const capture = getCaptureWindow()
    let writer: ChunkWriter | undefined
    try {
      signal.throwIfAborted()
      const settings = getSettingsService().get()
      const permissions = getPermissionsService()
      if (settings.capture.micEnabled) await permissions.request('microphone')
      signal.throwIfAborted()
      permissions.assertGranted(settings.capture.micEnabled ? ['screen', 'microphone'] : ['screen'])
      const paths = getPathsService()
      await checkRecordingSpace(await paths.ensureOutputDir())
      const caps = getCaptureCapabilities()
      const systemAudio = settings.capture.systemAudioEnabled && caps.systemAudio.available
      const usePicker = caps.systemPicker || caps.displayServer === 'wayland'
      // The area confirmed in the overlay earlier, for a start from Idle or Sources while REGION is
      // the choice; none for any other start.
      const region = regionRequested ? undefined : (this.keptRegion() ?? undefined)
      if ((regionRequested || region) && usePicker)
        throw new KeyrecError('CAP_E_STREAM', 'Region selection requires a known display')
      if (regionRequested) {
        const selector = getRegionSelector()
        const cancel = () => {
          selector.cancel()
        }
        signal.throwIfAborted()
        const fromSources = this.actor.getSnapshot().matches('sourceSelect')
        if (!fromSources) this.actor.send({ type: 'selectSource' })
        this.actor.send({ type: 'selectRegion' })
        signal.addEventListener('abort', cancel)
        const selection = await selector.select().finally(() => {
          signal.removeEventListener('abort', cancel)
        })
        if (selection.status === 'cancelled') {
          // Esc with no area kept from before: the source goes back to the one chosen before REGION.
          if (fallback && this.actor.getSnapshot().context.region === null)
            setRecordingSource(fallback)
          // Esc goes back to where the overlay was opened from: Sources, or Idle.
          this.actor.send({ type: fromSources ? 'back' : 'cancelled' })
          if (!this.disposed) findPopup()?.show()
          return
        }
        // Enter goes back to Sources with the area kept, and does not start (the start from Sources
        // records it).
        this.actor.send({ type: 'regionConfirmed', region: selection.region })
        if (!this.disposed) findPopup()?.show()
        return
      }
      let source
      const chosen = getRecordingSnapshot().source
      const kind = !region && chosen.kind === 'window' ? 'window' : 'screen'
      if (!usePicker) {
        const { sources } = await getSourceLister().list({ kind, thumbnails: false })
        const displayId = region ? region.displayId : screen.getPrimaryDisplay().id
        const picked =
          !region && chosen.id !== null ? sources.find((item) => item.id === chosen.id) : undefined
        source =
          picked ??
          (kind === 'window'
            ? undefined
            : sources.find((item) => item.displayId === String(displayId))) ??
          (!region && sources.length === 1 ? sources[0] : undefined)
        if (!source) throw new KeyrecError('CAP_E_STREAM', 'The selected display is unavailable')
      }
      signal.throwIfAborted()
      await capture.warmUp()
      signal.throwIfAborted()
      if (capture.webContentsId === undefined) throw new KeyrecError('CAP_E_STREAM')
      const lease = armDisplayMedia({
        source: source && { id: source.id, name: source.name },
        kinds: [kind],
        systemAudio,
        webContentsId: capture.webContentsId,
      })
      const prepared = await capture
        .prepare({
          video: region
            ? {
                quality: settings.capture.quality,
                region: {
                  x: region.x,
                  y: region.y,
                  width: region.width,
                  height: region.height,
                  displayWidth: region.displayWidth,
                  displayHeight: region.displayHeight,
                },
              }
            : { quality: settings.capture.quality },
          mic: settings.capture.micEnabled
            ? { deviceId: settings.capture.micDeviceId ?? undefined }
            : null,
          systemAudio: systemAudio ? {} : null,
        })
        .finally(() => {
          lease.cancel()
        })
      signal.throwIfAborted()
      if (region) {
        const selector = getRegionSelector()
        this.removeListeners.push(() => {
          selector.hideFrame()
        })
        await selector.showFrame(region)
      }
      setCountdown(Date.now() + settings.general.countdownSec * 1000, settings.general.countdownSec)
      this.actor.send({ type: 'prepared' })
      await delay(settings.general.countdownSec * 1000, undefined, { signal })
      const { dir } = await paths.createRecordingFolder()
      // The `enospc@chunk:N` fault of a test run (./test-faults.ts): the N-th chunk meets a full disk.
      const enospcChunk = captureFaults()?.enospcChunk()
      writer = await ChunkWriter.open({
        dir,
        ...(enospcChunk === undefined ? {} : { fs: faultyChunkFs(enospcChunk) }),
        tracks: prepared.tracks,
        sources: {
          video: prepared.video && { kind: region ? 'region' : kind, ...prepared.video },
          mic: prepared.mic,
          systemAudio: prepared.systemAudio === 'active',
        },
      })
      signal.throwIfAborted()
      const session = new CaptureService(this.actor, capture, writer, undefined, {
        hasMic: prepared.mic,
        hasSystemAudio: prepared.systemAudio === 'active',
        output: { format: settings.capture.format, quality: settings.capture.quality },
      })
      const stopAfterFailure = (): void => {
        void this.enqueue(() => this.finish()).catch(() => undefined)
      }
      const systemAudioActive = prepared.systemAudio === 'active'
      // What the pill's mute buttons act on (DESIGN_SPEC 4.4): a mic that is off is "unavailable".
      setRecordingInputs({ micAvailable: prepared.mic, systemAvailable: systemAudioActive })
      let micGone = false
      this.removeListeners.push(
        capture.onTrackEnded((track) => {
          // The screen going away ends the recording; a microphone that goes away does not: the
          // recording goes on without it, and the pop-up says so (docs/plan/02 section 4, Jornada 12).
          if (track === 'video') stopAfterFailure()
          else if (track === 'mic' && prepared.mic && !micGone) {
            micGone = true
            setRecordingInputs({ micAvailable: false, systemAvailable: systemAudioActive })
            emitRecordingWarning({ kind: 'micDisconnected', systemAudio: systemAudioActive })
          }
        }),
        capture.onFailure(stopAfterFailure),
        writer.onError(stopAfterFailure),
        writer.onBackpressure(({ level }) => {
          if (level === 'critical') void this.pauseIfRecording().catch(stopAfterFailure)
        }),
      )
      await session.start()
      this.session = session
      const sessionWriter = writer
      this.removeListeners.push(
        monitorRecordingSpace(dir, {
          // SM-27: the warning first, while there is time left; under 200 MiB, the stop.
          warn: (minutesLeft) => {
            emitRecordingWarning({ kind: 'lowDisk', minutesLeft })
          },
          stop: () => {
            emitRecordingWarning({ kind: 'diskFull' })
            stopAfterFailure()
          },
          writtenBytes: () => {
            const stats = sessionWriter.stats()
            return stats.appendedBytes + stats.queuedBytes
          },
        }),
      )
      if (signal.aborted) await this.finish()
    } catch (cause) {
      this.clearListeners()
      await capture.cancel()
      await writer?.close({ state: 'error' })
      if (signal.aborted || isScreenRefusal(cause)) {
        this.actor.send({ type: 'cancelled' })
      } else {
        const code = errorCodeOf(cause) ?? 'CAP_E_STREAM'
        this.actor.send({ type: 'failed', code })
        // Too little disk to start is an expected refusal: Idle is blocked with "Can't start
        // recording" (DESIGN_SPEC 3.7) until the disk has room again, and the command itself does
        // not fail on top of it.
        if (code !== 'CAP_E_DISK_LOW') throw cause
        this.watchDiskFreed()
      }
    }
  }

  /**
   * While Idle is blocked for want of disk, asks the volume every DISK_RECHECK_MS and unlocks Idle
   * (`diskFreed`) once a recording could start ("goes by itself when space returns", 3.7). Stops when
   * the block is gone, whatever ended it.
   */
  private watchDiskFreed(): void {
    if (this.diskTimer !== undefined) return
    const blocked = (): boolean => {
      // The block outlives Idle (the person may be in Sources or Settings): watch until the disk has room.
      return this.actor.getSnapshot().context.diskBlocked
    }
    let checking = false
    const tick = async (): Promise<void> => {
      if (checking) return
      if (this.disposed || !blocked()) {
        this.stopDiskWatch()
        return
      }
      checking = true
      try {
        await checkRecordingSpace(await getPathsService().ensureOutputDir())
        this.stopDiskWatch()
        if (blocked()) this.actor.send({ type: 'diskFreed' })
      } catch {
        // Still too little: ask again on the next tick.
      } finally {
        checking = false
      }
    }
    this.diskTimer = setInterval(() => void tick(), DISK_RECHECK_MS)
    this.diskTimer.unref()
  }

  private stopDiskWatch(): void {
    if (this.diskTimer !== undefined) clearInterval(this.diskTimer)
    this.diskTimer = undefined
  }

  private clearListeners(): void {
    for (const unsubscribe of this.removeListeners.splice(0)) unsubscribe()
  }

  private async finish(): Promise<void> {
    const session = this.session
    if (!session) return
    this.clearListeners()
    try {
      await session.stop(false)
    } finally {
      this.session = undefined
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.stopDiskWatch()
    if (this.preparation) {
      this.preparation.abort()
      await getCaptureWindow().cancel()
    }
    await this.enqueue(() => this.finish())
  }
}
