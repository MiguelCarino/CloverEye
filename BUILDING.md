# Building CloverEye

A release carries the Windows NSIS installers (x64, ARM64), the macOS disk images (Apple silicon,
Intel), the x64 MSI, and the Linux packages (RPMs, `.deb`, AppImage). `.forgejo/workflows/release.yml`
builds the NSIS installers on the Beelink and both dmgs on the Mac when a `v*` tag is pushed to
Forgejo, and attaches them to the Forgejo release. GitHub's `windows.yml` builds the x64 MSI when the
published tag reaches GitHub. The Linux packages and the release's `SHA256SUMS` are built by hand: their
scripts start podman containers, which the Beelink's unprivileged job containers cannot.

## Release files

| Platform | Architecture | Files | Built on | Job |
|---|---|---|---|---|
| Windows | x86-64 | `CloverEye-<v>-x64-setup.exe` | Beelink (`docker`, node:22-trixie, cross-built with cargo-xwin) | `windows` |
| Windows | Arm64 | `CloverEye-<v>-arm64-setup.exe` | Beelink (`docker`, node:22-trixie, cross-built with cargo-xwin) | `windows` |
| macOS | Arm64 | `CloverEye-<v>-aarch64.dmg` | Mac (`macos`, Rust stable from rustup, Tauri CLI 2) | `macos` |
| macOS | x86-64 | `CloverEye-<v>-x86_64.dmg` | Mac (`macos`, cross-built with rustup's x86_64-apple-darwin target) | `macos` |
| Windows | x86-64 | `CloverEye-<v>-x64.msi` | GitHub (`windows-latest`, Rust stable MSVC, WiX) | `windows.yml` on GitHub |
| Linux | x86-64 | `clovereye-<v>-1.fc<N>.x86_64.rpm`, `clovereye_<v>_amd64.deb`, `CloverEye-<v>-x86_64.AppImage`, `CloverEye-<v>-appimage-sources.tar` | By hand (`packaging/build-rpm.sh` or `build-in-container.sh <N>`, `build-deb.sh`, `build-appimage.sh`; podman, fedora:<N> and ubuntu:22.04 containers) | — |
| Linux | Arm64 | `clovereye-<v>-1.fc<N>.aarch64.rpm`, `clovereye_<v>_arm64.deb` | By hand (`PLATFORM=linux/arm64` `packaging/build-in-container.sh <N>`, `build-deb.sh`; podman) | — |

The Linux files are built by hand and attached to the Forgejo release before publishing (release.yml:
"build them by hand as the README says and attach them to this release"); `<N>` is 44 or 45. The
release's `SHA256SUMS` over every file is also written by hand (`shasum -a 256`, README "5. Publish"):
no workflow makes it.

`packaging/build-windows.sh` also writes `SHA256SUMS-windows`, but the `windows` job does not attach it.

## Release a version

The tag must be the version in `src-tauri/Cargo.toml` (`v0.1.6`, or `v0.1.6-rc1` for a pre-release of
it): both release jobs check this and fail otherwise, and the scripts name the files from Cargo.toml.
The version lives in five places (README, "1. Set the version"): `src-tauri/Cargo.toml` (then
`cargo update -p clovereye --manifest-path src-tauri/Cargo.toml`), `src-tauri/tauri.conf.json`,
`ui/js/version.js`, `tests/e2e/setup-flow.mjs`, and a `%changelog` entry in `packaging/clovereye.spec`.
Commit them before tagging.

```sh
git tag vX.Y.Z && git push origin vX.Y.Z     # on Forgejo: starts release.yml
git/ci run CloverEye release.yml tag=vX.Y.Z  # rebuild an existing tag's release (git/ci is in carino/beelink)
git/ci runs CloverEye                        # the last runs, with links
```

release.yml takes the tag through `workflow_dispatch` (input `tag`, required, an existing tag) and
builds from that tag. The `macos` job waits while the Mac's runner is offline; the Windows files are
attached already.

Nothing reaches GitHub until `publish` is run by hand (Forgejo → Actions → publish → Run workflow on the
default branch, `release` = the tag): it pushes the tag, then makes or updates the GitHub release from
the Forgejo one, with its name, notes, pre-release flag and every attached file. The tag reaching GitHub
starts `.github/workflows/windows.yml` on `windows-latest`: it runs
`cargo test --release --manifest-path src-tauri/Cargo.toml`, builds the MSI, and adds
`CloverEye-<v>-x64.msi` to the GitHub release (creating it if publish has not yet; `--prerelease` when
the tag has a hyphen, `--latest` otherwise; `--clobber` on a re-run). Run by hand on GitHub, the MSI is
only the run's artifact. The MSI is therefore only on GitHub, not on the Forgejo release, and the
hand-made `SHA256SUMS` cannot cover it unless it is written after the MSI exists.

## Build by hand

Builds for others come from Forgejo's runners only. The commands below are for testing a change on your
own computer, and for the Linux packages, which no runner builds. Prerequisites per platform are in the
README ("Dependencies per platform"): Rust (Fedora's 1.99 is what was used; the workspace floor is
1.77), Node 22, the Tauri CLI (`cargo install tauri-cli --version '^2' --locked`). The Linux and
Windows scripts write to `~/.cache/clovereye/packaging` (or the folder given as their argument), never
into the repository.

### Linux (x86-64)

Needs podman, except `build-rpm.sh`, which needs the README's WebKitGTK 4.1, GTK 3, libsoup 3 and
librsvg development packages and `rpm-build`.

```sh
packaging/build-rpm.sh                 # RPM for the Fedora release you are on
packaging/build-in-container.sh 44     # RPM for another release, in registry.fedoraproject.org/fedora:44
packaging/build-deb.sh                 # .deb (amd64), in docker.io/library/ubuntu:22.04
packaging/build-appimage.sh            # AppImage + its sources tar, in docker.io/library/ubuntu:22.04
```

The containers copy the working tree in, uncommitted edits included: build from a clean checkout of the
release commit. `build-appimage.sh --no-sources` skips the sources tar, never for a release.
`UBUNTU_MIRROR=http://us.archive.ubuntu.com` points the AppImage build at another Canonical mirror.

### Linux (Arm64)

`PLATFORM` picks the container's architecture (native on an Apple silicon Mac; needs qemu-user-static on
an x86-64 Linux host). The AppImage is x86-64 only.

```sh
PLATFORM=linux/arm64 packaging/build-in-container.sh 44   # aarch64 RPM
PLATFORM=linux/arm64 packaging/build-deb.sh               # arm64 .deb
```

### Windows

The NSIS installers, cross-built on Linux, as the `windows` job does:

```sh
packaging/build-windows.sh out x64 arm64
```

On Debian 13 or Ubuntu 24.04 and newer it builds in place and installs clang, lld, llvm and NSIS with
apt (sudo when not root; NSIS 3.09 or newer is required). Anywhere else it runs itself in a
`docker.io/library/debian:trixie` container with podman, keeping Rust, the tools and Microsoft's CRT and
Windows SDK files in the podman volumes `clovereye-win-cargo`, `clovereye-win-rustup`,
`clovereye-win-xwin`. It installs Rust stable from rustup, `cargo-xwin` and the Tauri CLI 2 if missing.
Output: `CloverEye-<v>-x64-setup.exe`, `CloverEye-<v>-arm64-setup.exe`, `SHA256SUMS-windows`.

The MSI needs Windows (WiX): with Rust (MSVC) and the Tauri CLI, `cd src-tauri` and
`cargo tauri build --bundles nsis,msi`; the installers land in `src-tauri/target/release/bundle/nsis/`
and `bundle/msi/`, to be renamed as in the table.

### macOS

On an Apple silicon Mac with the Command Line Tools (`xcode-select --install`), Rust from rustup with the
`aarch64-apple-darwin` and `x86_64-apple-darwin` targets, and the Tauri CLI 2. Not Homebrew's `rust`: it
has no standard library for `x86_64-apple-darwin`. As the `macos` job does, from the repository root:

```sh
mkdir -p out
for t in aarch64-apple-darwin x86_64-apple-darwin; do
  (cd src-tauri && CI=true cargo tauri build --target "$t" --bundles app,dmg -- --locked)
  b=target/$t/release/bundle; [ -d "$b" ] || b=src-tauri/$b
  cp "$b"/dmg/*.dmg "out/CloverEye-<v>-${t%%-*}.dmg"
done
```

`CI=true` makes Tauri's dmg script skip its Finder window layout, which needs a logged-in Finder.
`lipo -archs` on `CloverEye.app/Contents/MacOS/clovereye` prints `arm64` or `x86_64`. Both dmgs need
macOS 10.13 or later.

## Notes

- Unsigned: the Windows installers and the MSI are not code-signed; the Mac app is signed ad hoc by Tauri
  and not notarised (first launch: right-click → Open). `codesign --verify` reports "code has no
  resources but signature indicates they must be present" for this ad-hoc signature.
- The `macos` job keeps rustup and the Tauri CLI in `~/Library/Caches/carino-ci` on the Mac, made on the
  first run and reused.
- The Windows jobs use node:22-trixie because Debian 13's NSIS (3.09+) has the `Win\RestartManager.nsh`
  Tauri's installer script needs. For ARM64, `ring` compiles its C with plain clang, so the script sets
  `XWIN_CROSS_COMPILER=clang` there (clang-cl for x64).
- `.forgejo/workflows/windows.yml` runs the same NSIS cross-build on every push to main that touches the
  Rust code or the build (and by hand), keeping the installers as that run's artifact, not a release.
  `.forgejo/workflows/ci.yml` runs `node --test tests/*.test.mjs` and the two `cargo test --locked`
  suites on every branch.
- The README's "5. Publish" section still describes uploading with `gh release create`/`upload`
  directly to GitHub; on Forgejo the hand-built files go onto the Forgejo release and `publish` copies
  them. unknown: who writes the final `SHA256SUMS` now that the MSI only exists on GitHub.
- Only on GitHub: the MSI build and the Rust tests on Windows (`.github/workflows/windows.yml`).
