# IconButton

28×28, flat, `radius-sm`; hover fills `surface-sunken`. Icons are Lucide (ISC) at 16px, stroke 1.75, in `text-secondary`. Always pass an `aria-label`.

**Toggle form** (2026-12-06, pill mutes; spec 3.9): `<button class="iconbtn tgl" aria-pressed>` with a fixed `aria-label`; the state lives in `aria-pressed`. Pressed = sunk: `surface-sunken` background, a light inset shadow and the icon in `text-primary`, and the icon itself changes (`mic` → `mic-off`, `volume` → `volume-x`). Disabled (an unavailable input): opacity .4, no hover, no click.
