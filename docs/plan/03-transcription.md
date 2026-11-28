# 03 — Transcription Pipeline (whisper.cpp, local)

Status: PLAN · Date: 2026-11-27 · Scope: everything from "recording finished" to "SRT/VTT/TXT/MD on disk"

## 1. Sources checked (2026-11-27)

- github.com/ggml-org/whisper.cpp/releases: **v1.9.6 is the latest release (23 Nov 2026)**. Earlier tags: v1.9.5 (06 Oct), v1.9.4 (11 Sep; added a Windows-on-ARM release job), v1.9.3 (20 Aug). Rolling `bNNNN` pre-release builds (latest b5907, 20 Nov) carry the 14 prebuilt binary archives. The Windows arm64 CUDA zip is flagged **experimental**.
- Memory-safety fixes that make v1.9.3 the oldest acceptable version and v1.9.6 the target:
  - v1.9.3: rejects an invalid `n_dims` in the tensor header (stack buffer overflow on a malformed model); fixes a heap out-of-bounds read in `log_mel_spectrogram` on very short audio.
  - v1.9.5: fixes an integer overflow in ggml/gguf and rejects tensor sizes that wrap after padding.
  - v1.9.6: out-of-bounds read/write fixes in the Vulkan and Metal backends.
- No CVE IDs are published for these, but they are reachable through malformed model files or very short audio. **Policy: never ship a whisper.cpp older than v1.9.6, and only load models whose SHA256 is pinned.**
- Node bindings were assessed from what I already knew. **Their latest versions and maintenance status were not checked against npm/GitHub today.** TRX-01 must confirm them before anything is locked.

## 2. Integration options

| Option | Pros | Cons | Verdict |
|---|---|---|---|
| **A. Prebuilt or own-built `whisper-cli` spawned from an Electron `utilityProcess`** | Isolated from the app: a crash or OOM never kills main or the renderer. Upgrading is a binary swap. No Node ABI or electron-rebuild coupling. Progress via `--print-progress`, output via `-oj` (JSON with segment and token timestamps). Cancel = kill the process. | Must bundle and sign one binary per OS/arch/GPU. Progress comes from parsing stderr. Model reloads each run (about 1 s, acceptable). | **CHOSEN** |
| B. Official addon (`examples/addon.node`) | Upstream code | Not published to npm. You build it yourself against the Electron ABI. Thin API. Runs in-process. | Rejected |
| C. `smart-whisper` | Model kept in memory, streaming segments | One maintainer, release cadence trails upstream ggml fixes, in-process native crash risk | Rejected (CVE lag) |
| D. `@fugood/whisper.node` | Active, prebuilt GPU variants (Vulkan/CUDA/Metal) | Node-API, in-process. Its whisper.cpp version is pinned by the vendor | **Fallback** if A's stderr parsing proves fragile |
| E. `nodejs-whisper` | Simple | Wraps the CLI with shell calls, compiles on the user's machine at install time | Rejected |

Decision: **Option A**, with whisper.cpp **pinned to tag v1.9.6** (record the commit SHA in `resources/whisper/VERSION.json`). Upgrades follow upstream within 14 days for any security-relevant fix.

### 2.1 Binary matrix (built in our own CI from v1.9.6, not the rolling bNNNN zips, for reproducibility and signing)

| OS / arch | Default build | Optional GPU pack (downloaded on demand) |
|---|---|---|
| macOS arm64 | Metal + Accelerate, `GGML_METAL_EMBED_LIBRARY=ON` | — |
| macOS x64 | CPU + Accelerate (Metal off on Intel) | — |
| Windows x64 | CPU (AVX2) + **Vulkan** | CUDA 12.x pack (~500 MB with cuBLAS DLLs) |
| Windows arm64 | CPU (NEON) | none (CUDA arm64 is experimental) |
| Linux x64 | CPU + Vulkan | CUDA 12.x pack |
| Linux arm64 | CPU | — |

- Runtime backend probe: `whisper-cli --help` / a probe run that loads a GPU backend. If that fails, fall back to the CPU build automatically and log the reason.
- Location: `resources/whisper/<platform>-<arch>[-<gpu>]/whisper-cli(.exe)` plus its shared libraries.
- Signing: notarize on macOS, Authenticode on Windows. A checksum manifest is verified at startup.

## 3. Pipeline

1. The recorder produces a container file (see 02-recording). **ffmpeg** (already bundled) extracts the audio as **16 kHz mono PCM s16le WAV** into a temp folder. Optional: merge the mic and system tracks, or transcribe each track separately to label speakers ("Me" / "Others").
2. `TranscriptionService` (main process) queues the job, one at a time by default.
3. `utilityProcess.fork(worker.js)`. The worker spawns `whisper-cli` with:
   `-m <model> -f <wav> -l <lang|auto> -t <threads> -oj -ojf -of <tmpbase> --print-progress [-tr] [--max-len N -sow] [-vad --vad-model <silero>] [--prompt <glossary>]`
4. The worker parses stderr (`progress = NN%`) and emits `{jobId, pct, stage}` to main over MessagePort. Main throttles to at most 4 Hz and forwards to the renderer on IPC `trx:progress`.
5. On exit code 0, the worker reads the JSON and normalizes it into a `Transcript` (segments, words, language, model, duration), stored as `<recording>.transcript.json`.
6. Exporters write SRT/VTT/TXT/MD from the `Transcript` (pure functions, not the whisper writers, so output stays consistent and editable).

### 3.1 Data model
`Transcript { version:1, recordingId, model, language, detectedLanguageProb?, durationMs, createdAt, segments: Segment[] }`
`Segment { id, startMs, endMs, text, speaker?, avgLogProb?, noSpeechProb?, words?: {text,startMs,endMs,p}[] }`

### 3.2 Language
- Default is `auto`: whisper detects from the first 30 s. Store the detected language and its probability. If the probability is below 0.5, show a non-blocking banner: "Detected PT (42%). Re-run as…".
- User options: per-transcription override plus a default in Settings (99 languages, with recent ones first). Optional "translate to English" (`-tr`). Turbo does not support translation, so the UI disables that option for turbo.
- `.en` models are offered only when the language is English.

### 3.3 Cancellation
- IPC `trx:cancel(jobId)`: the worker sends SIGTERM to whisper-cli (`taskkill /T /F` on Windows), then SIGKILL after 3 s. It deletes temp files and the job state becomes `cancelled`. Exiting the app cancels every job. Kill the utilityProcess if it does not respond within 5 s.

### 3.4 Exports
- **SRT**: `HH:MM:SS,mmm`, 1-based index, at most 42 characters per line and 2 lines, split on word timestamps.
- **VTT**: `WEBVTT` header, `HH:MM:SS.mmm`, optional `<v Speaker>` tags.
- **TXT**: plain paragraphs. Optional `[mm:ss]` prefixes.
- **MD**: front-matter (title, date, duration, model, language), `## [mm:ss] Speaker` blocks, segments grouped into paragraphs at gaps of 2 s or more.
- Files are UTF-8 without BOM, with CRLF line endings on Windows only for TXT, and are written atomically (temp file, then rename).

## 4. Model management

Source: `https://huggingface.co/ggerganov/whisper.cpp/resolve/<PINNED_COMMIT>/ggml-<name>.bin`. Pin the HF commit, not `main`.

| Model | Disk | RAM (approx.) | Notes |
|---|---|---|---|
| tiny / tiny.en | 75 MB | ~390 MB | drafts |
| base / base.en | 142 MB | ~500 MB | low-end default |
| small / small.en | 466 MB | ~1.0 GB | |
| medium / medium.en | 1.5 GB | ~2.6 GB | |
| large-v3 | 2.9 GB | ~4.7 GB | best accuracy |
| **large-v3-turbo** | 1.5 GB | ~2.5 GB | **recommended default on capable HW** |
| large-v3-turbo-q5_0 | 547 MB | ~1.2 GB | **shipped default for mid HW** |
| q5_1 / q8_0 variants of tiny–medium | ~35–60 % of size | | |

- The manifest `models.json` is bundled with the app and gives each model's `{name, file, url, bytes, sha256, multilingual, quant}`. **SHA256 values are filled in by TRX-02 from HF's LFS pointers (`oid sha256:`) at the pinned commit.** Do not use the SHA-1 values from upstream `download-ggml-model.sh`.
- Storage: `app.getPath('userData')/models/` (configurable, for example to another drive). Downloads are written to `<file>.part` with a sidecar file `<file>.part.json {bytes, etag}`.
- Resume: send an HTTP `Range: bytes=N-` request with `If-Range: <etag>`. A 200 response restarts the download from zero. Hash incrementally while streaming; after a resume, re-hash the existing part first. Rename to the final file only when the SHA256 matches. On a mismatch, delete the file and show an error. Download in main via `net.request` (respects system proxy), one download at a time, with progress on IPC `models:progress`.
- Disk-space check before starting (needs the model size plus 10 %). Delete or replace from the Settings > Models UI. Silero VAD model (~1 MB) is handled the same way.
- Hardware advisor: recommends a model from RAM size, GPU backend and a benchmark run (TRX-12).

## 5. IPC contract (preload-exposed, typed, validated with zod)
- `trx:start({recordingId, model, language, translate, vad, speakers}) -> {jobId}`
- `trx:cancel(jobId)` · `trx:list()` · events `trx:progress {jobId, pct, stage}`, `trx:done {jobId, transcriptPath}`, `trx:error {jobId, code, message}`
- `trx:export({recordingId, formats:['srt','vtt','txt','md'], dir?}) -> paths[]`
- `models:list` · `models:download(name)` · `models:cancel(name)` · `models:delete(name)` · event `models:progress {name, bytes, total, bps}`
- Stages: `extracting → loading-model → transcribing → writing → done`.

## 6. Performance targets (real-time factor RTF = processing time / audio length)

| Hardware | Model | Target RTF | 60-min recording |
|---|---|---|---|
| Apple M1/M2+ (Metal) | large-v3-turbo | ≤ 0.10 | ≤ 6 min |
| Win/Linux NVIDIA RTX 3060+ (CUDA/Vulkan) | large-v3-turbo | ≤ 0.08 | ≤ 5 min |
| 8-core x64 CPU, AVX2 | large-v3-turbo-q5_0 | ≤ 0.5 | ≤ 30 min |
| 4-core low-end CPU | base q5_1 | ≤ 0.3 | ≤ 18 min |

Other targets: progress update latency under 1 s, cancellation in under 3 s, process RSS within 1.2× the model's RAM figure, and the UI stays at 60 fps while transcribing (all work happens off the main thread). Threads default to `min(physicalCores-1, 8)`. Below-normal process priority as an option.

## 7. Risks
- stderr format drift across whisper.cpp versions → pin the version, keep a parser test fixture per version, use D as the fallback.
- CUDA pack size → ship it as an optional download, Vulkan is the default GPU path.
- Hallucinations on silence → VAD on by default, drop segments with noSpeechProb > 0.6 and repeated text.
- Malformed model files → SHA256 gate before any load.

---

## TASK BREAKDOWN

Sizes: S ≤ half a day, M ≤ 2 days. Waves run in parallel. A wave starts when its dependencies are met.

### Wave 1 (no dependencies)
- **TRX-01: Verify versions & lock (S)**. Goal: confirm whisper.cpp v1.9.6's commit SHA, re-check option D's npm version and health, and fix the HF commit. Files: `resources/whisper/VERSION.json`, `docs/plan/03-transcription.md` (§1 update). AC: VERSION.json holds the tag, commit and date. There is a note on the fallback binding version.
- **TRX-02: Model manifest (S)**. Goal: `models.json` covering every model in §4 with bytes and SHA256 from the HF LFS pointers. Files: `resources/models/models.json`, `src/main/models/manifest.ts`. AC: zod schema validates the manifest. A script spot-check matches SHA256 for tiny and base.
- **TRX-03: Transcript types and IPC contract (S)**. Goal: TS types plus zod schemas for §3.1 and §5. Files: `src/shared/transcription/types.ts`, `src/shared/ipc/trx.ts`. AC: compiles. Schemas reject malformed payloads in unit tests.
- **TRX-04: CI build matrix for whisper-cli (M)**. Goal: GitHub Actions builds v1.9.6 for §2.1, signs, and uploads artifacts with a checksum manifest. Files: `.github/workflows/whisper-build.yml`, `scripts/whisper/build.*`. AC: 6 default and 2 CUDA artifacts. `whisper-cli --help` runs on each runner.

### Wave 2
- **TRX-05: Model downloader with resume and SHA256 (M)**. Depends on 02, 03. Files: `src/main/models/downloader.ts`, `store.ts`. AC: kill mid-download, resume, final hash OK. ETag change restarts. Mismatch deletes the file. Disk-space check. Progress events at 4 Hz or slower.
- **TRX-06: Audio extraction to 16 kHz WAV (S)**. Depends on 03. Files: `src/main/transcription/extract.ts`. AC: produces mono 16 kHz s16le from the recorder output. Per-track option. Temp cleanup.
- **TRX-07: Binary resolver and backend probe (S)**. Depends on 01, 04. Files: `src/main/transcription/binary.ts`. AC: picks the right binary per platform, arch and GPU. Falls back to CPU on probe failure. Verifies the checksum.
- **TRX-08: Exporters SRT/VTT/TXT/MD (S)**. Depends on 03. Files: `src/shared/transcription/export/*.ts`. AC: golden-file tests. Line-length rules. Validates with a VTT parser.

### Wave 3
- **TRX-09: utilityProcess worker (M)**. Depends on 06, 07. Files: `src/main/transcription/worker.ts`, `progress-parser.ts`. AC: spawns the CLI with §3 args. Parses progress (fixture test). JSON is normalized into a `Transcript`. Cancel kills the whole tree on all 3 OSes within 3 s.
- **TRX-10: TranscriptionService and IPC handlers (M)**. Depends on 05, 09. Files: `src/main/transcription/service.ts`, `src/preload/trx.ts`. AC: queue, states, throttled progress, cancel-all on quit, error codes, persisted `transcript.json`.

### Wave 4
- **TRX-11: Renderer UI (M)**. Depends on 10, 08. Files: `src/renderer/features/transcription/*`, `settings/models/*`. AC: model manager (download, resume, delete), language picker with auto-detect banner, progress bar with stage and cancel, export dialog.
- **TRX-12: Benchmark and hardware advisor (S)**. Depends on 10. Files: `src/main/transcription/benchmark.ts`. AC: 30 s clip benchmark measures RTF and recommends a model. Results cached.
- **TRX-13: E2E and performance tests (M)**. Depends on 10, 11. Files: `tests/e2e/transcription.spec.ts`, `tests/perf/`. AC: tiny model round-trip on CI for 3 OSes. §6 RTF targets recorded on reference hardware. Exported files are valid.
