import { readonly, ref, type Ref } from 'vue'

// Whether a text field got its focus from the keyboard (DESIGN_SPEC 6, point 14, 2026-12-14). A
// search field draws no ring: reached by Tab (or opened from a key), its fill darkens a step, so the
// person who works with the keys sees where they are; clicked, only the text caret shows.
//
// CSS cannot say it: Chromium matches :focus-visible on a text input whatever moved the focus,
// because a field takes the keys once it has the focus. So the page remembers how the person last
// reached it, a key or a pointer (listened for in the capture phase, before any handler can stop
// it), and a field asks at the moment it takes the focus. A focus moved by code (a picker that opens
// and focuses its search) counts as what opened it: Enter on the trigger is the keyboard, a click
// is the pointer. Typing in a field that was clicked does not turn it into a keyboard focus: the
// answer is read once, on focus.

type InputModality = 'keyboard' | 'pointer'

// Before anything is pressed (a field focused as the window opens) the answer is the keyboard: a
// darker field is the safe side for someone who cannot see where the focus is.
let lastModality: InputModality = 'keyboard'
let listening = false

function listen(): void {
  if (listening || typeof document === 'undefined') return
  listening = true
  const toKeyboard = (): void => {
    lastModality = 'keyboard'
  }
  const toPointer = (): void => {
    lastModality = 'pointer'
  }
  document.addEventListener('keydown', toKeyboard, true)
  document.addEventListener('pointerdown', toPointer, true)
  // jsdom and some synthetic clicks send no pointer events.
  document.addEventListener('mousedown', toPointer, true)
}

export interface KeyboardFocus {
  /** True while the field has a focus that came from the keyboard. */
  readonly keyboardFocus: Readonly<Ref<boolean>>
  /** Bind to the field's `focus`. */
  readonly onFocus: () => void
  /** Bind to the field's `blur`. */
  readonly onBlur: () => void
}

export function useKeyboardFocus(): KeyboardFocus {
  listen()
  const keyboardFocus = ref(false)
  return {
    keyboardFocus: readonly(keyboardFocus),
    onFocus: () => {
      keyboardFocus.value = lastModality === 'keyboard'
    },
    onBlur: () => {
      keyboardFocus.value = false
    },
  }
}
