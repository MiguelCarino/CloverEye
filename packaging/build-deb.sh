#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
#
# Build the CloverEye .deb (amd64, or arm64) for Ubuntu 22.04 and newer and Debian 12
# and newer, inside an Ubuntu 22.04 container, so it links against the oldest
# glibc and WebKitGTK 4.1 it supports. Unlike the AppImage it bundles nothing:
# it depends on the system's own WebKitGTK, GTK 3 and GStreamer (apt pulls
# them in), so the source of those is the distribution's.
#
# Usage: packaging/build-deb.sh [--here] [out-dir]
#   out-dir defaults to $XDG_CACHE_HOME/clovereye/packaging (never the repo).
#   --here runs the container's steps right here, in an Ubuntu 22.04 that is
#   already a throwaway container (the release workflow's job, as root): it
#   installs packages with apt, so never on a computer of your own.
#
# Output: clovereye_<version>_<arch>.deb (amd64, arm64)
#
# PLATFORM picks the container's architecture, and so the package's:
# linux/amd64 (the default) or linux/arm64 (native on an Apple silicon Mac;
# needs qemu-user-static on an x86_64 Linux host).
#
# Needs podman. Shares the AppImage build's cached Rust toolchain and Tauri
# CLI (podman volumes clovereye-appimage-cargo and clovereye-appimage-rustup;
# for arm64, the same names ending in -arm64, since the binaries differ).
set -euo pipefail

here=0
if [ "${1:-}" = --here ]; then here=1; shift; fi
repo=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-${XDG_CACHE_HOME:-$HOME/.cache}/clovereye/packaging}
mkdir -p "$out"
out=$(cd "$out" && pwd)
version=$(sed -n 's/^version = "\(.*\)"/\1/p' "$repo/src-tauri/Cargo.toml" | head -1)
platform=${PLATFORM:-linux/amd64}
case $platform in
  linux/amd64) vol= ;;
  linux/arm64) vol=-arm64 ;;
  *) echo "PLATFORM must be linux/amd64 or linux/arm64" >&2; exit 1 ;;
esac

steps() {   # the container's steps (stdin): here, or in a new Ubuntu 22.04 container
  if [ "$here" = 1 ]; then
    grep -qx 'VERSION_ID="22.04"' /etc/os-release && grep -qx 'ID=ubuntu' /etc/os-release && [ "$(id -u)" = 0 ] \
      || { echo "--here runs only as root in an Ubuntu 22.04 container" >&2; exit 1; }
    SRC=$repo OUT=$out VERSION=$version exec bash -s
  fi
  command -v podman >/dev/null || { echo "podman is not installed" >&2; exit 1; }
  exec podman run --rm -i --security-opt label=disable --platform "$platform" \
      -v "$repo:/src:ro" -v "$out:/out" \
      -v "clovereye-appimage-cargo$vol:/root/.cargo" -v "clovereye-appimage-rustup$vol:/root/.rustup" \
      -e JOBS -e VERSION="$version" -e SRC=/src -e OUT=/out \
      docker.io/library/ubuntu:22.04 bash -s
}

steps <<'EOF'
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive PATH=/root/.cargo/bin:$PATH
apt-get update -qq >/dev/null
apt-get install -y -qq --no-install-recommends \
    ca-certificates curl file build-essential pkg-config xdg-utils dpkg-dev \
    libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libssl-dev \
    </dev/null >/tmp/apt.log 2>&1 || { cat /tmp/apt.log >&2; exit 1; }
if ! command -v cargo >/dev/null; then
  curl -sSf https://sh.rustup.rs | sh -s -- -y -q --profile minimal --default-toolchain stable
fi
command -v cargo-tauri >/dev/null || cargo install -q tauri-cli --version '^2' --locked
build=$(mktemp -d)
(cd "$SRC" && tar --exclude=./target --exclude=./src-tauri/target --exclude=./.git -cf - .) | tar -C "$build" -xf -
cd "$build/src-tauri"
CARGO_BUILD_JOBS=${JOBS:-4} cargo tauri build --bundles deb -- --locked
deb=$OUT/clovereye_${VERSION}_$(dpkg --print-architecture).deb
cp target/release/bundle/deb/*.deb "$deb"
# A testing build (0.1.5+testing.20261204.38) is 0.1.5~testing… inside the package: dpkg sorts "+" after
# 0.1.5 itself, "~" before it, so apt still upgrades to the release. The file keeps "+".
case $VERSION in
  *+*)
    pkg=$(mktemp -d)
    dpkg-deb -R "$deb" "$pkg"
    sed -i "s/^Version: .*/Version: $(printf '%s' "$VERSION" | tr '+' '~')/" "$pkg/DEBIAN/control"
    dpkg-deb -b --root-owner-group "$pkg" "$deb" >/dev/null
    rm -rf "$pkg" ;;
esac
echo "--- control"
dpkg-deb -f "$deb"
echo "--- files"
dpkg-deb -c "$deb" | awk '{print $6}'
echo "$deb ($(du -h "$deb" | cut -f1))"
EOF
