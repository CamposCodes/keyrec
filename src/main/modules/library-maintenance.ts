import { app } from 'electron'
import { recoverAll } from '../capture/recovery'
import { noteRecovered } from '../capture/recovery-notice'
import { emit } from '../ipc/router'
import { getFfmpegService } from '../ffmpeg/service'
import { cleanUpInterruptedImports } from '../import/recovery'
import { defineModule } from '../lifecycle'
import { createLogger } from '../log'
import { getLibrary } from '../services/library'
import { pruneCorruptBackups, reconcileLibrary } from '../services/library/reconcile'
import { applyRetention } from '../services/library/retention'
import { getPathsService } from '../services/paths'
import { getSettingsService } from '../services/settings'

// Startup upkeep of the library (STO-04, CAP-12), after the library module opened it (order 60 >
// 50). In the background, so that no window waits for it, and in this order:
//   1. crash recovery: unfinished sessions are remuxed from their `.part` files and added to the
//      library (src/main/capture/recovery.ts). Nothing records yet at `ready`, so every unfinished
//      session is a leftover. What came back into the library is kept for the pop-up's notice
//      (../capture/recovery-notice.ts) and announced with `library.recovered`, so that the pop-up
//      shows the "Recording recovered" toast (Jornada 06);
//   2. interrupted video imports (src/main/import/recovery.ts): a copy or an audio extraction that
//      did not end is removed, with its folder, and a compact copy that did not end is dropped (the
//      original and its transcript stay);
//   3. reconciliation: files that are gone are marked missing;
//   4. retention: the policy of the settings, to the OS trash only;
//   5. the old `library.corrupt-*.db` backups are pruned.
// A failure is logged and stops nothing.

const log = createLogger('library.maintenance')

async function upkeep(): Promise<void> {
  const paths = getPathsService()
  try {
    const recovered = await recoverAll(await paths.roots(), {
      ffmpeg: getFfmpegService(),
      library: getLibrary,
      log: log.child('recovery'),
    })
    if (recovered.length > 0) {
      log.info('Interrupted recordings were found', {
        recovered: recovered.filter((result) => result.recovered).length,
        failed: recovered.filter((result) => !result.recovered).length,
      })
      const notice = noteRecovered(recovered)
      if (notice.recordings.length > 0) emit('library.recovered', notice)
    }
  } catch (error) {
    log.error('Crash recovery failed', { err: error })
  }
  try {
    const cleaned = await cleanUpInterruptedImports(await paths.roots(), {
      log: log.child('import-recovery'),
      writeFileAtomic: (target, data) => paths.writeFileAtomic(target, data),
    })
    if (cleaned.length > 0)
      log.info('Interrupted imports were cleaned up', { count: cleaned.length })
  } catch (error) {
    log.error('Interrupted imports could not be cleaned up', { err: error })
  }
  const library = getLibrary()
  if (library) {
    try {
      await reconcileLibrary(library, { log })
    } catch (error) {
      log.error('The library could not be reconciled', { err: error })
    }
    try {
      const { storage } = getSettingsService().get()
      await applyRetention(
        library,
        { retentionDays: storage.retentionDays, maxLibraryGB: storage.maxLibraryGB },
        { trashFiles: (files) => paths.trashFiles(files), log },
      )
    } catch (error) {
      log.error('The retention policy could not be applied', { err: error })
    }
  }
  try {
    await pruneCorruptBackups(app.getPath('userData'))
  } catch (error) {
    log.warn('Old library backups could not be pruned', { err: error })
  }
}

export default defineModule({
  name: 'library-maintenance',
  order: 60,

  ready() {
    // Not awaited, and not awaited on quit either: the ffmpeg module stops its jobs when it is
    // disposed, and a quit must not wait for a long remux.
    void upkeep()
  },
})
