# Toast (alerts: "lâmpada de painel", 2026-12-06)

DESIGN_SPEC §3.7. A plate (`surface-raised`, `radius-md`, `shadow-menu`, padding 12) with a 16 px subject icon in `text-secondary`, a title in body-strong and a caption body. No stripe: the level is an 8 px **state light** at the left, before the subject icon and centred on the title line (left 12, top 17; text starts at 52; the ✕ stays alone in the corner), the PinSwitch light recipe (§3.5) in the meter colours: info unlit, success `meter-low`, warning `meter-mid`, error `meter-high` (blinks 3 times when it lights, then steady). The light is `aria-hidden`; the words carry the level.

Width follows the host: 328 under the panel, the pill's width under the pill (left-aligned).

**Buttons:** at most one key (the primary, the system's small key `kc sm`, 32 px, the same as GET and ALLOW; blue, red when it deletes) at the right of an action row; any other choice is quiet text at the left; anything that only closes is the ✕ in the corner (IconButton 28×28, `aria-label` of what it does), and esc does the same.

**Behaviour:** with a control (✕, key or text) the alert stays until used; with none it goes after 4 s, the timer stopping under the pointer or the focus (this replaces "every toast goes after 4 s"). A text action on an all-set alert (Show) keeps it 6 s. Blocking alerts have no control and stay while blocked. Roles: `status` (info, success), `alert` (warning, error, decision), `alertdialog` (Discard confirmation, Jornada 11: ✕ "Keep recording" focused, DISCARD held 600 ms).

Generator: `toast()`, `welcome_toast()`, `discard_confirm()`, `note_line()` and `lamp()` in `gerador-fluxos/screens.py`; CSS in the "alertas: lâmpada de painel" section at the end of `bundle.css`.
