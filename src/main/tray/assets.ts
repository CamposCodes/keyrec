// The tray icon frames (build/tray, made by build/tray/generate-tray-icons.cjs from the design's
// tray-*.svg). `?asset` makes electron-vite copy each file into the build and gives its path at run
// time. Kept apart from the manager so that unit tests can mock this one module.

import closedX1 from '../../../build/tray/tray-closed.png?asset'
import closedX2 from '../../../build/tray/tray-closed@2x.png?asset'
import openX1 from '../../../build/tray/tray-open.png?asset'
import openX2 from '../../../build/tray/tray-open@2x.png?asset'
import recording0X1 from '../../../build/tray/tray-recording-0.png?asset'
import recording0X2 from '../../../build/tray/tray-recording-0@2x.png?asset'
import recording1X1 from '../../../build/tray/tray-recording-1.png?asset'
import recording1X2 from '../../../build/tray/tray-recording-1@2x.png?asset'
import transcribing0X1 from '../../../build/tray/tray-transcribing-0.png?asset'
import transcribing0X2 from '../../../build/tray/tray-transcribing-0@2x.png?asset'
import transcribing1X1 from '../../../build/tray/tray-transcribing-1.png?asset'
import transcribing1X2 from '../../../build/tray/tray-transcribing-1@2x.png?asset'
import transcribing2X1 from '../../../build/tray/tray-transcribing-2.png?asset'
import transcribing2X2 from '../../../build/tray/tray-transcribing-2@2x.png?asset'
import transcribing3X1 from '../../../build/tray/tray-transcribing-3.png?asset'
import transcribing3X2 from '../../../build/tray/tray-transcribing-3@2x.png?asset'

/** Path of the 16 px (1x) and 32 px (2x) PNG of every frame, by frame name. */
export const TRAY_FRAME_FILES: Readonly<Record<string, readonly [string, string]>> = {
  'tray-closed': [closedX1, closedX2],
  'tray-open': [openX1, openX2],
  'tray-recording-0': [recording0X1, recording0X2],
  'tray-recording-1': [recording1X1, recording1X2],
  'tray-transcribing-0': [transcribing0X1, transcribing0X2],
  'tray-transcribing-1': [transcribing1X1, transcribing1X2],
  'tray-transcribing-2': [transcribing2X1, transcribing2X2],
  'tray-transcribing-3': [transcribing3X1, transcribing3X2],
}
