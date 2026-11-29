import { app } from 'electron'
import { join } from 'node:path'
import { defineModule } from '../lifecycle'
import { createLogger } from '../log'
import { closeLibrary, LIBRARY_FILE, openLibrary, setActiveLibrary } from '../services/library'

// The recordings library (STO-02): opens `library.db` in the user data folder when the app is ready
// and closes it when the app quits. How to use it from another module: src/main/services/library.
//
// `ready`, not `init`: a module that moves `userData` (the test harness does) has done it in `init`,
// and the database must be where the rest of the app's files are. It runs before the modules with
// the default order, so that a `ready` hook that wants the library finds it open, and `dispose`
// (which runs in reverse order) closes it after theirs, so they can still write to it while they
// shut down.
//
// A library that cannot be opened does not stop the app. Recording and transcribing work without
// it, and a dead app is worse than a window with an empty list. The failure is logged with its
// code, `requireLibrary()` throws `STO_E_DB_OPEN` for the callers that need the library, and the
// next launch tries again. (A damaged file is set aside and replaced by an empty database before
// it gets that far: see src/main/services/library/database.ts.)

const log = createLogger('library')

export default defineModule({
  name: 'library',
  order: 50,

  ready() {
    try {
      const path = join(app.getPath('userData'), LIBRARY_FILE)
      setActiveLibrary(openLibrary({ path, logger: log }))
    } catch (error) {
      log.error('The library could not be opened: recordings and transcripts will not be listed', {
        code: 'STO_E_DB_OPEN',
        err: error,
      })
    }
  },

  dispose() {
    closeLibrary()
  },
})
