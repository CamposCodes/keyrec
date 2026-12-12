// The first-run model screen (DESIGN_SPEC 4.9, Jornada 04, built on 2026-12-11): on Windows and
// Linux there are no permissions to ask for, so the first run asks for a transcription model
// instead. The screen shows while no model is installed; once one is, every launch goes straight
// to Idle. macOS has the permissions screen; how its first model arrives is not defined yet (the
// Mac is phase 2), so it never sees this screen.
//
// A test run can fix the answer (src/main/testing/seams, `firstRun`): by default the seam says
// "not needed", so a test that does not care starts in Idle as before.

export interface InstalledModels {
  list(): Promise<readonly { readonly status: string }[]>
}

let forced: boolean | undefined

/** Tests only: `true` or `false` fixes the answer of `needsFirstModel`, `undefined` reads the models. */
export function setFirstModelOverride(value: boolean | undefined): void {
  forced = value
}

/** Whether a model is installed. A list that cannot be read counts as none. */
export async function hasInstalledModel(models: InstalledModels): Promise<boolean> {
  try {
    return (await models.list()).some((model) => model.status === 'installed')
  } catch {
    return false
  }
}

/**
 * Whether the launch must show the first-run model screen: not on macOS, and only while no model
 * is installed. A list that cannot be read does not hold the user on the screen: Idle and Done
 * already say what to do when a model is missing.
 */
export async function needsFirstModel(
  platform: string,
  models: InstalledModels | undefined,
): Promise<boolean> {
  if (platform === 'darwin') return false
  if (forced !== undefined) return forced
  if (models === undefined) return false
  let list: readonly { readonly status: string }[]
  try {
    list = await models.list()
  } catch {
    return false
  }
  return !list.some((model) => model.status === 'installed')
}
