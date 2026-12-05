import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryLogger } from '../../../../src/main/log'
import { createPathsService, setPathsService } from '../../../../src/main/services/paths'
import { createFakeShell, MemoryFiles } from '../../../../src/main/services/paths.testkit'
import { getSettingsService, setSettingsService } from '../../../../src/main/services/settings'
import { createMemorySettingsService } from '../../../../src/main/services/settings.testkit'
import { electronFake } from '../electron'
import { defineDomainFake, type Scenario } from '../domain-fake'

// The `paths` domain (UI-10): the output folder. The handlers use the real settings service over the
// memory store and the real PathsService over a file system in memory, so `checkOutputFolder` and the
// write of `storage.outputDir` run as in the app. The folder dialog is the `electron` fake: cancelled by
// default, or answering a folder that exists in the memory file system.

const BASE = join(tmpdir(), 'keyrec-contract-suite')
const OUTPUT = join(BASE, 'Videos', 'KEYREC')
const PICKED = join(BASE, 'Work', 'Recordings')

function scenario(name: string, picked: boolean): Scenario {
  return {
    name,
    setup() {
      setSettingsService(createMemorySettingsService().service)
      const files = new MemoryFiles(process.platform)
      files.addFolder(OUTPUT)
      files.addFolder(PICKED)
      setPathsService(
        createPathsService({
          platform: process.platform,
          files,
          shell: createFakeShell(),
          outputDirSetting: () => getSettingsService().get().storage.outputDir,
          videosDir: () => join(BASE, 'Videos'),
          homeDir: () => join(BASE, 'home'),
          userDataDir: () => join(BASE, 'userData'),
          logger: createMemoryLogger('paths').logger,
        }),
      )
      if (picked)
        electronFake.dialog.showOpenDialog.mockResolvedValue({
          canceled: false,
          filePaths: [PICKED],
        })
      return () => {
        setPathsService(undefined)
        setSettingsService(undefined)
      }
    },
  }
}

export default defineDomainFake({
  scenarios: [scenario('the folder dialog is closed', false), scenario('a folder is picked', true)],
})
