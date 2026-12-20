#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
#
# Build the CloverEye AppImage (x86_64) for Linux distributions other than
# Fedora, inside an Ubuntu 22.04 container so it runs on glibc 2.35 and newer,
# and the Corresponding Source tar that goes with it.
#
# Usage: packaging/build-appimage.sh [--here] [--no-sources] [out-dir]
#   out-dir defaults to $XDG_CACHE_HOME/clovereye/packaging (never the repo).
#   --no-sources skips the sources tar: for a quick local rebuild, never for
#   a release.
#   --here runs the container's steps right here, in an Ubuntu 22.04 that is
#   already a throwaway container (the release workflow's job, as root): it
#   upgrades and installs packages with apt, so never on a computer of your own.
#
# Output:
#   CloverEye-<version>-x86_64.AppImage
#   CloverEye-<version>-appimage-sources.tar   (several hundred MB)
#
# The AppImage bundles WebKitGTK, GTK 3, GStreamer and their dependencies
# from Ubuntu 22.04 (LGPL and other licences that require the source to be
# offered). packaging/appimage-sources.py traces every bundled file to its
# Ubuntu source package through dpkg's own file lists, and `apt-get source
# --download-only` fetches exactly those versions. The tar also carries
# CloverEye's own source as built, and the list of every bundled file with
# its package (files.tsv), so the mapping can be checked.
#
# Needs podman. The repository is mounted read-only and copied in (uncommitted
# edits included); SELinux labelling is off for the container so the host
# files keep their labels. Inside, rustup installs a stable Rust and cargo
# installs the Tauri CLI, whose AppImage bundler downloads linuxdeploy and its
# GTK and GStreamer plugins; all of that is cached in the podman volumes
# clovereye-appimage-cargo and clovereye-appimage-rustup. The AppImage bundles
# WebKitGTK and GStreamer (tauri.conf.json bundleMediaFramework), so video
# plays without the host's codecs: -good for WebM (VP8, VP9, Opus, Vorbis),
# gst-libav for MP4 (H.264, AAC). Ubuntu 22.04 has no AV1 decoder WebKit
# 2.50 can use (no dav1d plugin; libav's av1 needs hardware), so AV1 WebM
# does not play in the AppImage; the RPM and .deb play it. -bad was tried:
# WebKit 2.50 ignores its OpenH264 decoder, and it added 35 MB.
# On an Apple silicon Mac, set PLATFORM=linux/amd64 (podman machine with
# Rosetta): the AppImage is x86_64 only.
set -euo pipefail

sources=1 here=0
while :; do
  case ${1:-} in
    --no-sources) sources=0; shift ;;
    --here) here=1; shift ;;
    *) break ;;
  esac
done
repo=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-${XDG_CACHE_HOME:-$HOME/.cache}/clovereye/packaging}
mkdir -p "$out"
out=$(cd "$out" && pwd)
version=$(sed -n 's/^version = "\(.*\)"/\1/p' "$repo/src-tauri/Cargo.toml" | head -1)
commit=$(git -C "$repo" rev-parse HEAD 2>/dev/null || echo unknown)
git -C "$repo" diff --quiet HEAD 2>/dev/null || commit="$commit (with uncommitted changes)"

steps() {   # the container's steps (stdin): here, or in a new Ubuntu 22.04 container
  if [ "$here" = 1 ]; then
    grep -qx 'VERSION_ID="22.04"' /etc/os-release && grep -qx 'ID=ubuntu' /etc/os-release && [ "$(id -u)" = 0 ] \
      || { echo "--here runs only as root in an Ubuntu 22.04 container" >&2; exit 1; }
    SRC=$repo OUT=$out VERSION=$version COMMIT=$commit SOURCES=$sources exec bash -s
  fi
  command -v podman >/dev/null || { echo "podman is not installed" >&2; exit 1; }
  exec podman run --rm -i --security-opt label=disable ${PLATFORM:+--platform "$PLATFORM"} \
      -v "$repo:/src:ro" -v "$out:/out" \
      -v clovereye-appimage-cargo:/root/.cargo -v clovereye-appimage-rustup:/root/.rustup \
      -e JOBS -e VERSION="$version" -e COMMIT="$commit" -e SOURCES="$sources" -e UBUNTU_MIRROR -e SRC=/src -e OUT=/out \
      docker.io/library/ubuntu:22.04 bash -s
}

steps <<'EOF'
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive PATH=/root/.cargo/bin:$PATH APPIMAGE_EXTRACT_AND_RUN=1
# UBUNTU_MIRROR (e.g. http://us.archive.ubuntu.com) replaces archive.ubuntu.com
# when it is unreachable; Canonical's country mirrors carry the same packages.
mirror=${UBUNTU_MIRROR:-http://archive.ubuntu.com}
sed -i "s#http://archive.ubuntu.com#$mirror#g" /etc/apt/sources.list
# deb-src for `apt-get source` (the sources tar): every pocket the binaries
# can come from, including -updates and -security
cat >/etc/apt/sources.list.d/clovereye-src.list <<SRC
deb-src $mirror/ubuntu/ jammy main restricted universe multiverse
deb-src $mirror/ubuntu/ jammy-updates main restricted universe multiverse
deb-src http://security.ubuntu.com/ubuntu/ jammy-security main restricted universe multiverse
SRC
apt-get update -qq >/dev/null
# Bring the image's own packages to the archive's current versions: the
# source indexes only list those, and the AppImage should bundle them anyway.
apt-get upgrade -y -qq </dev/null >/tmp/upgrade.log 2>&1 || { cat /tmp/upgrade.log >&2; exit 1; }
apt-get install -y -qq --no-install-recommends \
    ca-certificates curl file build-essential pkg-config xdg-utils patchelf python3 \
    libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libssl-dev \
    gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-libav \
    </dev/null >/tmp/apt.log 2>&1 || { cat /tmp/apt.log >&2; exit 1; }
if ! command -v cargo >/dev/null; then
  curl -sSf https://sh.rustup.rs | sh -s -- -y -q --profile minimal --default-toolchain stable
fi
command -v cargo-tauri >/dev/null || cargo install -q tauri-cli --version '^2' --locked
# Copy the tree in, minus target/ and .git. cp, not tar: under Rosetta
# (PLATFORM=linux/amd64 on a Mac) GNU tar cannot stat the shared folder
# ("Function not implemented"), while cp -a reads it fine.
copy_tree() {   # copy_tree <from> <to>: every entry except target/ and .git
  mkdir -p "$2"
  for e in "$1"/* "$1"/.[!.]*; do
    [ -e "$e" ] || continue
    case ${e##*/} in
      target|.git) ;;
      src-tauri) copy_tree "$e" "$2/src-tauri" ;;
      *) cp -a "$e" "$2/" ;;
    esac
  done
}
build=$(mktemp -d)
copy_tree "$SRC" "$build"
# AppImages write "AI\x02" into spare ELF header bytes; Rosetta's binfmt match
# (PLATFORM=linux/amd64 on a Mac) then refuses them ("Exec format error").
# Tauri clears those bytes on linuxdeploy but not on the AppImage plugin it
# downloads, so fetch the plugin into Tauri's cache first and clear them here.
# Harmless on a native x86_64 host: the bytes only help desktop integration.
plugin=/root/.cache/tauri/linuxdeploy-plugin-appimage.AppImage
mkdir -p "${plugin%/*}"
[ -f "$plugin" ] || curl -sSLf -o "$plugin" \
  https://github.com/linuxdeploy/linuxdeploy-plugin-appimage/releases/download/continuous/linuxdeploy-plugin-appimage-x86_64.AppImage
chmod +x "$plugin"
printf '\0\0\0' | dd of="$plugin" bs=1 seek=8 count=3 conv=notrunc 2>/dev/null
cd "$build/src-tauri"
CARGO_BUILD_JOBS=${JOBS:-4} cargo tauri build --verbose --bundles appimage -- --locked 2>&1 | tee /tmp/tauri-build.log
app=$OUT/CloverEye-$VERSION-x86_64.AppImage
cp target/release/bundle/appimage/*.AppImage "$app"
chmod 0755 "$app"
echo "$app"
[ "$SOURCES" = 1 ] || exit 0

# ------------------------------------------------------- Corresponding Source
name=CloverEye-$VERSION-appimage-sources
src=/tmp/srctar/$name
mkdir -p "$src/ubuntu"
python3 "$build/packaging/appimage-sources.py" target/release/bundle/appimage/CloverEye.AppDir "$src"
mkdir "$src/clovereye"
copy_tree "$SRC" "$src/clovereye"
cp -r target/release/bundle/appimage/CloverEye.AppDir/apprun-hooks "$src/appimage-tools-apprun-hooks"
# Tauri's own prebuilt files (tauri.txt): the source at the release tag they come from. Bundlers up to
# 2.10 download the GStreamer plugin, so the tag is in the download's address in the build log; from 2.11
# the plugin is embedded in tauri-bundler, whose gst-plugin/README.md (in cargo's registry) names its tag.
# Each lookup ends in `|| true`: under pipefail a grep that finds nothing would otherwise end the script
# here without a word.
bundler=$(grep -o 'tauri-bundler/[0-9][0-9.]*' /tmp/tauri-build.log | head -1 | cut -d/ -f2 || true)
while read -r project; do
  tag=$(grep -o "github.com/tauri-apps/$project/releases/download/[^/]*/" /tmp/tauri-build.log | head -1 | cut -d/ -f6 || true)
  how="downloaded by tauri-bundler $bundler"
  if [ -z "$tag" ] && [ "$project" = tauri-gstreamer-plugin ] && [ -n "$bundler" ]; then
    readme=$(ls "${CARGO_HOME:-$HOME/.cargo}"/registry/src/*/"tauri-bundler-$bundler"/src/bundle/linux/gst-plugin/README.md 2>/dev/null | head -1 || true)
    [ -z "$readme" ] || tag=$(grep -o 'gst-plugin-tauri-v[0-9][0-9.]*' "$readme" | head -1 || true)
    how="embedded in tauri-bundler $bundler (its src/bundle/linux/gst-plugin/README.md)"
  fi
  [ -n "$tag" ] || { echo "the AppImage bundles $project, but neither the build log (no download of it) nor tauri-bundler ${bundler:-(version not in the log)}'s source says which release: see packaging/appimage-sources.py TAURI" >&2; exit 1; }
  curl -sSLf -o "$src/$project-$tag.tar.gz" "https://github.com/tauri-apps/$project/archive/refs/tags/$tag.tar.gz"
  echo "$project $tag $how" >>"$src/tauri-downloads.txt"
  echo "$project: release $tag, $how"
done <"$src/tauri.txt"
while IFS=$'\t' read -r pkg ver; do
  mkdir -p "$src/ubuntu/$pkg"
  (cd "$src/ubuntu/$pkg" && apt-get source -qq --download-only -o Acquire::Retries=5 "$pkg=$ver" >/dev/null 2>"/tmp/apt-source-$pkg.log") \
    || { echo "apt-get source $pkg=$ver failed:" >&2; cat "/tmp/apt-source-$pkg.log" >&2; exit 1; }
done <"$src/sources.tsv"
cat >"$src/README.txt" <<README
CloverEye $VERSION, AppImage for x86_64 Linux: Corresponding Source
=====================================================================

This archive is the source for everything in CloverEye-$VERSION-x86_64.AppImage.

clovereye/      CloverEye's own source as built (AGPL-3.0-only), from
                https://github.com/MiguelCarino/CloverEye commit $COMMIT.
                The Rust crates it compiles in are pinned by Cargo.lock and
                src-tauri/Cargo.lock; all are on crates.io.
ubuntu/<pkg>/   The Ubuntu 22.04 source package (.dsc, original tarball,
                Debian changes) for every library, plugin and helper the
                AppImage bundles: WebKitGTK, GTK 3, GStreamer, GLib and their
                dependencies, at exactly the versions bundled.
                Unpack one with:  dpkg-source -x ubuntu/<pkg>/*.dsc
sources.tsv     Those source packages and versions.
files.tsv       Every bundled file, the binary package that ships it and its
                source package.
unresolved.txt  Bundled files no package owns: caches generated at build time
                from the bundled files (GSettings schemas, loader caches).
tauri-gstreamer-plugin-<tag>.tar.gz
                The source (Apache-2.0 or MIT) of the GStreamer plugin
                usr/lib/gstreamer-1.0/libgsttauriasset.so, which Tauri's
                bundler puts in prebuilt (downloaded, or embedded in the
                bundler from 2.11) from
                https://github.com/tauri-apps/tauri-gstreamer-plugin at that
                release tag (tauri-downloads.txt says which and how).
appimage-tools-apprun-hooks/
                The start-up hooks written by linuxdeploy's GTK and GStreamer
                plugins (MIT), as bundled. The AppImage runtime (MIT) is
                https://github.com/AppImage/type2-runtime, and AppRun.wrapped
                is Tauri's AppRun from https://github.com/tauri-apps/binary-releases
                (tag apprun-old).

Built in docker.io/library/ubuntu:22.04 by packaging/build-appimage.sh.
README
tar -cf "$OUT/$name.tar" -C /tmp/srctar "$name"
echo "$OUT/$name.tar ($(du -h "$OUT/$name.tar" | cut -f1), $(wc -l <"$src/sources.tsv") source packages)"
EOF
