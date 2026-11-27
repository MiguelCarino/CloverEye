#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
#
# Stamps a build's version into this checkout, for the testing builds of .forgejo/workflows/release.yml
# (0.1.5+testing.20261127.12): src-tauri/Cargo.toml (what packaging/build-*.sh name the files from, and the
# binary's CARGO_PKG_VERSION), its entry in src-tauri/Cargo.lock (so `cargo ... --locked` still agrees) and
# src-tauri/tauri.conf.json (what the app shows and Tauri's bundlers write). Never commit the result: git
# keeps the released version, and a v* tag must equal it.
#
#   python3 packaging/set-version.py 0.1.5+testing.20261127.12
import pathlib
import re
import sys

if len(sys.argv) != 2 or not re.fullmatch(r"\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?", sys.argv[1]):
    sys.exit("usage: packaging/set-version.py MAJOR.MINOR.PATCH[-pre][+build]")
version = sys.argv[1]
src = pathlib.Path(__file__).resolve().parent.parent / "src-tauri"


def stamp(name, pattern, flags=0):
    path = src / name
    text, n = re.subn(pattern, lambda m: m.group(1) + version + m.group(2), path.read_text(), count=1, flags=flags)
    if n != 1:
        sys.exit(f"set-version: no version found in {path}")
    path.write_text(text)
    print(f"set-version: {path} is now {version}")


stamp("Cargo.toml", r'^(version = ")[^"]*(")', re.M)                          # [package]'s, the first
stamp("Cargo.lock", r'(\[\[package\]\]\nname = "clovereye"\nversion = ")[^"]*(")')
stamp("tauri.conf.json", r'^(  "version": ")[^"]*(")', re.M)
