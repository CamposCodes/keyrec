import { setCaptureCapabilitiesOverride } from '../../../../src/main/capture/capabilities'
import {
  disposePermissionsService,
  setPermissionsOverride,
} from '../../../../src/main/services/permissions'
import { defineDomainFake, type Scenario } from '../domain-fake'
import { electronFake, resetElectronFake } from '../electron'

// The `capture-sources` domain (CAP-05). The handler asks the app's source lister, which reads
// `desktopCapturer.getSources` (the `electron` fake, helpers/electron.ts), the windows of this app
// (`BrowserWindow.getAllWindows`, none), the capture capabilities (overridden, so the answer does not
// depend on the machine's session) and, only when the list comes back empty or fails, the screen
// permission (overridden too). The lister itself is the real one, so the thumbnails are really
// resized and encoded, and the response schema meets what the production code builds.

/** A picture like Electron's `NativeImage`, as far as the lister reads one. */
function picture(empty: boolean): unknown {
  const image = {
    isEmpty: () => empty,
    getSize: () => ({ width: 148, height: 83 }),
    resize: () => image,
    // Not a JPEG, only bytes: the lister puts them in a data URL, and that is all that is checked.
    toJPEG: () => Buffer.from('a very small picture'),
  }
  return image
}

interface Raw {
  readonly id: string
  readonly name: string
  readonly display_id: string
  readonly thumbnail: unknown
}

function kindOf(raw: Raw): 'screen' | 'window' {
  return raw.id.startsWith('screen:') ? 'screen' : 'window'
}

function wantsTypes(options: unknown): readonly string[] {
  const types: unknown =
    typeof options === 'object' && options !== null ? Reflect.get(options, 'types') : undefined
  return Array.isArray(types) ? (types as string[]) : ['screen', 'window']
}

const DESKTOP: readonly Raw[] = [
  {
    id: 'screen:2528732444:0',
    name: 'Screen 1',
    display_id: '2528732444',
    thumbnail: picture(false),
  },
  {
    id: 'screen:2528732445:0',
    name: 'Screen 2',
    display_id: '2528732445',
    thumbnail: picture(false),
  },
  { id: 'window:263028:0', name: 'Notes', display_id: '', thumbnail: picture(false) },
  // The OS has not drawn this one yet, and this one has no title: it is listed without a picture, and
  // left out.
  { id: 'window:263030:0', name: 'Terminal', display_id: '', thumbnail: picture(true) },
  { id: 'window:263031:0', name: '   ', display_id: '', thumbnail: picture(false) },
]

function scenario(
  name: string,
  environment: Parameters<typeof setCaptureCapabilitiesOverride>[0],
  sources: readonly Raw[],
): Scenario {
  return {
    name,
    setup() {
      setCaptureCapabilitiesOverride(environment)
      // The OS allows capture, so a list that is empty is empty and not a refusal.
      setPermissionsOverride({
        platform: 'win32',
        env: {},
        readMediaAccess: () => 'granted',
        askForMicrophone: () => Promise.resolve(true),
        registerScreenCapture: () => Promise.resolve(),
        openExternal: () => Promise.resolve(),
        relaunch: () => undefined,
      })
      electronFake.desktopCapturer.getSources.mockImplementation((options) => {
        const types = wantsTypes(options)
        return Promise.resolve(sources.filter((raw) => types.includes(kindOf(raw))))
      })
      return () => {
        resetElectronFake()
        disposePermissionsService()
        setPermissionsOverride(undefined)
        setCaptureCapabilitiesOverride(undefined)
      }
    },
  }
}

const WINDOWS = {
  platform: 'win32',
  systemVersion: '10.0.26200',
  env: {},
  commandLineSwitch: () => '',
}

export default defineDomainFake({
  scenarios: [
    scenario('Windows with two screens and some windows', WINDOWS, DESKTOP),
    scenario('Windows with nothing to list', WINDOWS, []),
    // Chromium captures through the desktop's portal, which shows its own picker: nothing to list.
    scenario(
      'Linux on Wayland (the portal picks)',
      {
        platform: 'linux',
        systemVersion: '6.8.0',
        env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' },
        commandLineSwitch: () => '',
      },
      DESKTOP,
    ),
  ],
})
