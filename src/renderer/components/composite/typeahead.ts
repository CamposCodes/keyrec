/**
 * Type-ahead for a list of choices (UI-12): the letters that a person types go to the next entry
 * whose label starts with them, as in the menus and selects of the operating system. Menu and Select
 * share it. Plain functions, no Vue.
 *
 * The rules (the WAI-ARIA authoring practices for menu buttons and select-only comboboxes):
 *  - one letter goes to the first match AFTER the current entry, so that pressing it again walks
 *    through the entries that share it, and wraps;
 *  - several letters typed within TYPEAHEAD_RESET_MS narrow down: the first entry that starts with
 *    all of them, looking from the current one (which may itself be the match);
 *  - the same letter several times in a row is the first rule, not a word of one repeated letter.
 * Case and accents do not matter ("a" finds "Árabe"), the same folding as the transcript search.
 */

import { foldText } from './transcriptSearch.ts'

/** How long a letter waits for the next one before the buffer starts again. */
export const TYPEAHEAD_RESET_MS = 500

/**
 * The index of the entry that `typed` goes to, or -1. `labels[i]` is the text of entry `i`, or null
 * for an entry that cannot be chosen (a separator, a disabled one). `current` is the entry that the
 * focus is on, or -1.
 */
export function findTypeahead(
  labels: readonly (string | null)[],
  typed: string,
  current: number,
): number {
  if (typed === '') return -1
  const first = typed.charAt(0)
  const repeated = typed.length > 1 && [...typed].every((character) => character === first)
  const text = foldText(repeated ? first : typed).folded
  const start = text.length === 1 ? current + 1 : Math.max(current, 0)
  for (let offset = 0; offset < labels.length; offset += 1) {
    const index = (start + offset) % labels.length
    const label = labels[index]
    if (label !== null && label !== undefined && foldText(label).folded.startsWith(text)) {
      return index
    }
  }
  return -1
}

export interface TypeBuffer {
  /** Adds a letter to what is being typed and returns all of it (lower case). */
  add: (character: string) => string
  /**
   * What has been typed and not forgotten yet. A space is a letter of it while this is not empty
   * ("mute s"), and the key that chooses the entry when it is.
   */
  current: () => string
  /** Forgets what has been typed and stops the timer. */
  clear: () => void
}

/** What has been typed in the last TYPEAHEAD_RESET_MS, forgotten after that. */
export function createTypeBuffer(): TypeBuffer {
  let typed = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  const clear = (): void => {
    typed = ''
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }
  return {
    add(character) {
      typed += character.toLocaleLowerCase()
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => {
        typed = ''
        timer = undefined
      }, TYPEAHEAD_RESET_MS)
      return typed
    },
    current: () => typed,
    clear,
  }
}
