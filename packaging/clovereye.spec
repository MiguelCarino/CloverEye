# SPDX-License-Identifier: AGPL-3.0-only
#
# Binary RPM for the CloverEye desktop shell. packaging/build-rpm.sh compiles
# the app with cargo first (the same release build as `cargo tauri build`) and
# hands its output to this spec as the source directory; rpmbuild only installs
# files. Run it on (or in a container of) the Fedora release the RPM is for.

Name:           clovereye
Version:        %{ce_version}
Release:        1%{?dist}
Summary:        Unofficial desktop client for 4chan
License:        AGPL-3.0-only AND OFL-1.1
URL:            https://github.com/MiguelCarino/CloverEye
ExclusiveArch:  x86_64 aarch64

# The ELF dependency scan adds webkit2gtk4.1 and gtk3.
Requires:       hicolor-icon-theme
# Clip needs an ffmpeg with libvpx, SVT-AV1, Opus and libass (Fedora's
# ffmpeg-free or RPM Fusion's ffmpeg, either provides the file); the app checks it
# at run time and still reads boards without it.
Recommends:     /usr/bin/ffmpeg
# Video: WebM (VP8, VP9) needs -good and AV1 -bad-free, which WebKitGTK
# already pulls in; MP4 (H.264) needs OpenH264 (fedora-cisco-openh264 repo).
Recommends:     gstreamer1-plugin-openh264

%global debug_package %{nil}
%global __strip /bin/true

%description
CloverEye reads boards and threads in a three-pane layout, watches threads
and fits videos to a board's limits. It is not affiliated with or endorsed
by 4chan; the site's rules apply to everything read and posted through it.

%prep

%build

%install
install -Dm0755 %{_sourcedir}/clovereye %{buildroot}%{_bindir}/clovereye
install -Dm0644 %{_sourcedir}/clovereye.desktop %{buildroot}%{_datadir}/applications/clovereye.desktop
for s in 32 64 128 256 512; do
  install -Dm0644 %{_sourcedir}/icon-$s.png %{buildroot}%{_datadir}/icons/hicolor/${s}x${s}/apps/clovereye.png
done
install -Dm0644 %{_sourcedir}/LICENSE %{buildroot}%{_licensedir}/%{name}/LICENSE
install -Dm0644 %{_sourcedir}/Inter-OFL.txt %{buildroot}%{_licensedir}/%{name}/Inter-OFL.txt
install -Dm0644 %{_sourcedir}/NotoSansMono-OFL.txt %{buildroot}%{_licensedir}/%{name}/NotoSansMono-OFL.txt
install -Dm0644 %{_sourcedir}/README.md %{buildroot}%{_docdir}/%{name}/README.md

%files
%license %{_licensedir}/%{name}/LICENSE
%license %{_licensedir}/%{name}/Inter-OFL.txt
%license %{_licensedir}/%{name}/NotoSansMono-OFL.txt
%doc %{_docdir}/%{name}/README.md
%{_bindir}/clovereye
%{_datadir}/applications/clovereye.desktop
%{_datadir}/icons/hicolor/*/apps/clovereye.png

%changelog
* Sun Dec 20 2026 MiguelCarino <miguel.carino1994@outlook.com> - 0.1.6-1
- Gallery slideshow: Play/Pause (Space or P), seconds per file (- and +),
  and a toggle on each thumbnail (or X) to leave a file out.
- Draft replies (opt-in): the local assistant writes a reply to the post
  quoted into the comment box; nothing is posted until you post it.
- Ctrl+F filters the thread shown; tabs take their board's colour and a
  view already open is never opened twice; a bell on catalog cards watches.
- Opening a thread with Ctrl held watches it; Alt+1-9 pick a tab;
  double-clicking the title bar maximizes.
- Assistant setup can start the model server itself and suggests small
  models for the graphics memory there is.
- A Green theme; Update and Refresh in the theme's accent; Language has
  its own section in Settings and a choice on setup's first step.
- Scripts labelled for GNU LibreJS.

* Mon Dec 07 2026 MiguelCarino <miguel.carino1994@outlook.com> - 0.1.5-1
- Notify filters: alerts in the sidebar and desktop notifications when a
  new thread or post matches, on up to 10 boards or in one thread.
- A thread's Links panel lists every address posted in it; Summarise asks
  the local assistant for a summary of the thread.
- The assistant looks for llama.cpp's server first; in router mode it shows
  what is in memory and can unload it. Ollama, LM Studio and Jan still work.
- All favourites: one grid merging every favourite board's catalog.
- YouTube embeds play in a native player view; green and pink video fixed;
  videos that can't play say so.
- Detailed logs for every feature (Settings > Diagnostics); pastas grid.
- Tabs in each pane: Ctrl+click or middle-click opens a background tab;
  Ctrl+T, Ctrl+W, Ctrl+Shift+T, Ctrl+Tab and Ctrl+1-9.
- Threads can show their posts in columns that scroll sideways (L).
- R replies to the thread or starts a thread on the board.
- Pre-written posts on right-click of Reply or New thread: search, pin, own.
- A clover Update button that animates on a manual update; delete
  confirmations take the arrow keys.
- Much less redrawing: idle CPU on a big thread from 57% to about 2%.
- Fixes: settings, drafts and the library merge across windows; a reply
  cannot be posted twice from two windows; spoilers cover links and code.

* Mon Nov 16 2026 MiguelCarino <miguel.carino1994@outlook.com> - 0.1.4-1
- Library: files saved from threads keep their board, thread and post; tags,
  collections, look-alike finder, folder import with rescan, opt-in tags from
  a local AI model, and "From library" in the reply form.
- Tags beside the catalog search: show or hide what they find (words or
  flags), on one board or every active board, with a Stats tab.
- Filters: Discard action, flag (with a picker), capcode, file type, 4chan
  Pass year and /f/ category; a hidden post can delete what hid it.
- Reply form: written replies stay as a pile of pills until posted or
  deleted, files included; Later section; animations. Resizable sidebar,
  closing animation.

* Wed Nov 11 2026 MiguelCarino <miguel.carino1994@outlook.com> - 0.1.3-1
- Test build: when the site's abuse check (spur.us) refuses, New captcha waits
  a minute instead of retrying at once; the captcha page is no longer reloaded
  hidden on that error. On WebKitGTK older than 2.54.1, WebKit's DMA-BUF
  renderer is off, avoiding an upstream crash as the app closes. With
  libsoup older than 3.8, WebKit loads over HTTP/1.1: those versions fail
  spur.us's HTTP/2 answer and the captcha asked to unblock it. A helper
  page that keeps crashing is closed instead of reloaded without end.
  Settings > Diagnostics saves a report to attach to bug reports. Ask (off
  by default): a model server on this computer answers questions about the
  threads and catalogs loaded, citing the posts; Unload (and switching it
  off) frees an Ollama model's memory. Show log reads the report in place.

* Wed Nov 11 2026 MiguelCarino <miguel.carino1994@outlook.com> - 0.1.2-1
- Test build: filters, hiding with stubs, inline quotes and previews, poster IDs,
  unread line, thread stats, image search, archive links, links and embeds,
  display options, saved threads offline, board and personal stats.

* Fri Nov 06 2026 MiguelCarino <miguel.carino1994@outlook.com> - 0.1.1-1
- Test build: captcha retries on the captcha page when the frame's abuse check fails.

* Wed Nov 04 2026 MiguelCarino <miguel.carino1994@outlook.com> - 0.1.0-1
- First test build: C0 setup wizard and shell, Fedora 44 and 45.
