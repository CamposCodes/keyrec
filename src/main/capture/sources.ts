import { BrowserWindow, desktopCapturer } from 'electron'
import { KeyrecError } from '../../shared/errors'
import type { CaptureCapabilities } from '../../shared/ipc/capture-caps'
import {
  CAPTURE_SOURCE_KINDS,
  captureSourceSchema,
  SOURCE_LIMITS,
  SOURCE_THUMBNAIL_SIZE,
  type CaptureSource,
  type CaptureSourceKind,
  type ListSourcesRequest,
  type SourceList,
} from '../../shared/ipc/capture-sources'
import { createLogger, type Logger } from '../log'
import { getPermissionsService } from '../services/permissions'
import { getCaptureCapabilities } from './capabilities'

// The screens and windows that the picker offers (CAP-05). The IPC side is
// src/shared/ipc/capture-sources.ts (the contract, and the facts measured on the real Electron) and
// src/main/ipc/handlers/capture-sources.ts; the other half of CAP-05, the handler that gives the
// chosen source to the page that records, is ./display-media.ts.
//
// What the picker gets, and from what:
//   - `desktopCapturer.getSources`, asked for 148x84 thumbnails (0x0 when the picker wants the names
//     first) and no window icons. Each thumbnail becomes a small JPEG data URL, which a page's
//     content security policy allows and which is much smaller than a PNG (the first screen of the
//     probe: 1.9 KB against 14.8 KB).
//   - Electron's own order: screens first, then the windows from the front of the desktop back. A
//     window with no title is left out (it cannot be labelled), and so is a source whose id is not
//     one of Electron's (`screen:<n>:0`, `window:<n>:<n>`): one odd entry must not make the
//     response schema reject the whole list.
//   - Windows of this app. Electron leaves them out on Windows (probed with a visible window of the
//     app: not listed). The ids of the app's own windows (`BrowserWindow.getMediaSourceId`) are
//     removed anyway, so that no OS lists KEYREC's pop-up as something to record.
//
// What it does not do:
//   - On a Wayland session it does not call `getSources` at all. Chromium captures through the
//     desktop's ScreenCast portal there, and Electron documents that `getSources` "only returns a
//     single source on Linux when using Pipewire": the one that the person picks in the portal's own
//     dialog, which `getSources` opens. Listing would open that dialog when the picker merely
//     appears, so the answer is `picker: 'portal'` with no sources, and the dialog opens when the
//     recording starts (./display-media.ts).
//   - Log a window title. A title can say what a person is doing, and the logger forbids it: the log
//     gets counts.
//
// Errors. A failed `getSources` is `CAP_E_STREAM`, unless the OS is the reason: where Screen
// Recording is not allowed (macOS) it is `CAP_E_PERMISSION_SCREEN`, which is what the permissions
// view acts on. macOS may list nothing instead of failing when that permission is missing (not seen
// on a Mac by the author), so an empty answer asks the permission service as well. Windows says
// `granted` and Linux `unknown`, so on those the answer stays what it is.
//
// The listing is slow with thumbnails (0.8 to 2.7 s for two screens and five windows on the probe
// machine), so calls that overlap and ask the same thing share one listing.
//
// Electron is read when a function runs, never when this file loads, for two reasons: a handler file
// that imports this one must load under a test's mock of `electron` that lacks some exports, and
// TEST-02's `sources` seam replaces `desktopCapturer.getSources` on Electron's own object, which
// only a call made at the time sees.

/** The quality of a thumbnail's JPEG. At 148x84 anything above this only adds bytes. */
export const THUMBNAIL_JPEG_QUALITY = 75

/** What the listing reads of a thumbnail (an Electron `NativeImage`). */
export interface ThumbnailImage {
  isEmpty(): boolean
  getSize(): { readonly width: number; readonly height: number }
  resize(options: {
    readonly width: number
    readonly height: number
    readonly quality?: 'good' | 'better' | 'best'
  }): ThumbnailImage
  toJPEG(quality: number): Buffer
}

/** What the listing reads of Electron's `DesktopCapturerSource`. */
export interface RawSource {
  readonly id: string
  readonly name: string
  readonly display_id: string
  readonly thumbnail: ThumbnailImage
}

export interface GetSourcesOptions {
  readonly types: CaptureSourceKind[]
  readonly thumbnailSize: { readonly width: number; readonly height: number }
  readonly fetchWindowIcons: boolean
}

/** Everything the listing touches outside itself, so that a unit test passes plain functions. */
export interface SourceListerDeps {
  /** `desktopCapturer.getSources`. */
  getSources(options: GetSourcesOptions): Promise<readonly RawSource[]>
  /** The media source ids of this app's own windows. */
  ownSourceIds(): ReadonlySet<string>
  capabilities(): CaptureCapabilities
  /** Throws `CAP_E_PERMISSION_SCREEN` when the OS says that screen capture is not allowed. */
  assertScreenAllowed(): void
  readonly log: Logger
}

// ---------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------

/** `text` cut to `max` characters with a "…", without cutting a surrogate pair in half. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text
  let end = max - 1
  const last = text.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return `${text.slice(0, end)}…`
}

function kindOfId(id: string): CaptureSourceKind | undefined {
  return CAPTURE_SOURCE_KINDS.find((kind) => id.startsWith(`${kind}:`))
}

/** The picture itself, shrunk to fit the thumbnail box when Electron made it bigger. */
function fitted(image: ThumbnailImage): ThumbnailImage {
  const { width, height } = image.getSize()
  const box = SOURCE_THUMBNAIL_SIZE
  if (width <= box.width && height <= box.height) return image
  const scale = Math.min(box.width / width, box.height / height)
  return image.resize({
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    quality: 'good',
  })
}

function thumbnailOf(image: ThumbnailImage): string | null {
  if (image.isEmpty()) return null
  const jpeg = fitted(image).toJPEG(THUMBNAIL_JPEG_QUALITY)
  if (jpeg.length === 0) return null
  const url = `data:image/jpeg;base64,${jpeg.toString('base64')}`
  // A picture that the response schema would refuse is dropped, not the whole listing.
  return url.length <= SOURCE_LIMITS.thumbnailLength ? url : null
}

/** What the picker shows for a raw source, or `undefined` when it is not something to offer. */
function toSource(raw: RawSource, withThumbnail: boolean): CaptureSource | undefined {
  const kind = kindOfId(raw.id)
  if (kind === undefined) return undefined
  const title = raw.name.trim()
  // A window with no title cannot be labelled. A screen always has a name, but falls back to its id
  // and not to words of ours, which would be English in every language.
  if (kind === 'window' && title === '') return undefined
  const candidate: CaptureSource = {
    id: raw.id,
    kind,
    name: clip(title === '' ? raw.id : title, SOURCE_LIMITS.nameLength),
    displayId: raw.display_id,
    thumbnail: withThumbnail ? thumbnailOf(raw.thumbnail) : null,
  }
  const checked = captureSourceSchema.safeParse(candidate)
  return checked.success ? checked.data : undefined
}

// ---------------------------------------------------------------------------------------------
// The lister
// ---------------------------------------------------------------------------------------------

export class SourceLister {
  private readonly deps: SourceListerDeps
  private readonly inFlight = new Map<string, Promise<SourceList>>()

  constructor(deps: SourceListerDeps) {
    this.deps = deps
  }

  /**
   * The sources to offer. Calls that overlap and ask the same thing get the same listing, so a view
   * that asks again while the first answer is still being drawn costs nothing.
   */
  list(request: ListSourcesRequest): Promise<SourceList> {
    const key = `${request.kind ?? 'all'}:${String(request.thumbnails)}`
    const running = this.inFlight.get(key)
    if (running !== undefined) return running
    const started = this.listNow(request).finally(() => {
      this.inFlight.delete(key)
    })
    this.inFlight.set(key, started)
    return started
  }

  private async listNow(request: ListSourcesRequest): Promise<SourceList> {
    const { deps } = this
    if (deps.capabilities().displayServer === 'wayland') {
      return { picker: 'portal', sources: [] }
    }

    const types = request.kind === undefined ? [...CAPTURE_SOURCE_KINDS] : [request.kind]
    const thumbnailSize = request.thumbnails ? SOURCE_THUMBNAIL_SIZE : { width: 0, height: 0 }
    let raw: readonly RawSource[]
    try {
      raw = await deps.getSources({ types, thumbnailSize, fetchWindowIcons: false })
    } catch (cause) {
      // Throws the permission error when that is the reason.
      deps.assertScreenAllowed()
      throw new KeyrecError('CAP_E_STREAM', 'The list of screens and windows could not be read', {
        cause,
        details: { stage: 'list' },
      })
    }

    const own = deps.ownSourceIds()
    const sources: CaptureSource[] = []
    let skipped = 0
    for (const item of raw) {
      const source = own.has(item.id) ? undefined : toSource(item, request.thumbnails)
      if (source !== undefined && sources.length < SOURCE_LIMITS.sources) sources.push(source)
      else skipped += 1
    }
    if (sources.length === 0) deps.assertScreenAllowed()

    deps.log.debug('Listed the capture sources', {
      screens: sources.filter((source) => source.kind === 'screen').length,
      windows: sources.filter((source) => source.kind === 'window').length,
      skipped,
      thumbnails: request.thumbnails,
    })
    return { picker: 'app', sources }
  }
}

// ---------------------------------------------------------------------------------------------
// This app
// ---------------------------------------------------------------------------------------------

function ownWindowSourceIds(): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const window of BrowserWindow.getAllWindows()) {
    try {
      if (!window.isDestroyed()) ids.add(window.getMediaSourceId())
    } catch {
      // A window that is being destroyed can throw from its getters. It is not on screen either way.
    }
  }
  return ids
}

function electronDeps(log: Logger): SourceListerDeps {
  return {
    getSources: (options) => desktopCapturer.getSources({ ...options, types: [...options.types] }),
    ownSourceIds: ownWindowSourceIds,
    capabilities: getCaptureCapabilities,
    assertScreenAllowed: () => {
      getPermissionsService().assertGranted(['screen'])
    },
    log,
  }
}

/** A lister of its own, for tests and for code that must not share the app's one. */
export function createSourceLister(deps: Partial<SourceListerDeps> = {}): SourceLister {
  return new SourceLister({
    ...electronDeps(deps.log ?? createLogger('capture.sources')),
    ...deps,
  })
}

let shared: SourceLister | undefined

/** The app's lister, made on first use. The `sources.list` handler uses it. */
export function getSourceLister(): SourceLister {
  shared ??= createSourceLister()
  return shared
}
