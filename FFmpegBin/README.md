# FFmpegBin

The tool looks for its FFmpeg binaries in this folder (see `src-tauri/src/ffmpeg.rs`):

- `ffmpeg.exe` — runs every conversion / recording
- `ffprobe.exe` — reads media info (duration, resolution, codecs) and the version banner

## Upgrade / replace FFmpeg

1. Download a Windows build, e.g. from <https://ffmpeg.org/download.html>:
   - BtbN (GitHub): `ffmpeg-n8.1-latest-win64-gpl-8.1.zip` — 8.1 release branch, static, Win7-compatible
   - gyan.dev: `ffmpeg-release-essentials.zip`
2. Drop the new `ffmpeg.exe` and `ffprobe.exe` into this folder, replacing the old ones.
   Unzipping the whole archive here also works — nested folders (`FFmpegBin/<build>/bin/`) are searched too.
3. Click the FFmpeg chip in the status bar → **Detect again**. The new version shows up immediately;
   no restart or rebuild is needed.

Or run `npm run fetch:ffmpeg` to download the BtbN 8.1 build into this folder automatically.

A different folder can be chosen in **Settings → FFmpeg folder**; without any, the tool falls back to `ffmpeg` on `PATH`.

## Packaging

`tauri.conf.json` bundles `FFmpegBin/**` as an app resource, so installers built on this machine
ship the binaries that are here now. The binaries are git-ignored (they are ~340 MB); the CI
release workflow downloads them before building.

`ffplay.exe` is not needed by the tool and is not bundled.
