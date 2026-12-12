# 02 — Recording / Capture Pipeline

Status: PLAN (no code). Date: 2026-11-27. Owner: capture.
Scope: screen (full screen / window / region), microphone, system audio, encode/mux, 16 kHz mono WAV for whisper.cpp, and recording UX (countdown, pause/resume, meters, region overlay), plus crash safety and error handling.

> Verification note: this plan was written from the API surface known as of mid-2026. No live doc fetch was run in this pass. Items marked **[VERIFY]** must be checked against the current Electron release notes, the ffmpeg security page and OS docs before CAP-05 is merged. Pins are in section 9.

---

## 1. Decisions (summary)

| Topic | Decision |
|---|---|
| Video capture API | `session.setDisplayMediaRequestHandler` + renderer `navigator.mediaDevices.getDisplayMedia()`. Use our own picker (sources from `desktopCapturer.getSources` in main). Turn on `useSystemPicker` for macOS 15+ where it is available **[VERIFY]**. |
| System audio | Windows: `audio: 'loopback'` in the handler callback (WASAPI loopback, built into Chromium). macOS 13+: `'loopback'`, through ScreenCaptureKit on 13.0 to 14.1 and through the CoreAudio Tap from 14.2, which asks for its own "System Audio Recording" permission (verified in CAP-01, `src/main/capture/capabilities.ts`). If it is not supported, system audio is turned off and the UI explains why (no virtual audio driver in v1). **Linux v1: no system audio** (decision of 2026-11-28, 00-decisions.md). Chromium's PulseAudio loopback is off by default and stays off, and the `Monitor of <sink>` fallback that this plan once had cannot work, because Chromium leaves monitor sources out of its input list. |
| Mic | `getUserMedia({audio:{deviceId, echoCancellation:false, noiseSuppression:false, autoGainControl:false}})`. Keep the raw signal, because whisper does better with it. Offer an "echo cancel" toggle for laptop speakers. |
| Mixing | One WebAudio `AudioContext` (48 kHz): mic and system go into separate GainNodes, then into a `MediaStreamDestination` that the recorder uses. Separate taps feed the meters. |
| Live encoding | `MediaRecorder` in a hidden capture renderer, WebM container. Video: VP9 if `isTypeSupported`, otherwise VP8. Use H.264 only where hardware support is confirmed. Audio: Opus 128 kbps. `timeslice` = 1000 ms. |
| Final output | Default output: the WebM remuxed (`-c copy`) so it is seekable and has a duration. Optional "Export MP4" transcodes with ffmpeg (OS hardware H.264 encoder, AAC audio). |
| Whisper audio | ffmpeg `-vn -ac 1 -ar 16000 -c:a pcm_s16le audio-16k.wav`, run on the audio-only sidecar (section 5) so transcription can start while the video is still finalizing. |
| ffmpeg vs WebCodecs | **Use a static ffmpeg binary run as a child process.** WebCodecs has no built-in muxer, uneven H.264/AAC encoder support across OSes, and cannot resample, remux or repair files after a crash. MediaRecorder already handles live encoding. Revisit WebCodecs in v2 for editing. |
| ffmpeg licensing | Ship an **LGPL** build (no `--enable-gpl`, no libx264/x265). Running it as a separate process, shipping the license text and configure line, and offering the source meets LGPL. MP4 export uses `h264_mf` (Windows), `h264_videotoolbox` (macOS) or `h264_vaapi` (Linux). libopenh264 is the fallback. AAC uses ffmpeg's native `aac` encoder. |

---

## 2. Process topology

```
main ──(typed IPC per ARCH)──> capture renderer (hidden BrowserWindow, show=false)
 |  setDisplayMediaRequestHandler        getDisplayMedia + getUserMedia + AudioContext + 2x MediaRecorder
 |  desktopCapturer.getSources           ondataavailable -> ArrayBuffer -> IPC (transfer) -> main
 |  ChunkWriter (fs, fdatasync) <─────── chunks
 |  FfmpegService (child_process.spawn)
 ├─> popup UI renderer (controls, meters, countdown)
 └─> region overlay window(s), one per display
```

- Capture does not run in the popup, so hiding or closing the popup never kills a recording.
- Meters: the capture renderer emits `{micRms, micPeak, sysRms, sysPeak}` at up to 20 Hz, and main relays it to the popup.
- Only main writes to disk. Renderers have no `fs` access (ARCH security baseline: contextIsolation, sandbox, narrow preload).

---

## 3. Per-OS capture details

### Windows 10 2004+ / 11
- No screen permission prompt. Window capture uses WGC (Windows Graphics Capture). Call `setContentProtection(true)` on the popup and overlays so they are left out of recordings (WDA_EXCLUDEFROMCAPTURE) **[VERIFY]**.
- System audio: `callback({ video, audio: 'loopback' })`. Captures all system audio. Per-app loopback is out of scope for v1.
- Mic is blocked by the privacy setting → NotAllowedError → deep link `ms-settings:privacy-microphone`.

### macOS 12+ (13+ for system audio)
- Screen Recording TCC: check `systemPreferences.getMediaAccessStatus('screen')`. There is no programmatic prompt; the first capture attempt registers the app. After the user grants access, macOS can require a relaunch, so show a "Restart KEYREC" action. Deep link: `x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture`.
- Mic: `systemPreferences.askForMediaAccess('microphone')`. Info.plist needs `NSMicrophoneUsageDescription`, plus `NSScreenCaptureUsageDescription` and `NSAudioCaptureUsageDescription` if they are required for SCK audio **[VERIFY]**. Hardened runtime needs the entitlement `com.apple.security.device.audio-input`.
- macOS 15+ periodically asks the user to re-confirm screen recording and shows a privacy indicator. Prefer the system picker (`useSystemPicker`) to reduce these prompts. Document both in the UX.
- `setContentProtection(true)` keeps our own windows out of SCK captures.

### Linux
- X11: `getSources` lists screens and windows. Region = full screen + crop (section 6).
- Wayland: Chromium uses the xdg-desktop-portal ScreenCast interface + PipeWire (default in recent Electron; otherwise `--enable-features=WebRTCPipeWireCapturer` **[VERIFY]**). The portal shows its own picker, so ours is skipped. Overlays and global shortcuts are unreliable, so region selection becomes a crop chosen on a still frame after the portal pick.
- System audio: none in v1 (decision of 2026-11-28, 00-decisions.md). `'loopback'` on Linux needs Chromium's `PulseaudioLoopbackForScreenShare` feature, which is off by default and is not turned on, and an `audioinput` device whose label contains "Monitor of" cannot be opened (Chromium leaves monitor sources out of its input list). The probe says `linux-loopback-disabled` and the UI explains it.
- Flatpak/Snap need portal and PipeWire permissions (see the packaging plan).

---

## 4. Recording state machine

`idle → preparing (permissions, source pick, region) → countdown → recording ⇄ paused → stopping → finalizing (remux, wav) → done | error`

- **Countdown**: 3 s by default (0/3/5/10 in settings). Shown as an overlay on the target display. Streams are acquired before the countdown so nothing is lost at t=0. Esc cancels and releases the tracks.
- **Pause/resume**: `MediaRecorder.pause()/resume()` on both recorders. The output timeline stays continuous. Pause intervals `[{wallStart, wallEnd, mediaOffset}]` are written to the manifest so transcript timing and UI times line up. Meters keep running while paused, shown greyed out.
- **Stop**: `requestData()` → `stop()` → wait for the final `dataavailable` and `stop` events (5 s timeout) → flush and fsync → finalize.
- Global hotkeys (ARCH hotkey service): start/stop and pause/resume.
- Track `ended` (the user stops sharing from OS UI, a display is removed): stop gracefully and keep the data. Mic removed: continue recording and show a warning.
- `powerMonitor` suspend → auto-pause. Lock screen → configurable.

---

## 5. Files and crash-safe writes

Session dir: `<recordingsRoot>/<ISO-timestamp>-<shortid>/`
```
manifest.json      atomic (write tmp + rename): schema version, sources, codecs, startedAt, pauses, state, bytes, lastChunkAt
video.part.webm    appended A/V MediaRecorder chunks
audio.part.webm    appended audio-only (Opus) recorder chunks: transcription source + backup
video.webm         after finalize: ffmpeg -c copy remux (seekable, duration set)
audio-16k.wav      whisper input (16 kHz, mono, s16le)
```
- **ChunkWriter** (main): append-only fd, one serialized write queue per file, `fdatasync` every 5 s and on pause/stop, manifest updated every ~5 s.
- MediaRecorder timeslice chunks concatenated in order form one valid but unseekable WebM stream. A truncated tail can be remuxed, so a single appended file is enough; numbered segments are not needed.
- **Recovery**: on startup, find manifests with state `recording|paused|stopping` → prompt → `ffmpeg -fflags +genpts+discardcorrupt -i video.part.webm -c copy video.webm` (+ WAV) → state `recovered`.
- **Backpressure**: if the queue goes over 64 MB, warn. Over 256 MB, auto-pause with "disk too slow".

---

## 6. Region selection overlay

- One transparent, frameless overlay window per display, always on top at `'screen-saver'` level and covering the display bounds. It has a crosshair, drag to select, resize handles, a size readout, Enter to confirm and Esc to cancel. It returns `{displayId, x, y, w, h}` in DIP.
- Capture that display in full and crop in the capture renderer. Preferred: `MediaStreamTrackProcessor` → `VideoFrame` with `visibleRect` → `MediaStreamTrackGenerator`. Fallback: draw to a canvas, then `captureStream(fps)`. Map DIP to physical pixels with `display.scaleFactor` and round width and height to even numbers.
- During recording, draw a border around the region with a click-through overlay (`setIgnoreMouseEvents(true, {forward:true})`) that has content protection on, so the border is not captured.
- Wayland: a crop UI on a still frame grabbed from the portal stream.

---

## 7. Audio metering

- An AudioWorklet `meter-processor` per source computes RMS and peak in dBFS over 50 ms windows. Output is throttled to 20 Hz and sent over IPC.
- UI: bar from -60 to 0 dBFS, clip LED above -1 dBFS, and a "no signal" hint after 5 s below -55 dBFS (catches the wrong or a muted mic).
- Per-source gain sliders change the GainNodes live. The settings screen has a mic test mode that shows the meter without recording.

---

## 8. Error handling

| Condition | Detection | Handling |
|---|---|---|
| Screen permission missing (mac) | `getMediaAccessStatus('screen')` / getDisplayMedia rejects | Blocking dialog, deep link, restart action |
| Mic denied | NotAllowedError / status `denied` | Offer to record without the mic; deep link |
| No system-audio support (Linux v1; on macOS only a guard, since Electron 45 needs macOS 13) | capability probe (cached per OS version) | System-audio switch disabled with an explanation (`linux-loopback-disabled`, `os-too-old`, `os-version-unknown`) |
| Screen request refused or portal cancelled (Wayland) | `AbortError` from getDisplayMedia (main's display-media handler said no, or the portal was cancelled); `isScreenRefusal` in `src/main/capture/capture-window.ts` | Portal cancelled: return to idle silently. Otherwise say the screen could not be opened. Not a permission problem |
| Low disk at start | `fs.statfs` | Warn below max(2 GB, ~10 min at the current bitrate); block below 500 MB |
| Low disk while recording | statfs poll every 10 s + bitrate estimate | Warn when less than 10 min remains; below 200 MB stop gracefully and finalize |
| ENOSPC / EIO on write | write rejection | Stop the recorders, fsync, state `error_disk`, recover after space is freed |
| Encoder error | MediaRecorder `error` | Stop, keep the partial file, run recovery |
| ffmpeg missing or fails | spawn error / non-zero exit + stderr tail; also exit 0 with `Output file is empty, nothing was encoded` (an input with header and tracks but no frame, `StderrDigest` in `src/main/ffmpeg/jobs.ts`) | Keep the .part files; retry from the UI; log |
| Display removed / suspend | `screen` events, `powerMonitor` | Stop or auto-pause as in section 4 |

Errors use the ARCH error-code scheme (`CAP_E_*`) and the structured logger. Log no PII; relativize paths.

ffmpeg facts that the jobs rely on (`src/main/ffmpeg/jobs.ts`, `service.ts`):

- `h264_mf` (Windows MP4 export) is two attempts: first with `-hw_encoding true`, which is what makes Media Foundation use the GPU's encoder instead of Microsoft's software one, then without it. Both get NV12: a hardware MFT refuses yuv420p ("format negotiation failed").
- WebM cannot hold H.264, so a remux or a recovery of an H.264 recording writes `.mkv`; the output extension picks the muxer.
- The jobs run at the app's priority. Below normal was tried for the export and dropped: with every core busy it took 5 to 80 s instead of under 2 s, and the stall watchdog took the silent process for a hung one.
- The app ships `ffmpeg` only and never runs `ffprobe` (the package leaves it out, about 140 MB of a Windows x64 install); the tests use the `ffprobe` that `npm run fetch:ffmpeg` installs.

---

## 9. Dependencies, versions, licensing, CVEs

| Component | Pin | License | Notes |
|---|---|---|---|
| Electron | the ARCH-pinned current stable major, latest patch **[VERIFY at implementation]** | MIT | Needs `setDisplayMediaRequestHandler` (22+), mac SCK loopback (~31+) and `useSystemPicker` (~33+, experimental) **[VERIFY]**. Chromium CVEs arrive through Electron patch releases, so stay on the latest patch of a supported major (Electron supports the latest 3 majors). |
| ffmpeg | latest point release of the current stable branch (8.0.x; 7.1.x as the fallback), static **LGPL** **[VERIFY]** | LGPL-2.1+ | Win/Linux: BtbN/FFmpeg-Builds `*-lgpl` release (pin the tag + SHA-256). macOS: build our own LGPL universal binary in CI (evermeet-style builds are GPL). Check https://ffmpeg.org/security.html each release. Inputs are only our own files, so exposure is low, but still track point releases. |
| libopenh264 | Cisco prebuilt 2.x latest | BSD-2 + Cisco patent coverage only for their binary | Optional MP4 fallback. Download at runtime from Cisco; do not bundle. |
| `ffmpeg-static`, `@ffmpeg-installer/*` | **Do not use** | GPL builds | Licensing would be ambiguous |

Packaging: `resources/bin/<platform>-<arch>/ffmpeg[.exe]` via electron-builder `extraResources`; on macOS, sign and notarize it with the app. Ship `licenses/ffmpeg/` (LGPL text, configure line, source URL/offer).

---

## 10. Interfaces exposed to other plans

- `CaptureService` (main): `listSources()`, `getCapabilities()`, `start(opts)`, `pause()`, `resume()`, `stop()`, `recover(sessionId)`. Events: `state`, `level`, `warning`, `error`, `finalized({sessionDir, videoPath, wavPath, pauses, durationMs})`.
- 03-transcription consumes `finalized.wavPath` and `pauses`.
- The UI plan consumes `state`, `level` and `warning` over the ARCH IPC contract.

---

## TASK BREAKDOWN

ARCH dependencies use placeholder names. Map them to the real IDs in 01-architecture.md: **ARCH-scaffold** (Electron + TS + build), **ARCH-ipc** (typed IPC/preload), **ARCH-windows** (window manager), **ARCH-log** (logger + error codes), **ARCH-settings**, **ARCH-hotkeys**, **ARCH-pkg** (electron-builder, signing).

### Wave 1 (parallel; ARCH foundation only)
- **CAP-01 Capabilities & permissions**
  - Goal: per-OS probe (screen and mic status, system-audio support, Wayland detection) and OS settings deep links.
  - Files: `src/main/capture/capabilities.ts`, `src/main/capture/permissions.ts`.
  - Deps: ARCH-scaffold, ARCH-ipc, ARCH-log.
  - AC: unit tests with mocked `systemPreferences`/env; manual check on Win, mac, X11 and Wayland; deep links open.
  - Size: M
- **CAP-02 ffmpeg provisioning**
  - Goal: pinned LGPL binaries per platform/arch, SHA-256 check, locator, license files.
  - Files: `scripts/fetch-ffmpeg.mjs`, `resources/bin/**`, `licenses/ffmpeg/**`, `src/main/ffmpeg/locate.ts`.
  - Deps: ARCH-scaffold, ARCH-pkg.
  - AC: `-version` runs from the packaged app on all 3 OSes; the configure line has no `--enable-gpl`; a hash mismatch fails CI.
  - Size: M
- **CAP-03 ChunkWriter + manifest**
  - Goal: append-only writer with an fdatasync cadence, atomic manifest and backpressure events.
  - Files: `src/main/capture/chunk-writer.ts`, `src/main/capture/manifest.ts`.
  - Deps: ARCH-scaffold, ARCH-log.
  - AC: a kill mid-write leaves a valid manifest; ENOSPC (mocked fs) surfaces as `CAP_E_DISK`; writes stay in order.
  - Size: M
- **CAP-04 Meter AudioWorklet**
  - Goal: RMS/peak dBFS processor plus a throttled emitter.
  - Files: `src/capture-renderer/audio/meter-processor.ts`, `meter.ts`.
  - Deps: ARCH-scaffold.
  - AC: a -20 dBFS sine reads -20 ±0.5 dB RMS; emits at most 20 Hz.
  - Size: S

### Wave 2 (needs Wave 1)
- **CAP-05 Display-media handler & sources**
  - Goal: `setDisplayMediaRequestHandler`, our picker data and thumbnails, loopback per capability, `useSystemPicker` on mac, the Wayland portal path.
  - Files: `src/main/capture/display-media.ts`, `src/main/capture/sources.ts`.
  - Deps: CAP-01, ARCH-ipc.
  - AC: screen, window and portal flows yield a stream; a loopback track is present on Windows (and on mac 13+ when the probe says it is supported).
  - Size: M
- **CAP-06 Capture renderer**
  - Goal: hidden window, streams, WebAudio mixer, two MediaRecorders, codec negotiation, chunks over IPC.
  - Files: `src/capture-renderer/**`, `src/main/capture/capture-window.ts`.
  - Deps: CAP-03, CAP-04, ARCH-windows, ARCH-ipc.
  - AC: in a 10-min recording, A/V drift stays under 100 ms; chunks arrive about every 1 s; both meters emit.
  - Size: M
- **CAP-07 FfmpegService**
  - Goal: spawn wrapper (progress, cancel, stderr errors) with jobs remux, wav16k, recover and exportMp4 (hardware encoder detection, openh264 fallback).
  - Files: `src/main/ffmpeg/service.ts`, `src/main/ffmpeg/jobs.ts`.
  - Deps: CAP-02, ARCH-log.
  - AC: ffprobe reports a seekable WebM with a duration, and a WAV at 16000 Hz, mono, s16le; a truncated input is recovered.
  - Size: M
- **CAP-08 Region overlay**
  - Goal: per-display selection overlay, DIP→px mapping, even dimensions, protected click-through border, Wayland still-frame fallback.
  - Files: `src/overlay/**`, `src/main/capture/region.ts`.
  - Deps: CAP-01, ARCH-windows.
  - AC: correct on mixed-DPI multi-monitor setups; the border does not appear in the output.
  - Size: M

### Wave 3 (integration)
- **CAP-09 CaptureService state machine**
  - Goal: countdown (streams acquired first), pause/resume with the pause map, stop flush and timeout, track-ended handling, hotkeys, suspend auto-pause, `finalized` event.
  - Files: `src/main/capture/service.ts`, `src/main/capture/state.ts`.
  - Deps: CAP-03, CAP-05, CAP-06, CAP-07, ARCH-settings, ARCH-hotkeys.
  - AC: transition unit tests; pause intervals are recorded; stopping sharing from the OS ends cleanly; the event carries the video and WAV paths.
  - Size: M
- **CAP-10 Region crop pipeline**
  - Goal: crop with TrackProcessor/VideoFrame where available, canvas fallback.
  - Files: `src/capture-renderer/video/crop.ts`.
  - Deps: CAP-06, CAP-08.
  - AC: output size matches the region in physical px; CPU under 25% at 1080p30 on the reference machine.
  - Size: S
- **CAP-11 Disk guard & error policy**
  - Goal: statfs preflight and polling, remaining-time estimate, section 8 table wired to events.
  - Files: `src/main/capture/disk-guard.ts`, `src/main/capture/errors.ts`.
  - Deps: CAP-03, CAP-09.
  - AC: simulated low disk → warning, then graceful stop; ENOSPC → `error_disk`, recoverable.
  - Size: S

### Wave 4 (hardening)
- **CAP-12 Crash recovery flow**
  - Goal: startup scan, recovery prompt, recover job, session marking.
  - Files: `src/main/capture/recovery.ts`.
  - Deps: CAP-07, CAP-09.
  - AC: after `kill -9` mid-recording, relaunching yields a playable file with at least (elapsed - 2 s) of content.
  - Size: S
- **CAP-13 Packaging & permission manifests**
  - Goal: Info.plist strings, entitlements, ffmpeg signing and notarization, Linux portal notes.
  - Files: `build/entitlements.mac.plist`, `electron-builder.yml` (capture section).
  - Deps: CAP-02, ARCH-pkg.
  - AC: a notarized mac build records screen and mic after permissions are granted; the Windows installer build records loopback.
  - Size: S
- **CAP-14 Cross-OS capture test matrix**
  - Goal: manual checklist plus Playwright-Electron e2e where feasible: Win 10/11, macOS 13/14/15, Ubuntu X11/Wayland, Fedora Wayland.
  - Files: `docs/qa/capture-matrix.md`, `tests/e2e/capture.spec.ts`.
  - Deps: CAP-09 through CAP-13.
  - AC: every cell passes or has a documented limitation.
  - Size: M
