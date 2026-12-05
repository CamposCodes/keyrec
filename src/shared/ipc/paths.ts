import { z } from 'zod'
import { defineContract, defineSamples } from './core'

// The `paths` IPC domain (UI-10): the output folder, which a page shows but never writes. The
// renderer cannot send a path (MAIN_ONLY_SETTINGS in src/shared/settingsSchema.ts), so the folder is
// picked in a dialog that main shows, checked by PathsService (STO-03) and written to
// `storage.outputDir` by main itself. The handlers are src/main/ipc/handlers/paths.ts.
//
//   paths.outputDir        the folder recordings go to: the setting, or the default `<Videos>/KEYREC`
//   paths.chooseOutputDir  shows the folder dialog; a folder that can be used becomes the output
//                          folder. `changed: false` when the person closed the dialog. A folder that
//                          cannot be used rejects with STO_E_PATH_INVALID or STO_E_OUTPUT_NOT_WRITABLE
//                          and changes nothing. Changing the folder moves no files.
//   paths.openOutputDir    opens the output folder in the file manager (the library's "Open
//                          recordings folder")

const outputDirSchema = z.strictObject({
  /** The folder as main uses it, for display. */
  path: z.string().min(1).max(4_096),
  /** True when no folder was chosen and the default is used. */
  isDefault: z.boolean(),
})

export type OutputDirInfo = z.infer<typeof outputDirSchema>

export const contract = defineContract({
  invoke: {
    'paths.outputDir': { request: z.void(), response: outputDirSchema },
    'paths.chooseOutputDir': {
      request: z.void(),
      response: z.strictObject({ changed: z.boolean(), outputDir: outputDirSchema }),
    },
    'paths.openOutputDir': { request: z.void(), response: z.void() },
  },
})

const notAPayload = [null, 1, 'C:\\Users', {}, []] as const

export const samples = defineSamples(contract, {
  'paths.outputDir': { valid: [undefined], invalid: [...notAPayload] },
  'paths.chooseOutputDir': {
    valid: [undefined],
    invalid: [...notAPayload, { path: '/home/ana/Videos' }],
  },
  'paths.openOutputDir': { valid: [undefined], invalid: [...notAPayload] },
})

declare module './core' {
  interface IpcContracts {
    paths: typeof contract
  }
}
