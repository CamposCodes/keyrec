/*
 * The icons of the app (UI-12). Lucide, ISC licence: the text is in licenses/lucide/LICENSE, which
 * electron-builder copies to resources/licenses/lucide. The few paths are vendored here, so there is
 * no dependency (`lucide-vue-next` would be a DEP-AMEND).
 *
 * Where they come from. The set is the Icons group of the design system (docs/design/design-system/
 * project/assets/Icons: 25 icons, 24x24, drawn at 16px with a 1.75 stroke), and the paths are the
 * ones that group holds, so the app looks like the design. They are an earlier revision of Lucide:
 * twelve of the first 21 differ from the files of the current release (lucide-static 1.84.0), a few only
 * in the order of the elements, most in redrawn geometry (pause, play, volume, mic-off ...). The
 * design's `square` is its own smaller stop square (14x14, where Lucide's is 18x18). `lucide` names
 * the icon of that release that each one stands for, because the design system's names are shorter
 * (`alert` is Lucide's `triangle-alert`, `more` is `ellipsis`, `settings` is `settings-2`, `volume`
 * is `volume-2`). tests/unit/icons-registry.test.ts holds the registry to the design system's
 * files, so a refresh of that folder shows up there.
 *
 * To add an icon: add its nodes here (copy the child elements of the SVG; Lucide's `<line>` and
 * `<polyline>` become `<path>`), and add it to the gallery. The app draws no icon that is not here.
 *
 * Plain data, no Vue: tests and tools import it from Node.
 */

/** One child element of the `<svg>`: its tag and attributes, in the order of the source file. */
export type IconNode = readonly [
  tag: 'path' | 'circle' | 'rect',
  attributes: Readonly<Record<string, string>>,
]

export interface IconDefinition {
  /** The icon of the Lucide release (see above) that this one stands for. */
  readonly lucide: string
  readonly nodes: readonly IconNode[]
}

export const ICONS = {
  alert: {
    lucide: 'triangle-alert',
    nodes: [
      ['path', { d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3' }],
      ['path', { d: 'M12 9v4' }],
      ['path', { d: 'M12 17h.01' }],
    ],
  },
  'app-window': {
    lucide: 'app-window',
    nodes: [
      ['rect', { x: '2', y: '4', width: '20', height: '16', rx: '2' }],
      ['path', { d: 'M10 4v4' }],
      ['path', { d: 'M2 8h20' }],
      ['path', { d: 'M6 4v4' }],
    ],
  },
  check: {
    lucide: 'check',
    nodes: [['path', { d: 'M20 6 9 17l-5-5' }]],
  },
  'chevron-down': {
    lucide: 'chevron-down',
    nodes: [['path', { d: 'm6 9 6 6 6-6' }]],
  },
  'chevron-left': {
    lucide: 'chevron-left',
    nodes: [['path', { d: 'm15 18-6-6 6-6' }]],
  },
  'chevrons-right-left': {
    lucide: 'chevrons-right-left',
    nodes: [
      ['path', { d: 'm20 17-5-5 5-5' }],
      ['path', { d: 'm4 17 5-5-5-5' }],
    ],
  },
  'circle-check': {
    lucide: 'circle-check',
    nodes: [
      ['circle', { cx: '12', cy: '12', r: '10' }],
      ['path', { d: 'm9 12 2 2 4-4' }],
    ],
  },
  'circle-x': {
    lucide: 'circle-x',
    nodes: [
      ['circle', { cx: '12', cy: '12', r: '10' }],
      ['path', { d: 'm15 9-6 6' }],
      ['path', { d: 'm9 9 6 6' }],
    ],
  },
  copy: {
    lucide: 'copy',
    nodes: [
      ['rect', { width: '14', height: '14', x: '8', y: '8', rx: '2' }],
      ['path', { d: 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' }],
    ],
  },
  download: {
    lucide: 'download',
    nodes: [
      ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
      ['path', { d: 'm7 10 5 5 5-5' }],
      ['path', { d: 'M12 15V3' }],
    ],
  },
  // "Import video…" of the Library footer (DESIGN_SPEC 4.8, v1.6.14): a file with a camera.
  'file-video-camera': {
    lucide: 'file-video-camera',
    nodes: [
      ['path', { d: 'M4 22h14a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v4' }],
      ['path', { d: 'M14 2v4a2 2 0 0 0 2 2h4' }],
      ['rect', { width: '8', height: '6', x: '2', y: '12', rx: '1' }],
      ['path', { d: 'm10 15.5 4 2.5v-6l-4 2.5' }],
    ],
  },
  flag: {
    lucide: 'flag',
    nodes: [
      ['path', { d: 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z' }],
      ['path', { d: 'M4 22v-7' }],
    ],
  },
  folder: {
    lucide: 'folder',
    nodes: [
      [
        'path',
        {
          d: 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
        },
      ],
    ],
  },
  // The disk of the warnings of Jornada 06 and 12 (low disk, disk full). The design system drew it
  // in its screens (gerador-fluxos/screens.py) before it was in its Icons group.
  'hard-drive': {
    lucide: 'hard-drive',
    nodes: [
      ['path', { d: 'M22 12H2' }],
      [
        'path',
        {
          d: 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
        },
      ],
      ['path', { d: 'M6 16h.01' }],
      ['path', { d: 'M10 16h.01' }],
    ],
  },
  info: {
    lucide: 'info',
    nodes: [
      ['circle', { cx: '12', cy: '12', r: '10' }],
      ['path', { d: 'M12 16v-4' }],
      ['path', { d: 'M12 8h.01' }],
    ],
  },
  mic: {
    lucide: 'mic',
    nodes: [
      ['path', { d: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z' }],
      ['path', { d: 'M19 10v2a7 7 0 0 1-14 0v-2' }],
      ['path', { d: 'M12 19v3' }],
    ],
  },
  'mic-off': {
    lucide: 'mic-off',
    nodes: [
      ['path', { d: 'M2 2l20 20' }],
      ['path', { d: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z' }],
      ['path', { d: 'M19 10v2a7 7 0 0 1-14 0v-2' }],
      ['path', { d: 'M12 19v3' }],
    ],
  },
  monitor: {
    lucide: 'monitor',
    nodes: [
      ['rect', { width: '20', height: '14', x: '2', y: '3', rx: '2' }],
      ['path', { d: 'M8 21h8' }],
      ['path', { d: 'M12 17v4' }],
    ],
  },
  more: {
    lucide: 'ellipsis',
    nodes: [
      ['circle', { cx: '12', cy: '12', r: '1' }],
      ['circle', { cx: '19', cy: '12', r: '1' }],
      ['circle', { cx: '5', cy: '12', r: '1' }],
    ],
  },
  pause: {
    lucide: 'pause',
    nodes: [
      ['rect', { x: '14', y: '4', width: '4', height: '16', rx: '1' }],
      ['rect', { x: '6', y: '4', width: '4', height: '16', rx: '1' }],
    ],
  },
  play: {
    lucide: 'play',
    nodes: [['path', { d: 'M6 3l14 9-14 9V3Z' }]],
  },
  scan: {
    lucide: 'scan',
    nodes: [
      ['path', { d: 'M3 7V5a2 2 0 0 1 2-2h2' }],
      ['path', { d: 'M17 3h2a2 2 0 0 1 2 2v2' }],
      ['path', { d: 'M21 17v2a2 2 0 0 1-2 2h-2' }],
      ['path', { d: 'M7 21H5a2 2 0 0 1-2-2v-2' }],
    ],
  },
  search: {
    lucide: 'search',
    nodes: [
      ['circle', { cx: '11', cy: '11', r: '8' }],
      ['path', { d: 'm21 21-4.3-4.3' }],
    ],
  },
  settings: {
    lucide: 'settings-2',
    nodes: [
      ['path', { d: 'M20 7h-9' }],
      ['path', { d: 'M14 17H5' }],
      ['circle', { cx: '17', cy: '17', r: '3' }],
      ['circle', { cx: '7', cy: '7', r: '3' }],
    ],
  },
  square: {
    lucide: 'square',
    nodes: [['rect', { width: '14', height: '14', x: '5', y: '5', rx: '2' }]],
  },
  'trash-2': {
    lucide: 'trash-2',
    nodes: [
      ['path', { d: 'M3 6h18' }],
      ['path', { d: 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6' }],
      ['path', { d: 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2' }],
      ['path', { d: 'M10 11v6' }],
      ['path', { d: 'M14 11v6' }],
    ],
  },
  volume: {
    lucide: 'volume-2',
    nodes: [
      ['path', { d: 'M11 5 6 9H2v6h4l5 4V5Z' }],
      ['path', { d: 'M15.54 8.46a5 5 0 0 1 0 7.07' }],
      ['path', { d: 'M19.07 4.93a10 10 0 0 1 0 14.14' }],
    ],
  },
  'volume-x': {
    lucide: 'volume-x',
    nodes: [
      ['path', { d: 'M11 5 6 9H2v6h4l5 4V5Z' }],
      ['path', { d: 'm22 9-6 6' }],
      ['path', { d: 'm16 9 6 6' }],
    ],
  },
  x: {
    lucide: 'x',
    nodes: [
      ['path', { d: 'M18 6 6 18' }],
      ['path', { d: 'm6 6 12 12' }],
    ],
  },
} as const satisfies Record<string, IconDefinition>

/** The name of an icon, as the design system calls it. */
export type IconName = keyof typeof ICONS

/** Every icon, in alphabetical order. */
export const ICON_NAMES = Object.keys(ICONS) as IconName[]

export function isIconName(value: unknown): value is IconName {
  return typeof value === 'string' && Object.hasOwn(ICONS, value)
}
