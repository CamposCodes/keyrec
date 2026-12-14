# ModelRow

32px row for a whisper model: radio, name, size in mono, a one-word speed note, and a trailing slot that shows the state: installed: the OK key (`kc sm greenglass`, the same size as GET, 2026-12-08), a GET sm cap, or a download progress bar with percent and cancel. The selected model fills the radio with `focus`.

OK is a state, not an action: a `<span role="img" aria-label="<model> downloaded">`, never a button, with no hover or press. When a download finishes, GET becomes OK in the same slot. The chosen row keeps its green OK: the blue radio already marks the choice (a blue key for "selected" was weighed and set aside: blue is the advance key, CONTINUE). A downloaded row that is not chosen swaps OK for the delete ✕ on hover and focus.
