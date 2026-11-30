// The window material (UI-05): how the window that shows a page is blurred, and how main tells the
// page. Main knows which blur the operating system gives the window, and the page has to paint to
// match (the `material` prop of `Surface`, src/renderer/components/primitives/Surface.vue):
//
//   css     No window of ours shows the page (a gallery, a test page, a browser). The page blurs what
//           is behind it with `backdrop-filter`. This is the value of a page that was never told, so
//           it is also the default here.
//   native  macOS vibrancy, or Windows 11 acrylic: the operating system blurs behind the window and
//           the page paints only the tint.
//   solid   Linux, Windows 10 and every test build, which have no native blur: the page paints the
//           solid surface colour at 96% opacity (docs/design/DESIGN_SPEC.md 2.9).
//
// Main chooses it (src/main/windows/platform.ts) and puts it in the query of the page URL it loads,
// so it is known before the first line of the page runs, there is nothing to wait for and a reload
// keeps it:
//
//   main      window.loadURL(withWindowMaterial(rendererUrl('index.html'), 'native'))
//   renderer  const material = readWindowMaterial(window.location.search)   // 'native'
//             <Surface :material="material">
//
// This file imports nothing and uses only `URL` and `URLSearchParams`, which Node and a page both
// have: it is in src/shared, so the main process and the renderer type-check it.

export const WINDOW_MATERIALS = ['css', 'native', 'solid'] as const

export type WindowMaterial = (typeof WINDOW_MATERIALS)[number]

/** What a page that was not told gets, and what `Surface` uses when it has no `material`. */
export const DEFAULT_WINDOW_MATERIAL: WindowMaterial = 'css'

/** The query parameter that carries the material: `index.html?material=native`. */
export const WINDOW_MATERIAL_PARAM = 'material'

export function isWindowMaterial(value: unknown): value is WindowMaterial {
  return typeof value === 'string' && (WINDOW_MATERIALS as readonly string[]).includes(value)
}

/**
 * The material in a query string, as `window.location.search` gives it (`?material=native`, with or
 * without the `?`). A missing, empty or unknown value is `DEFAULT_WINDOW_MATERIAL`: a page must
 * still draw when someone opens it with a query of their own, and it never throws.
 */
export function readWindowMaterial(search: string): WindowMaterial {
  const value = new URLSearchParams(search).get(WINDOW_MATERIAL_PARAM)
  return isWindowMaterial(value) ? value : DEFAULT_WINDOW_MATERIAL
}

/**
 * `url` with the material in its query, replacing one that is there already and keeping the rest of
 * the query and the fragment. Throws `TypeError` for text that is not an absolute URL, which is a
 * bug in the caller: main passes the URL that `rendererUrl` built.
 */
export function withWindowMaterial(url: string, material: WindowMaterial): string {
  const parsed = new URL(url)
  parsed.searchParams.set(WINDOW_MATERIAL_PARAM, material)
  return parsed.href
}
