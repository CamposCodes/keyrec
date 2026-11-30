import { z } from 'zod'
import { defineContract, defineSamples } from './core'

// The `capture-sources` IPC domain (CAP-05): what the person can choose to record, for the picker of
// the pop-up. The listing is src/main/capture/sources.ts and the handler is
// src/main/ipc/handlers/capture-sources.ts. This file is imported by main, the preload and the
// renderer, so it holds no Node or Electron code. What a machine can capture at all (system audio,
// the system picker, Wayland) is the `capture-caps` domain; this one lists the screens and windows.
//
// The namespace is `sources` (docs/plan/01 section 3 reserves it), so the call is
// `window.keyrec.sources.list(...)`. It is not `capture.*`, which `capture.getCapabilities` already
// fills: the test of that domain compares the whole `capture` namespace with one key.
//
//   const { picker, sources } = await window.keyrec.sources.list({ kind: 'screen' })
//   if (picker === 'portal') showText('The desktop asks which screen when recording starts')
//   else for (const source of sources) draw(source.name, source.thumbnail)
//
// Choosing a source is not a call of this domain. The recording machine (CAP-09) keeps the choice and
// hands it to main's display-media handler (src/main/capture/display-media.ts) when it starts the
// capture, so the renderer never sends a source id that main would act on directly, and a page cannot
// start a capture by itself. The `id` is what the machine's event carries back.
//
// Facts checked on Electron 45.5.0 (Chromium 156), Windows 11, two displays of different scale:
//   - `desktopCapturer.getSources` takes 0.15 s without thumbnails and 0.8 to 2.7 s with them (two
//     screens and five windows), so `thumbnails: false` gives a first paint of names that the picker
//     can follow with the full listing.
//   - Thumbnails come back inside the box that was asked for (148x84), with the aspect ratio kept: a
//     16:9 screen is 148x83 and a window 117x84 or 148x80. A JPEG of one is 0.4 to 2.6 KB.
//   - The screens are named by the OS and localized (`Tela 1`). The window title is the name.
//   - A screen's `display_id` is the id of the matching `Display` of Electron's `screen` module.
//   - Electron leaves the app's own windows out of the list on Windows.
//
// `picker` says how the person chooses, which the list itself cannot show:
//   app     Our own picker: `sources` is the list (Windows, macOS, Linux on X11).
//   portal  A Wayland session. Chromium captures through the desktop's ScreenCast portal, which shows
//           its own picker when the recording starts and offers one source. Asking Electron to list
//           the sources would open that dialog, so this domain does not: `sources` is empty.
// macOS 15's own picker is not a value here: whether to use it is the choice of the machine (CAP-09),
// made when it arms the display-media handler. `capture.getCapabilities` says whether it exists.

/** What a source is: a whole display, or one window. */
export const CAPTURE_SOURCE_KINDS = ['screen', 'window'] as const

export type CaptureSourceKind = (typeof CAPTURE_SOURCE_KINDS)[number]

export const captureSourceKindSchema = z.enum(CAPTURE_SOURCE_KINDS)

export const SOURCE_PICKERS = ['app', 'portal'] as const

export type SourcePicker = (typeof SOURCE_PICKERS)[number]

/** The box that every thumbnail fits in (the picker grid draws them 148 wide). */
export const SOURCE_THUMBNAIL_SIZE = { width: 148, height: 84 } as const

export const SOURCE_LIMITS = {
  /** Longest name. A window title is cut with "…". */
  nameLength: 200,
  /** Longest thumbnail, as a data URL. A 148x84 JPEG is a few KB, so this is a guard, not a budget. */
  thumbnailLength: 49_152,
  /** The most sources one answer holds. Screens come first, so they are never the ones cut. */
  sources: 64,
} as const

/**
 * The id of Electron's `DesktopCapturerSource`: `screen:<n>:0` or `window:<handle>:<n>`. It is opaque
 * to a page, which only hands it back. The pattern is what the machine and the display-media handler
 * accept, so that an id that is not a source cannot go any further (it would only fail inside
 * Chromium, but it comes from a page).
 */
export const captureSourceIdSchema = z.string().regex(/^(?:screen|window):-?\d+:-?\d+$/)

/** A JPEG as a data URL, which the pages' content security policy allows in `img-src`. */
export const thumbnailSchema = z
  .string()
  .max(SOURCE_LIMITS.thumbnailLength)
  .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/)

export const captureSourceSchema = z.strictObject({
  id: captureSourceIdSchema,
  kind: captureSourceKindSchema,
  /** The window title, or the OS's name for the display. Never empty. */
  name: z.string().min(1).max(SOURCE_LIMITS.nameLength),
  /** A screen's matching `Display.id`, as text. Empty for a window, and when the OS has none. */
  displayId: z.string().max(40),
  /** At most 148x84. `null` when thumbnails were not asked for, or the OS had no picture yet. */
  thumbnail: thumbnailSchema.nullable(),
})

export type CaptureSource = z.output<typeof captureSourceSchema>

const listRequestSchema = z
  .strictObject({
    /** Only screens, or only windows. Default: both. */
    kind: captureSourceKindSchema.optional(),
    /**
     * Whether to draw the thumbnails. They are what takes the time (0.8 to 2.7 s against 0.15 s for
     * the names alone), so a picker can ask for the names first. Default: yes.
     */
    thumbnails: z.boolean().default(true),
  })
  // `sources.list()` with no argument lists everything with thumbnails: the empty object goes
  // through the defaults above, so the handler always gets a complete request.
  .prefault({})

export type ListSourcesRequest = z.output<typeof listRequestSchema>

const listResponseSchema = z.strictObject({
  picker: z.enum(SOURCE_PICKERS),
  sources: z.array(captureSourceSchema).max(SOURCE_LIMITS.sources),
})

export type SourceList = z.output<typeof listResponseSchema>

export const contract = defineContract({
  invoke: {
    // Slow with thumbnails (the OS draws every window), so a view calls it when the picker opens, and
    // main shares one listing between calls that overlap.
    'sources.list': { request: listRequestSchema, response: listResponseSchema },
  },
})

// Contract-suite hooks (docs/plan/05 section 6). `undefined` is the call without an argument.
export const samples = defineSamples(contract, {
  'sources.list': {
    valid: [undefined, {}, { kind: 'screen' }, { kind: 'window', thumbnails: false }],
    invalid: [
      null,
      1,
      'screen',
      [],
      { kind: 'tab' },
      { kind: 'Screen' },
      { kind: ['screen'] },
      { kind: null },
      { thumbnails: 'yes' },
      { thumbnails: 1 },
      { size: 300 },
      { kind: 'screen', extra: true },
    ],
  },
})

declare module './core' {
  interface IpcContracts {
    'capture-sources': typeof contract
  }
}
