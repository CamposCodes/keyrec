// A thumbnail is the contract's data URL in the app; here it is a small SVG, which a data URL can
// carry as well and which is the same bytes on every machine.
function thumbnail(from: string, to: string, windows: number): string {
  const boxes = Array.from({ length: windows }, (_, index) => {
    const x = 14 + index * 26
    return `<rect x="${String(x)}" y="${String(10 + index * 6)}" width="64" height="36" rx="3" fill="white" fill-opacity="0.85"/>`
  }).join('')
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="148" height="84" viewBox="0 0 148 84">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/>` +
    `<stop offset="1" stop-color="${to}"/></linearGradient></defs>` +
    `<rect width="148" height="84" fill="url(#g)"/>${boxes}</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export const THUMBNAILS = [
  thumbnail('#6d86a8', '#3e5272', 2),
  thumbnail('#b98a74', '#6a4a52', 1),
  thumbnail('#e9edf3', '#c6cfdc', 2),
  thumbnail('#1f2430', '#11141b', 3),
] as const
