import { z } from 'zod'
import { ACCELERATOR_MAX_LENGTH, isAccelerator } from './accelerator-core'

// Electron accelerators (STO-01): the zod schema, plus everything of src/shared/accelerator-core.ts
// (the grammar and the parser). A renderer imports accelerator-core.ts, which has no zod.

export * from './accelerator-core'

/** zod schema of an accelerator string. It keeps the string as it is written (no normalizing). */
export const acceleratorSchema = z
  .string()
  .max(ACCELERATOR_MAX_LENGTH)
  .refine(isAccelerator, 'must be an Electron accelerator such as CommandOrControl+Shift+R')
