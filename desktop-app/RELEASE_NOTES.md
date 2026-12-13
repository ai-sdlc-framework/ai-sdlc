<!-- desktop-install-notes -->

## Install the unsigned desktop app

These builds are **unsigned** (macOS builds carry an ad-hoc signature only and are not notarized). Your operating system warns on first run; the steps below accept that warning for this app. Verify the download against `SHA256SUMS.txt` first (`shasum -a 256 -c SHA256SUMS.txt --ignore-missing` on macOS or Linux; `Get-FileHash <file>` on Windows).

**Prerequisite: the control service.** The app connects to the local control service and shows nothing without it. Install it with `cli-hierarchy service install`. Without a repository checkout that works once `@ai-sdlc/control-service` and `@ai-sdlc/control-contract` are on npm (AISDLC-1574); until then the service installs only from a checkout.

### macOS (`.dmg`: `aarch64` for Apple Silicon, `x64` for Intel)

1. Open the `.dmg` and drag AI-SDLC to Applications, then open it. macOS blocks it.
2. Open System Settings, then Privacy & Security, scroll to Security, click Open Anyway next to the AI-SDLC message, enter your password and click Open. The button is available for about an hour after the failed attempt. ([Apple: Open a Mac app from an unidentified developer](https://support.apple.com/guide/mac-help/mh40616/mac))
3. Alternative from a terminal: `xattr -dr com.apple.quarantine /Applications/AI-SDLC.app`, which removes the quarantine flag the browser set.

### Windows (`.exe` installer)

1. Run the installer. Windows shows "Windows protected your PC". Select More info, then Run anyway. ([Microsoft: SmartScreen and app reputation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation))

### Linux (`.AppImage` or `.deb`)

1. AppImage: `chmod +x AI-SDLC_*.AppImage`, then `./AI-SDLC_*.AppImage`. ([AppImage quickstart](https://docs.appimage.org/introduction/quickstart.html))
2. Debian and Ubuntu: `sudo apt install ./AI-SDLC_*.deb`.
