# Brief: review and refine the KEYREC design system artifact

**Goal:** judge and refine the visual design of the KEYREC design system so it looks native to Apple platforms, the keycaps look as real as a product photo, and the system meets the impeccable quality bar.

**Artifact:** https://claude.ai/artifact/SDPRBkfdYomHnxsKMaM8iD (type "Design System", content under `project/`)
- Local working copy (edit these, then publish): a local scratch copy (machine path not recorded)
- Key files: `components/bundle.css` (all styles, keycap realism at the end after `/* ==== REALISM ==== */`), `components/<Name>/preview.html`, `tokens.json`, `README.md`.
- Publish with the Artifact tool: `url` above, `root` = the `ds` folder, `file_path` = one changed file (absolute), `files` = the other changed `project/...` paths. Never publish `index.html`, `SKILL.md` or `artifact-type/`. Send `project/design-system.json` only if you change the title or assets, and read it right before.
- The `gen.js` and `extra.js` scripts in `ds/` created the files. Don't re-run them: they would overwrite edits. Edit the files directly.

**Sources of truth:** `docs/design/DESIGN_SPEC.md` and `docs/design/tokens.json`. The brand reference is sculpted mechanical keycaps: beige satin PBT caps, a translucent blue-glass R, a red C with a glowing dot, a visible skirt and a dished top.

**Skills to use:** `apple-design`, `impeccable`, `emil-design-eng`, `review-animations`.

**What to do:**
1. Open the artifact and look at every preview in light and dark.
2. Critique it with the skills: hierarchy, spacing, type, color contrast, motion, and keycap realism.
3. Fix what you find in the files and publish. Keep the token names and the component list stable.
4. Report back to "Claude Code (Pessoal) 1" with `orq send`: what you changed (a Before/After/Why table), what you left alone and why.

**Already done (don't redo):** hover is gated to fine pointers, press is 90ms with a strong ease-out, reduced motion stops press movement, tap highlight is removed.
