#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
#
# Cross-build the CloverEye Windows installers on Linux: NSIS setup .exe for
# x64 and ARM64, made with cargo-xwin (clang-cl and lld-link against
# Microsoft's CRT and Windows SDK). The Forgejo "windows" workflow runs this
# on its Linux runner. There is no MSI (WiX runs only on Windows) and
# nothing runs on Windows here: the GitHub workflow on a Windows runner
# (.github/workflows/windows.yml) builds the MSI and runs the tests there.
#
# cargo-xwin downloads Microsoft's CRT and Windows SDK headers and libraries
# (through xwin); they come under Microsoft's licence terms.
#
# Usage: packaging/build-windows.sh [out-dir] [x64|arm64 ...]
#   out-dir defaults to $XDG_CACHE_HOME/clovereye/packaging (never the repo);
#   with no architecture named it builds both.
#
# Output: CloverEye-<version>-<arch>-setup.exe and SHA256SUMS-windows
#
# On Debian 13 or Ubuntu 24.04 and newer (apt-get present, as in the CI job's
# container; older ones ship an NSIS before 3.09, which lacks the
# Win\RestartManager.nsh Tauri's installer script needs) it builds the
# checkout in place, installing what it needs with apt (sudo when not root).
# Elsewhere it runs itself in a debian:trixie container with podman, on a
# copy of the repo, keeping Rust, the tools and the Microsoft files in podman
# volumes (clovereye-win-cargo, clovereye-win-rustup, clovereye-win-xwin).
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-${XDG_CACHE_HOME:-$HOME/.cache}/clovereye/packaging}
[ $# -gt 0 ] && shift
arches=${*:-x64 arm64}
mkdir -p "$out"
out=$(cd "$out" && pwd)

if [ -z "${CLOVEREYE_WIN_INSIDE:-}" ] && ! command -v apt-get >/dev/null; then
  command -v podman >/dev/null || { echo "needs apt-get (Debian/Ubuntu) or podman" >&2; exit 1; }
  # shellcheck disable=SC2086
  exec podman run --rm -i --security-opt label=disable \
      -v "$repo:/src:ro" -v "$out:/out" \
      -v clovereye-win-cargo:/root/.cargo -v clovereye-win-rustup:/root/.rustup \
      -v clovereye-win-xwin:/root/.cache/cargo-xwin \
      -e JOBS -e CLOVEREYE_WIN_INSIDE=copy \
      docker.io/library/debian:trixie bash /src/packaging/build-windows.sh /out $arches
fi

sudo=
[ "$(id -u)" = 0 ] || sudo=sudo
export DEBIAN_FRONTEND=noninteractive
$sudo apt-get update -qq >/dev/null
$sudo apt-get install -y -qq --no-install-recommends \
    ca-certificates curl git build-essential clang lld llvm nsis \
    </dev/null >/tmp/apt-windows.log 2>&1 || { cat /tmp/apt-windows.log >&2; exit 1; }

export PATH=$HOME/.cargo/bin:$PATH
if ! command -v rustup >/dev/null; then
  curl -sSf https://sh.rustup.rs | sh -s -- -y -q --profile minimal --default-toolchain stable
fi
rustup -q toolchain install stable --profile minimal
rustup -q default stable
for a in $arches; do
  case $a in
    x64) rustup -q target add x86_64-pc-windows-msvc ;;
    arm64) rustup -q target add aarch64-pc-windows-msvc ;;
    *) echo "unknown architecture: $a (x64 or arm64)" >&2; exit 1 ;;
  esac
done
command -v cargo-xwin >/dev/null || cargo install -q cargo-xwin --locked
command -v cargo-tauri >/dev/null || cargo install -q tauri-cli --version '^2' --locked
rustc --version; cargo xwin --version; makensis -VERSION; echo
nsis=$(makensis -VERSION | tr -d v)
[ "$(printf '%s\n' 3.09 "$nsis" | sort -V | head -1)" = 3.09 ] ||
  { echo "NSIS $nsis is too old: Tauri's installer needs 3.09 or newer (Debian 13, Ubuntu 24.04)" >&2; exit 1; }

src=$repo
if [ "${CLOVEREYE_WIN_INSIDE:-}" = copy ]; then
  src=/build
  rm -rf "$src" && mkdir -p "$src"
  (cd "$repo" && tar --exclude=./target --exclude=./src-tauri/target --exclude=./.git -cf - .) | tar -C "$src" -xf -
fi
version=$(sed -n 's/^version = "\(.*\)"/\1/p' "$src/src-tauri/Cargo.toml" | head -1)

cd "$src/src-tauri"
made=()
for a in $arches; do
  # ARM64: ring compiles its C with plain clang there, which cannot read the
  # clang-cl flags (/imsvc) cargo-xwin gives by default; its clang mode
  # passes flags plain clang understands.
  case $a in
    x64) target=x86_64-pc-windows-msvc compiler=clang-cl ;;
    arm64) target=aarch64-pc-windows-msvc compiler=clang ;;
  esac
  echo "=== $a ($target, $compiler)"
  XWIN_CROSS_COMPILER=$compiler CARGO_BUILD_JOBS=${JOBS:-4} cargo tauri build --runner cargo-xwin --target "$target" --bundles nsis -- --locked
  b=$src/target/$target/release/bundle/nsis
  [ -d "$b" ] || b=$src/src-tauri/target/$target/release/bundle/nsis
  f=CloverEye-$version-$a-setup.exe
  cp "$b"/*.exe "$out/$f"
  made+=("$f")
done
cd "$out"
sha256sum "${made[@]}" > SHA256SUMS-windows
cat SHA256SUMS-windows
ls -l "${made[@]}"
