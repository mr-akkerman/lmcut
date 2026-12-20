# Desktop releases

## Versioning and publishing

The desktop version is plain SemVer. Bump it with
`npm run version:release -- <x.y.z>` and commit both package.json files and
package-lock.json together; a version edit in one package fails
`release.mjs validate`. Native crate versions are independent.

Releases are published from the maintainer's machine (§ Publishing a macOS
release). CI publishes nothing while `CI_PUBLISHES` in `release.mjs` is
`false`: its macOS build is ad-hoc signed and has no update zip, so a release
CI made would offer installed Macs an update they can never apply. electron-ci
runs only on pull requests into `main` and by hand (`workflow_dispatch`); the
mutation workflow by hand only. The rest of this section is the CI path that
returns once releases carry the Windows and Linux installers, together with a
`push` trigger on `main`.

With `CI_PUBLISHES` on, `release-plan` compares the version with published
GitHub Releases; an unpublished, higher version is a release candidate. PRs,
scheduled and manual runs never publish.
A later main push retries an unpublished version whose build failed; a
published version is never overwritten.

The packaging leg (`e2e-2`) builds NSIS (.exe) on Windows, AppImage + .deb on
Linux and an arm64 DMG on macOS, plus update manifests and blockmaps. The
`release` job waits for every E2E leg, `checks`, `rust-test` and the
determinism `compare`; it alone has `contents: write` and uses the built-in
`GITHUB_TOKEN`. Publish runs queue (never cancel), so two pushes cannot
interleave on one version. `release.mjs publish` validates all three
platforms' manifests, versions, sizes and SHA-512 hashes, creates a draft
`v<version>` at the tested commit with install steps prepended to the notes,
uploads, then publishes it as Latest. Installer artifacts are kept 5 days in
Actions; release assets are the permanent update source.

A failed upload leaves a draft, invisible to update checks; re-run the failed
job at the same commit to resume. If a draft belongs to an older commit, delete
it (and its tag, if GitHub created one) before retrying. The workflow refuses
existing tags without a matching draft and lower versions. Ship fixes as a
higher patch; never replace installers under a published version.

## Asset names

Assets carry OS and architecture, no version: `LMCut-win-x64.exe`,
`LMCut-linux-x86_64.AppImage`, `LMCut-linux-amd64.deb`,
`LMCut-mac-arm64.dmg`. So
`https://github.com/mr-akkerman/lmcut/releases/latest/download/<asset>` is a
permanent link to the current build, and `releases/download/v<version>/<asset>`
addresses one build. electron-updater finds the previous blockmap by swapping
the version in the tag segment, so differential Windows updates still work.

## macOS signing

The DMG attached to a release is signed with a Developer ID and notarized, so
Gatekeeper opens it without a prompt. The maintainer builds it on a machine
that holds the certificate: `npm run package:mac:notarized --workspace
apps/desktop`, with `LMCUT_MAC_IDENTITY` set to the certificate's full name and
`LMCUT_NOTARY_PROFILE` to a `notarytool store-credentials` keychain profile.
electron-builder signs the app with the hardened runtime, its `afterSign` hook
(`scripts/mac-notarize.mjs`) notarizes and staples it, and electron-builder
then packs the update zip, its blockmap and `latest-mac.yml` around the
stapled app. The script checks that the zip unpacks to a validly signed,
stapled app, builds the DMG around the same app, then signs, notarizes and
staples the DMG (`scripts/package-mac-notarized.mjs`). Only arm64 ships: the
runner, the ffmpeg sidecar and the from-source LGPL libraries are Apple
Silicon.

CI holds no certificate and makes an ad-hoc signed DMG (`identity: "-"`), with
no update zip. Ad-hoc rather than unsigned keeps the seal consistent after
electron-builder rewrites Electron's bundle, so Gatekeeper reports an
unidentified developer instead of "damaged": allow it once under System
Settings → Privacy & Security → Open Anyway, or run
`xattr -dr com.apple.quarantine`.

## Publishing a macOS release

Releases currently carry the notarized macOS build only, published from the
maintainer's machine before the version reaches `main`:

1. Bump the version on `dev`, commit and push.
2. `npm run package:mac:notarized --workspace apps/desktop` (above).
3. `npm run release:mac --workspace apps/desktop`. `release.mjs publish-mac`
   checks that `release/` holds the DMG, the zip, its blockmap and a
   `latest-mac.yml` naming this version and the zip's size and SHA-512. It
   unpacks the zip and checks that its app is this version, Developer ID
   signed, stapled and pointed at this repository's feed (a build made for the
   manual update check is not), and that the DMG is stapled. The working tree
   must be clean and the checked-out commit on GitHub. It creates a draft `v<version>` at
   that commit, uploads the four files, then publishes it as Latest. Installed
   copies see it only then.
4. Merge to `main`. CI's `release-plan` finds the version released.

## Auto-update

Packaged builds of the platforms in `SELF_UPDATE_PLATFORMS`
(`src/main/updates.ts`) check the public GitHub Release feed with
electron-updater; dev and E2E runs never do. Today that is macOS alone:
Windows and Linux join once releases carry their installers, since until then
every check would fail. The feed is electron-builder.yml's `publish` target,
written into the app as `app-update.yml`.

On macOS only a Developer ID build updates (`canSelfUpdateMac`): Squirrel.Mac
installs only an update whose signature satisfies the running app's designated
requirement, and an ad-hoc requirement is that build's own code hash, which no
later build matches. A copy run from the mounted DMG or a translocated path is
read-only, and an install the user cannot write (owned by an administrator)
cannot be replaced either; both are left out rather than downloading an update
they could never apply. The rest of these builds show "Automatic updates
are unavailable" and link the releases page.

Prereleases and downgrades are off. The `content-*` releases that carry
downloadable tools are never marked Latest, and the updater reads the version
from GitHub's latest release, so they are never offered as app updates. Checks run 5 s after
startup and every six hours. An available update shows as an "Update available"
row at the foot of the sidebar, on the start screen and in the editor; neither interrupts work, and
showing them only reads status. Clicking either opens the same dialog as Help
→ Check for Updates, which is the explicit check.

- `auto_install_updates_on_quit` (General settings, default on): downloads in
  the background and installs on normal exit, after the autosave flush, without
  relaunching. Off: checks only fetch metadata. Turning it off cancels a
  running background download; turning it on downloads a known update.
- "Download and install" downloads explicitly, then saves and restarts.
  "Update and restart" blocks the UI while saving, exits normally, and the
  update installs with relaunch. A failed save keeps the project open and the
  update available. A version-bound, one-use `update-resume.json`
  (`updateResume.ts`) restores the exact project or start screen without
  touching the reopen-on-launch preference.
- "Skip this version" stores `skipped_update_version`: both indicators hide it
  and background download and exit install step aside. Help → Check for
  Updates still offers it, and downloading from there clears the skip. A newer
  release is never covered by an older skip. "Later" only closes the dialog.

On macOS electron-updater downloads the zip and serves it to Squirrel.Mac from
a local server; Squirrel verifies the signature, unpacks the app and replaces
the bundle once the app exits. It cannot do that within the exit itself, so the
update is staged ahead: right after the download when it is to install
unattended, or before saving when the user chooses "Update and restart". If
Squirrel refuses the update, the restart stops before anything is saved and
the dialog says so. A staged update cannot be withdrawn: it installs at
the next exit even if the preference is turned off afterwards, so the dialog
then says it will install on quit and no longer offers to skip it. After the first update the downloaded zip is kept, and later
updates download only the blocks that changed.

Windows updates show the NSIS progress page without location or mode choices
and close on success; only update-and-restart relaunches. File replacement is
not atomic, and shortcuts keep targeting the installed exe.

## Windows AppUserModelID

Taskbar icon and grouping come from the AppUserModelID stamped onto the Start
Menu and Desktop shortcuts. The installed app's AUMID in
`src/main/appIdentity.ts` must equal electron-builder's `appId`
(`dev.lmcut.desktop`; a unit test pins them) and must stay stable across
releases. The stock installer re-stamps a shortcut only when it recreates or
renames it, so an in-place update could leave a stale identity and a blank
taskbar icon; `build/installer.nsh` re-asserts it on every install and update.
A machine already corrupted needs uninstall + reinstall.

The toast activator CLSID next to it is stable too: notifications already in
the notification center call it. The installer drops it from the Start Menu
shortcut on every update, and the app stamps it back at launch (ADR 0163).

## Manual release check

Unit tests and manifest checks do not cover the installed-app path. When the
updater changes, build two versions with `package:mac:notarized`, passing
`-c.publish.host=127.0.0.1:<port> -c.publish.protocol=http` to both. Build the
second after a temporary `npm run version:release -- <higher>` (revert it
afterwards): the packaged skill bundle must carry the app's version, so
`-c.extraMetadata.version` alone fails the pack-time check. On that port, serve the
second build's `release/` files the way GitHub does for a custom host:
`/api/v3/repos/<owner>/<repo>/releases/latest` answers `{"tag_name":
"v<higher>"}`, `/<owner>/<repo>/releases.atom` lists that tag, and
`/<owner>/<repo>/releases/download/v<higher>/<file>` serves the files. Copy the
first build's app into a writable folder and open it. Exercise check, background download and exit install, then
"Update and restart" from a fresh copy, including a network failure and retry;
confirm the project reopens and the new version reports. On Windows and Linux,
once releases carry them, install the current packages and exercise the same
path against a higher patch.
