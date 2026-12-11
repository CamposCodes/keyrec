// The tray icon frames (build/tray, made by build/tray/generate-tray-icons.cjs from the vector source
// in docs/design/icones/svg). `?asset` makes electron-vite copy each file into the build and gives its
// path at run time. Kept apart from the manager so that unit tests can mock this one module.

import type { TrayRepresentation } from './image'
import closedX1 from '../../../build/tray/tray-closed.png?asset'
import closedX125 from '../../../build/tray/tray-closed@1.25x.png?asset'
import closedX15 from '../../../build/tray/tray-closed@1.5x.png?asset'
import closedX2 from '../../../build/tray/tray-closed@2x.png?asset'
import openX1 from '../../../build/tray/tray-open.png?asset'
import openX125 from '../../../build/tray/tray-open@1.25x.png?asset'
import openX15 from '../../../build/tray/tray-open@1.5x.png?asset'
import openX2 from '../../../build/tray/tray-open@2x.png?asset'
import recording0X1 from '../../../build/tray/tray-recording-0.png?asset'
import recording0X125 from '../../../build/tray/tray-recording-0@1.25x.png?asset'
import recording0X15 from '../../../build/tray/tray-recording-0@1.5x.png?asset'
import recording0X2 from '../../../build/tray/tray-recording-0@2x.png?asset'
import recording1X1 from '../../../build/tray/tray-recording-1.png?asset'
import recording1X125 from '../../../build/tray/tray-recording-1@1.25x.png?asset'
import recording1X15 from '../../../build/tray/tray-recording-1@1.5x.png?asset'
import recording1X2 from '../../../build/tray/tray-recording-1@2x.png?asset'
import transcribing0X1 from '../../../build/tray/tray-transcribing-0.png?asset'
import transcribing0X125 from '../../../build/tray/tray-transcribing-0@1.25x.png?asset'
import transcribing0X15 from '../../../build/tray/tray-transcribing-0@1.5x.png?asset'
import transcribing0X2 from '../../../build/tray/tray-transcribing-0@2x.png?asset'
import transcribing1X1 from '../../../build/tray/tray-transcribing-1.png?asset'
import transcribing1X125 from '../../../build/tray/tray-transcribing-1@1.25x.png?asset'
import transcribing1X15 from '../../../build/tray/tray-transcribing-1@1.5x.png?asset'
import transcribing1X2 from '../../../build/tray/tray-transcribing-1@2x.png?asset'
import transcribing2X1 from '../../../build/tray/tray-transcribing-2.png?asset'
import transcribing2X125 from '../../../build/tray/tray-transcribing-2@1.25x.png?asset'
import transcribing2X15 from '../../../build/tray/tray-transcribing-2@1.5x.png?asset'
import transcribing2X2 from '../../../build/tray/tray-transcribing-2@2x.png?asset'
import transcribing3X1 from '../../../build/tray/tray-transcribing-3.png?asset'
import transcribing3X125 from '../../../build/tray/tray-transcribing-3@1.25x.png?asset'
import transcribing3X15 from '../../../build/tray/tray-transcribing-3@1.5x.png?asset'
import transcribing3X2 from '../../../build/tray/tray-transcribing-3@2x.png?asset'

/**
 * Path of the PNG of every frame at each Windows tray scale (100%, 125%, 150% and 200%: 16, 20, 24
 * and 32 px), by frame name. Each scale is drawn on its own pixel grid (build/tray/generate-tray-icons.cjs),
 * so nativeImage never has to resize a frame for the common display scales.
 */
export const TRAY_FRAME_FILES: Readonly<Record<string, readonly TrayRepresentation[]>> = {
  'tray-closed': [
    [1, closedX1],
    [1.25, closedX125],
    [1.5, closedX15],
    [2, closedX2],
  ],
  'tray-open': [
    [1, openX1],
    [1.25, openX125],
    [1.5, openX15],
    [2, openX2],
  ],
  'tray-recording-0': [
    [1, recording0X1],
    [1.25, recording0X125],
    [1.5, recording0X15],
    [2, recording0X2],
  ],
  'tray-recording-1': [
    [1, recording1X1],
    [1.25, recording1X125],
    [1.5, recording1X15],
    [2, recording1X2],
  ],
  'tray-transcribing-0': [
    [1, transcribing0X1],
    [1.25, transcribing0X125],
    [1.5, transcribing0X15],
    [2, transcribing0X2],
  ],
  'tray-transcribing-1': [
    [1, transcribing1X1],
    [1.25, transcribing1X125],
    [1.5, transcribing1X15],
    [2, transcribing1X2],
  ],
  'tray-transcribing-2': [
    [1, transcribing2X1],
    [1.25, transcribing2X125],
    [1.5, transcribing2X15],
    [2, transcribing2X2],
  ],
  'tray-transcribing-3': [
    [1, transcribing3X1],
    [1.25, transcribing3X125],
    [1.5, transcribing3X15],
    [2, transcribing3X2],
  ],
}
