<!-- desktop-install-notes -->

## Install the unsigned desktop app

These builds are **unsigned** (macOS builds carry an ad-hoc signature only and are not notarized). Your operating system warns on first run; the steps below accept that warning for this app. Verify the download against `SHA256SUMS.txt` first (`shasum -a 256 -c SHA256SUMS.txt --ignore-missing` on macOS or Linux; `Get-FileHash <file>` on Windows).

### First: the control service

The app connects to the local control service and shows nothing without it. Each release carries it prebuilt, with its own Node runtime: `ai-sdlc-service_<version>_<platform>.tar.gz` for `macos-arm64` (Apple Silicon), `macos-x64` (Intel) and `linux-x64`, and `ai-sdlc-service_<version>_windows-x64.zip` for Windows (x64). You need no Node, pnpm or copy of the source.

Set the version of this release and your platform, then run this **inside the project you want to see** (macOS and Linux):

```sh
VERSION=<version>            # the number of this release, for example 0.6.0
PLATFORM=macos-arm64         # or macos-x64, linux-x64
curl -LO "https://github.com/ai-sdlc-framework/ai-sdlc/releases/download/desktop-app-v$VERSION/ai-sdlc-service_${VERSION}_$PLATFORM.tar.gz"
tar -xzf "ai-sdlc-service_${VERSION}_$PLATFORM.tar.gz"
"./ai-sdlc-service_${VERSION}_$PLATFORM/ai-sdlc-service" install
```

`install` copies the service to `~/.local/share/ai-sdlc/service/<version>`, so the download can be deleted, starts it as a job (launchd on macOS, a systemd user unit on Linux) and registers the project when it has a `.ai-sdlc/` folder. Check it with `ai-sdlc-service status` (`job: installed`, `service: answering`); `ai-sdlc-service remove` removes the job. On Linux the service starts at each login and needs no root; `remove` stops it and deletes the unit. Without a systemd user manager `install` installs nothing and prints the command to run under your own supervisor.

On Windows, in PowerShell, **inside the project you want to see**:

```powershell
$v = "<version>"              # the number of this release
curl.exe -LO "https://github.com/ai-sdlc-framework/ai-sdlc/releases/download/desktop-app-v$v/ai-sdlc-service_${v}_windows-x64.zip"
tar -xf "ai-sdlc-service_${v}_windows-x64.zip"
& ".\ai-sdlc-service_${v}_windows-x64\ai-sdlc-service.cmd" install
```

`install` copies the service to `%USERPROFILE%\.local\share\ai-sdlc\service\<version>` and registers a scheduled task for your account: it starts at login, shows no window, starts again after a crash and needs no administrator rights. The project is registered when `git` is on the path; else add it in the app. The app's terminal and "open in" buttons are not available on Windows.

### macOS (`.dmg`: `aarch64` for Apple Silicon, `x64` for Intel)

1. Open the `.dmg` and drag AI-SDLC to Applications, then open it. macOS blocks it.
2. Open System Settings, then Privacy & Security, scroll to Security, click Open Anyway next to the AI-SDLC message, enter your password and click Open. The button is available for about an hour after the failed attempt. ([Apple: Open a Mac app from an unidentified developer](https://support.apple.com/guide/mac-help/mh40616/mac))
3. Alternative from a terminal: `xattr -dr com.apple.quarantine /Applications/AI-SDLC.app`, which removes the quarantine flag the browser set.

### Windows (`.exe` installer)

1. Run the installer. Windows shows "Windows protected your PC". Select More info, then Run anyway. ([Microsoft: SmartScreen and app reputation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation))

### Linux (`.AppImage` or `.deb`)

1. AppImage: `chmod +x AI-SDLC_*.AppImage`, then `./AI-SDLC_*.AppImage`. ([AppImage quickstart](https://docs.appimage.org/introduction/quickstart.html))
2. Debian and Ubuntu: `sudo apt install ./AI-SDLC_*.deb`.
