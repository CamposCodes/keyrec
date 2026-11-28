# Test fixtures

The shared test data of docs/plan/05-test-strategy.md, section 13. [catalog.json](catalog.json) lists every fixture here with what it is, its size, its SHA-256 and where it comes from, and `tests/unit/test-fixtures.test.ts` holds each file to that. The folder stays under 5 MB. The files are compared byte for byte, so [.gitattributes](.gitattributes) keeps text at LF on every OS and never touches a binary file: a new kind of binary file needs a line there.

A feature keeps its own fixtures in `tests/fixtures/<feature>/` (docs/plan/05, section 14). Nothing here is a real recording or holds personal data.

## Generated

`node scripts/test-fixtures/gen-media.mjs` writes the fixtures that are missing and checks the others against the catalog (add a path to name one). After changing a generator, run it with `--update` and commit what it rewrites. The bars video is about 31 MB, so it is not committed (`media/.gitignore`): whatever needs it runs the command first.

| File                                | What                                                                                                                          |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `media/tone-1k-minus20dbfs-48k.wav` | 10 s, 1 kHz sine, peak -20 dBFS (also -20 dBFS RMS by AES17, as the meter reads it), 48 kHz mono 16-bit. The fake microphone. |
| `media/bars-640x360-30.y4m`         | 3 s of 75% colour bars with the frame number in the bottom strip, 30 fps. The fake camera and screen. Not committed.          |
| `media/truncated.webm`              | `sample.webm` cut in the middle of a cluster, as after a crash.                                                               |
| `models/fake-tiny.bin`              | 1 MiB of deterministic bytes in place of a model file.                                                                        |

## From outside

| File                        | Origin                                                                                                                                                                                       |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `media/speech-16k-mono.wav` | `samples/jfk.wav` of [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT) at commit 96ec4d9, unchanged: 11 s of President Kennedy's 1961 inaugural address (the plan asked for 5 s). |
| `media/sample.webm`         | The bars and the tone, encoded to VP8 and Opus by the pinned ffmpeg. The command is in the catalog; it is bit-exact.                                                                         |
| `media/sample.mp4`          | The same, as H.264 and AAC.                                                                                                                                                                  |

**License of the speech.** A US President's public address is a work of the US federal government, understood to be in the public domain (17 U.S.C. 105), and whisper.cpp ships the recording under its own MIT license. That was not checked beyond what whisper.cpp says: confirm it before the repository is published, and replace the file with a recording of your own if it does not hold.

The other media is made from the generated files with the ffmpeg pinned in `resources/ffmpeg/VERSION.json` and carries no third-party content.
