# CloverEye

An **unofficial desktop client for 4chan**: boards and threads in a modern
three-pane layout, a thread watcher, filters, and Clip, which fits a video to
the board you are posting to.

CloverEye is not affiliated with, endorsed by or connected to 4chan. The
site's rules apply to everything read and posted through it.

Licence: [AGPL-3.0](LICENSE). Scope and phases: [docs/SCOPE.md](docs/SCOPE.md).

**Download:** [CloverEye 0.1.6](https://github.com/MiguelCarino/CloverEye/releases/tag/v0.1.6) (test build): Fedora 44/45 RPMs and a .deb for Ubuntu 22.04+ and Debian 12+ (x86_64), an AppImage for other Linux, Windows installer (x64 and ARM64) and MSI (x64), macOS (Apple silicon and Intel). Website: <https://clover.carino.systems>. This README describes main, which can be ahead of the latest release: features added since 0.1.6 come in the next one.

![Three panes: a board's catalog and two threads side by side](web/screens/split.webp)

| | |
|---|---|
| ![A board's catalog: thumbnails, titles, reply counts, search and sort](web/screens/catalog.webp) | ![A thread in the classic Yotsuba colours, with posters' flags](web/screens/classic.webp) |
| ![The reply form with the site's captcha: a choice and the object to find](web/screens/reply.webp) | ![The gallery: one file as large as the window allows, the thread's files below](web/screens/gallery.webp) |
| ![All boards: a card per board, drawn from its own colour, with its name as a watermark](web/screens/boards.webp) | ![Settings: its sections listed on the left, the Look section on the right](web/screens/settings.webp) |

<sub>Screenshots of the app showing sample posts made up for testing.</sub>

## Status: main, after 0.1.6 (reading, watching, panes, gallery, replying, diagnostics, Ask)

| Part | State |
|---|---|
| Rust fetch layer (`crates/fetch`) | Built and tested: one queue, ≥ 1 s between requests, ≥ 10 s per thread, `If-Modified-Since`/304, back-off on 429/5xx/other errors that waits out `Retry-After` in full |
| ffmpeg check (`crates/ffcheck`) | Built and tested: read-only `-version`/`-encoders`/`-filters` |
| First-time setup (`ui/`) | Runs in a browser with a mock bridge; 8 steps per SCOPE §3.1b (NSFW is only in Settings). Setup version 2 added Your stats: people who finished version 1 see only that step and Done, once |
| Design tokens (`ui/css/tokens.css`, `themes.css`) | Dark default, light, follows the system; Classic and Atrium theme variants; density; text size |
| Settings (`ui/js/settings-view.js`) | Look (theme, density, text size), Posts (display switches), Replying, Files (download folder, saved threads folder), Content (NSFW boards, 18+ confirmation, embeds), Stats (Track board activity, its boards and interval; Count my own activity; Delete my stats), Reverse image search, Archives, Filters, Setup and About; saves as you change it. While NSFW boards are off, their archive choices and saved threads are not listed |
| Desktop shell (`src-tauri/`) | Release-built and packaged (Fedora 44/45 RPMs, AppImage); runs on Fedora 45 with the live site |
| Reading (`ui/js/browse.js`, `browse-model.js`) | Board list, catalog (search, sort, refresh) and threads (backlinks, files expand in place, WebM plays inline; a video that can't play (no decoder for its format on this computer, or a file that is gone) shows its thumbnail, why, the package to install on Linux and Open in browser, in the post, the gallery and the hover preview (`ui/js/media.js`), where a video also shows its thumbnail while it loads, and each failure is a `video.failed` line in the log, updates itself every 10 s or more while open, stops on closed/archived/404) through `fetch_catalog`/`fetch_thread` and the one queue; thumbnails and files load in the webview from the image host. F5, Ctrl+R and ⌘R (with or without Shift) update the focused pane instead of reloading the window. Checked against the live /g/ catalog and a live thread on 4 November 2026 |
| Video | WebM and MP4 play inline (one at a time, volume remembered for the session) and keep playing through thread updates; checked live on /wsg/ in WebKitGTK on 5 November 2026 |
| Hover preview (`ui/js/hover.js`) | Resting the mouse on a thumbnail shows the full image, or plays the video muted, fitted inside the window; Settings → Look turns it off |
| Quote links (`ui/js/quotes.js`, `quote-model.js`) | Clicking a `>>123` quote or a backlink opens that post right below the link, indented; clicking again closes it. Copies nest to any depth, but a post never opens inside itself (the link then points at the open copy). Open copies stay open through thread updates. Ctrl/⌘-click jumps to the post instead; Settings → Look → Quote links makes jumping the default (Ctrl/⌘ then opens inline). Resting the mouse on a link, or tabbing to it, shows the post in a floating preview beside the link, never over it (Esc, scrolling or clicking hides it, and that Esc does nothing else; Settings → Look turns it off). A quote of a post the thread no longer has shows “Post not found”. Quotes of another thread's post (`>>>/g/123`, or `>>123` whose address is another thread) preview and open inline the same way: that thread is fetched through the one queue (never more often than every 10 s; kept 60 s, 40 threads at most, this session only), “Loading…” first, then the post, or “Post not found”, “This thread is gone (404).” or a failure with Try again, each with Open in archive. Jumping (Ctrl/⌘-click, or the Jump setting) opens that thread beside, scrolled to the post |
| Panes and windows | Up to five panes per window, in one to three rows (the 1/2/3 switch); a catalog card's Open beside button opens the thread in a new pane; each pane can move to a window of its own (with all its tabs), which has its own five panes. Windows share one request queue and one settings file (a change in one reaches the others). On a narrow window, tabs switch panes |
| Tabs in a pane (`ui/js/tabs-model.js`) | Each pane holds up to 20 tabs, each with its own back and forward history and scroll; a strip above the pane shows them once there are two. Ctrl/⌘+click or middle-click on a catalog card opens a background tab, with Shift a tab in front. A pane never holds the same board, thread or page twice: opening one again (a click, a Ctrl+click, the sidebar, Ctrl+Shift+T) shows the tab it already has, or with Ctrl+click flashes it where it is. A board's tabs (its catalog and its threads) carry the board's colour. Ctrl+T a new tab (the active tab's catalog, else the next of All favourites, the first board and All boards that is not a tab yet), Ctrl+W closes the tab (a pane's last tab closes the pane), Ctrl+Shift+T brings the last closed tab back where it was (a closed pane with it), Ctrl+Tab / Ctrl+Shift+Tab or Ctrl+PageDown / PageUp move between tabs, Ctrl+1…8 (⌘1…8 on a Mac, Alt+1…8 anywhere) pick one and Ctrl/⌘/Alt+9 the last. A thread opened with Ctrl/⌘ held (not a middle click) is also watched: a bell flies from the card to its row under Watched threads (to the sidebar's button when the sidebar is hidden), which lights up; with reduced motion only the row lights up. In the strip, ←/→, Home/End move, Enter shows, Delete closes; a middle-click on a tab closes it. On other keyboard layouts the letter a key types counts, and its place only when it types no Latin letter (Cyrillic). Only a pane's tab in front is drawn and polled; a background thread is fetched once for its title only when the catalog does not list it |
| Thread controls and flags | A thread's Update, Watch, Reply and Gallery stay at the top of the pane: scrolling down tucks them away, scrolling up, reaching the end, pointing at the top of the pane or tabbing to them brings them back. Update (and a catalog's Refresh) is filled with the theme's accent, the button used most, and is a clover that spins while an update asked for by hand runs (a click, F5, Ctrl+R) and pops when it ends; polling never spins it, and with reduced motion it fades in and out instead. **Ctrl+F** (⌘F) filters the thread shown: a box at the foot of the pane keeps only the posts with every word typed (any case, accents aside; in the No., name, ID, subject, comment and file name), says how many, Enter goes to the next one and Shift+Enter the one before, Esc closes it; on a catalog it selects the search box. **R** opens the reply form of the thread shown, or a new thread on the board shown (never while typing). **L**, or the toggle in the thread's bar, shows the thread's posts in columns that scroll sideways (the wheel, ←/→, Page Up/Down and Space move along them) or back in a list; Settings → Posts sets the default. Posts show the poster's flag (country flags on /int/, /bant/, /sp/ …; board flags where a board has its own), with its name on hover |
| Languages and version | English, Spanish, Portuguese (Brazil), Japanese and Russian: Settings → Language (its own section, first) and setup's Welcome step, which switches the setup itself at once (`ui/js/lang-picker.js`); “Same as the system” by default. It sets the menus, buttons and messages, dates and times, the window title and the assistant's answers. The English text is the key (`ui/i18n/<code>.json`); `ui/js/i18n.js` translates what is drawn and never what comes from the site (posts, names, titles, file names carry `translate="no"`). `node tools/i18n-strings.mjs --missing` lists strings a language lacks; `tests/i18n.test.mjs` fails on any. Settings → About shows the version (`ui/js/version.js`, kept equal to Cargo.toml) |
| Ask: the assistant (`ui/js/ai-*.js`, `src-tauri/src/ai.rs`, `src-tauri/src/ai_server.rs`) | Off by default. Settings → Assistant (and the setup step of the same name, shown once to people upgrading) finds model servers already running on this computer: llama.cpp's server first (8080; on a port you enter it is recognised as llama.cpp too), then Ollama (11434), LM Studio (1234), Jan (1337), or another OpenAI-compatible server on a port you enter. It never installs anything. Setup recommends it when a server with a chat model is running; with none, it says whether this computer can run a small model (8 GB of memory, a 2 GB graphics card, or Apple silicon) and **starts llama.cpp's server itself** (Start): it lists small models picked by the graphics card's memory, enough to sum up threads and answer simple questions (Gemma 3 1B, Llama 3.2 3B, Qwen3 4B, Gemma 3 4B; Llama 3.1 8B and Gemma 3 12B only where they fit, never recommended), recommends the smallest that does well there (a 6 GB card or more: Gemma 3 4B; 4 GB: Llama 3.2 3B; less, or the processor alone: Gemma 3 1B or Llama 3.2 3B), and runs `llama-server -hf <model> -c <context> -np 1` on 127.0.0.1 (8080, or the next free port), which downloads the model once from Hugging Face into its own cache. Only those six models can be started (`ai_server.rs` `STARTABLE`, checked against `ai-model.js` `SERVER_MODELS`). While it starts, the step shows downloading, then loading, with the time and the server's last line, and Stop; once it answers, the assistant is on with that model. A start that fails shows the server's last lines. The server stops when CloverEye quits and starts again with it while the assistant is on; Stop (or switching the assistant off) stops it and leaves it stopped. Newer llama.cpp builds also free the model's memory after 10 minutes unused (`--sleep-idle-seconds`). Without llama.cpp, the step gives the command to install it (`dnf`, `brew` or `winget`, for the computer's system), and always the `llama-server` command to run it by hand. **Local only**: requests go to 127.0.0.1 on a port, never to an address the page supplies. Ask (in the sidebar once on) answers questions about what is loaded: open threads, catalogs and saved threads, or only the thread beside it; hidden and filtered posts and hidden boards are left out, and asking makes no request to the site. CloverEye searches the posts itself (BM25, character pairs for Japanese and Chinese) and hands the best matches, each reply with its OP, to the model with the question (Less/Normal/More: about 1.8k/4.8k/12k tokens of posts, counted so Japanese and Russian text is not undercounted, with Ollama's context fixed at 4k/8k/16k tokens for each (llama.cpp's server sets its own when it starts), so the model is not reloaded between questions; answers stop at 1,024 tokens, and earlier turns are cut to about 300 tokens when sent again); a catalog's own last replies are searched too, filtered like any post. **Draft** (opt-in on its own, off by default: the Draft replies switch under the assistant, in Settings → Assistant and setup's Assistant step) puts a button on a reply's form (not a new thread's): the assistant writes a reply to the post quoted last in the comment, or the opening post, into the comment box. It reads the opening post, the posts the target quotes and a few just before it (hidden and filtered posts stay out, as for Ask), and the rest of what is in the comment besides quote lines as notes on what to say; the draft then takes the notes' place under the quote lines, as one edit, so Ctrl+Z brings them back. While it writes, the form shows it coming in with Stop, the comment is read-only and Post waits; a failure says why and leaves the comment. It answers in the post's language, briefly, never adds >>numbers or quotation marks (`ai-prompt.js` `draftMessages`, `cleanDraft`). **Nothing is posted**: the person reads it, changes it and posts it, captcha and all. **Summarise** in a thread's bar (with the assistant on) opens Ask beside the thread, or uses the Ask pane already there reading it, and summarises the whole thread: its opening post, then the posts others quote most, one from each part of the thread in turn so the end is covered as well as the start, as many as fit the Less/Normal/More size (`ai-model.js` `summaryPick`); follow-up questions work as usual. Answers stream (the pane follows them only while you are at the bottom; Stop, or closing the pane, ends them at once), cite posts as `>>No.` buttons that open the post, list the posts cited, and can be stopped. Posts are treated as material, never as instructions; the model's answer is shown as text. A conversation lasts as long as its pane. Unload (in the Ask pane and Settings → Assistant, which also shows whether the model is in memory, and with Ollama how much of it is on the graphics card) frees the model's memory with llama.cpp's server in router mode (`--models-dir`: `POST /models/unload`) and with Ollama, and switching the assistant off does too; only a model the server reports as loaded is touched. llama.cpp started with one model keeps it until it stops, and LM Studio and Jan are unloaded in their own app. AI tags in the library offer the models llama.cpp says see pictures (`input_modalities`), and others known by name |
| Diagnostics (`src-tauri/src/diag.rs`) | Settings → Diagnostics → Show log opens the report in a window to read, copy or save (an Ask error links to it too); Save diagnostics file writes it as one text file to the download folder (Copy diagnostics puts it on the clipboard) to attach to a bug report: CloverEye's version and packaging, the system, WebKitGTK's version and whether the DMA-BUF renderer is off and why, the CloverEye and WebKit switches set (values that look like paths only as “(set)”), the last WebKitWebProcess crash dumps from `coredumpctl` (Linux), this session's log and the end of the session before. The log keeps every helper line (not the debug-mode lines, which carry page text and whole addresses and go to the terminal only), how each load of the captcha and its checks ended (HTTP status or network error, addresses cut at the query) and errors the UI did not handle; it is also written to `clovereye.log` in the app's log folder (`~/.local/share/app.clovereye.desktop/logs/` on Linux), and the previous session's is kept as `clovereye.old.log`. The home folder reads as `~`. No posts, captcha answers, cookies or tokens |
| Debugging the posting helper | Run from a terminal with `CLOVEREYE_HELPER_DEBUG=1`: the helper window and every frame in it (the captcha frame, Cloudflare's, the site's abuse-check services) report what they load, what fails, their console errors and the engine's features, and every load of the captcha and its checks (spur.us, mcl.io, Cloudflare) is logged from WebKit's side with its HTTP status or network error. `CLOVEREYE_CAPTCHA_PAGE=1` opens the captcha page itself at once; `CLOVEREYE_TRY_CAPTCHA=g/123` asks for one captcha at start and `CLOVEREYE_TRY_CAPTCHA_FILE=path` saves the answer. Packaging: `packaging/build-rpm.sh`, `build-in-container.sh 44`, `build-appimage.sh`, `build-deb.sh` (Ubuntu 22.04 container, depends on the system's WebKitGTK 4.1) |
| Archive links (`ui/js/archive-model.js`) | A built-in, hand-kept list of third-party archives (desuarchive.org, archive.4plebs.org, warosu.org, arch.b4k.dev, thebarchive.com, archiveofsins.com, archive.palanq.win, archived.moe) and the boards each keeps. Dead quote links get a small button to the post on the board's archive; a quote of a thread that is gone, a thread pane that 404s and an archived thread get “Open in archive (host)”. Links open in the system browser (the desktop app may open only these hosts); nothing is fetched from an archive. Settings → Archives turns them off, or picks the archive (or Off) per board; by default the first archive that keeps the board |
| Gallery | **G** in a thread: every file, one at a time, as large as the window allows; ←/→, J/K, Home/End or the mouse wheel move, **D** saves (Settings → Files folder, else Downloads/CloverEye; the button shows the download running and landing, and saved files get a check in the strip), Esc or G closes. **Slideshow**, paused whenever the gallery opens: the Play button, **Space** or **P** plays and pauses it, moving to the next file after the seconds per file (5 by default; the bar's − and + or the **−** and **+** keys step through 1–60 s, kept in Settings); a video stays until it has played through once when it is longer; a line along the bar's foot fills while a file waits. Every file is in it at first: the toggle in a thumbnail's top right corner, or **X** for the file shown, leaves one out (faded in the strip, still opened by a click) or puts it back, and the slideshow skips the files that are off and spoilers not revealed; with every file off it stops, or does not start, and says why. Which files are on lasts while the gallery is open (`gallery-model.js` `nextSlide`) |
| Saved threads and Download all (`ui/js/offline-model.js`, `offline.js`, `src-tauri/src/offline.rs`) | A thread's Save offline writes the thread as already loaded through the queue (no extra API request) and its files and thumbnails to Settings → Files → Saved threads folder (default Downloads/CloverEye/Saved threads): `<board>-<no>-<slug>/thread.json`, `files/<tim><ext>`, `thumbs/<tim>s.jpg`, plus `index.json`. Thumbnails first, then files, one at a time and ≥ 1 s apart (enforced in Rust too), with “Saving 12/48 files…” and Cancel in the toolbar; files already there are skipped without a request, so running it again (Update saved copy) fetches only new posts' files, and posts the site has dropped stay in the copy. Five failures in a row stop the run. The rail's Saved threads (and All saved threads: title, board, date, files, size) open a copy read-only from disk: images, videos and the gallery work with no network (flags show as their code, embeds and reverse search are off, other threads' quotes are not previewed; clicking one opens that thread live beside); Delete asks first. Saved files reach the page only through the app's own `cesaved:` scheme, which serves `files/` and `thumbs/` of saved threads to CloverEye's windows only (byte ranges for videos; CSP img-src/media-src gain only that scheme), not Tauri's asset protocol, whose scope would be the whole chosen folder. Rust checks every part (board `^[a-z0-9]{1,10}$`, numbers, extension list, no links out, nothing outside the folder). Download all puts every file under its original name in the download folder through the same ≥ 1 s gate, skipping one already there at its size. Never a whole board. **Not yet checked in the desktop app** (built and unit-tested; the browser mock simulates saving) |
| Display switches (`ui/js/display-model.js`) | Settings → Posts. Timestamps: Local time (default; the post's time in the UI's language and the computer's zone, the site's text on hover), Relative (“3 min ago”, its text set again every minute without redrawing the thread; the full time on hover) or Board time (the site's own text). Reveal spoilers (off by default: a spoilered file is a blank “Spoiler” box with no hover preview until clicked, in threads and the catalog; on: the real thumbnail, and spoiler text shown with a dotted underline instead of the black bar). Hide images, work mode: each file is one line with its name, size and dimensions, clicking it shows that one file (kept through updates this session); catalog cards show “File hidden”. Expand images in threads (off by default): images, never videos or other files, open in place as the thread is drawn, lazily, fitted like the hover preview (the pane's width, the window's height less 24 px, never past the file's own size); one closed by hand stays closed this session. Gallery preloads the next and previous images (on by default; videos never; from the image host only, no API requests). Anonymize names: every name and tripcode reads Anonymous (IDs, flags and capcodes stay); filters and the post menu still use the real ones |
| Sidebar | Hide or show it from the button left of the title; remembered |
| Favourites | Star boards in All boards. With two or more, the sidebar's **All favourites** (`ui/js/browse-model.js` `mergeCatalogs`) is one catalog of every favourite you may see: each catalog is loaded as for its board (through the same queue), threads are interleaved by their latest activity (the site's `last_modified`), stickies are left out, and each card carries its board's tag. Search, sort (Newest goes by post time), filters, hiding, tag labels, Open beside and F5 work as on one board; a line names boards still loading or that failed. At most 1000 threads are drawn, with a line saying how many more there are; search finds the rest. No New thread there: it has no one board to post to |
| Thread watcher | Watch from a thread, or from a catalog card's bell (on the picture's corner: always shown once watched, on pointing otherwise); a thread watched from its card counts what the catalog showed of it as read; the rail lists watched threads with unread counts, 404 and archived marks; polled at the watch interval through the same queue (open threads update themselves). Replies to your posts are tinted and counted (thread toolbar, and a second badge in the rail). With setup's “Notify me about replies to my posts” on, new replies to your posts in a thread that updates are a desktop notification (`tauri-plugin-notification`) |
| Filters (`ui/js/filter-model.js`, `filters-view.js`) | Plain text (one text, or one per line where any or all of them must be there: Look for) or a regular expression on comment, subject, name, tripcode, poster ID, file name or file MD5; every board, some, or one thread; hide, discard, highlight or **Notify** (below). Applied to catalog threads (a line counts the hidden ones and shows them) and to posts (a hidden post leaves a one-line stub, “Hidden post No. N · why”, that shows it once when clicked; posts hidden by hand also get Unhide). Replies whose quotes are all hidden posts are hidden too, down the chain (`ui/js/hide-model.js`; Settings → Filters → “Also hide replies to hidden posts”, on by default; your own posts and quotes of the OP never count). Settings → Filters adds, edits, switches off and removes them, checks patterns as they are typed (a bad regex or one matching empty text is refused), exports JSON to copy and imports pasted JSON. Each post's … menu hides it or filters its name, tripcode, ID or file (MD5) on that board; catalog cards have a hide button (off, with “Hidden by a filter”, on a thread a filter hides; unhiding something a filter still hides says so). Hidden-by-hand posts and threads are kept in settings (1000 at most). Filters take at most about 96 KB of the settings file; past that a new one is refused (“The filter list is full”). Settings are kept under the 256 KiB the app stores: the oldest read marks go first, then the oldest hidden posts, then the oldest (You)s |
| Poster IDs and unread (`ui/js/ids-model.js`, `unread-model.js`) | On boards with poster IDs, each ID has a colour made from it (black or white text, whichever reads better; Settings → Look turns the colours off) and the number of posts it has in the thread, “ID: abcd1234 (3)”. Clicking an ID highlights that poster's posts; clicking it again, the toolbar's pill or Esc clears it. Each thread remembers the last post that was on screen (500 threads at most, kept in settings; a watched thread's unread count follows it). A “New posts” line sits above the first post after it when the thread is opened again, and moves above the new posts of an update once everything before them was read. **U** or the toolbar's First unread (off when nothing is unread) jumps to the first unread post; the window title starts with the focused thread's unread count, “(3) /g/ · title · CloverEye”. Hidden posts and your own never count. Only read while the window has the focus; other windows update their counts for it without redrawing. No tray icon yet, so no count there |
| Posting (`post_agent`, `src/post_agent.js`) | Reply, quote (a post's No.) and New thread open CloverEye's own reply form: name, options, subject, comment with the board's limit, a file (pick, drop or paste; a small preview beside its name shows what went in, an image itself, a video's first frame or the kind of file, with a short pop when it lands; location and camera data stripped from JPEG/PNG first), spoiler, checks against `boards.json` before sending, the site's captcha shown and solved in the form (laid out to fit: the steps and the question on one line, the time left beside its buttons, “Post on the site's page instead” an icon on the buttons' line, the form's checkboxes plain lines, the comment box giving up room down to 64 px before anything scrolls; the form, up to 760 px tall, still keeps clear of the panes' header buttons, so at 1280 × 800 and taller all of it shows; on a shorter window, 800 × 560 at the least, the form scrolls itself to show the whole captcha once you reach it, and keeps its place from step to step), (You)s remembered and the thread watched. The form resizes from the grip in its top-left corner (drag, or arrow keys on the grip; double-click for the default size; the size is kept), and its left edge changes the width only (drag it, or ←/→ on it; the height stays the form's own). The form minimises to its title bar (which shows a wait counting down, or what the captcha needs), and drafts are saved as they are typed, so they come back after the app is closed (the text only, not the attached file). Selecting text in a post and pressing its No. quotes it: `>>N`, then the selection as greentext (`> line`), at the caret when the form is already open. Settings → Replying → Random file names (off by default; the form has a Random name switch beside the file, for that post) sends the file as a 13-digit number plus its extension, like 4chan X; the file's own name shows greyed. A wait the site asks for counts down live (New captcha waits with it, as on the site's own form), and the next captcha comes by itself when it ends. When the site's abuse check (spur.us) turns the connection away, the form says so and New captcha waits a minute before it may ask again: asking at once only adds to what the check counts. The site's captcha and post endpoints sit behind a Cloudflare check that refuses a plain client (403), so a hidden helper window on the site's own page does what the site's form does; when the site wants its human check (the captcha frame stays silent for a few seconds), that window opens the captcha page as its own page, where the check works as Cloudflare intends, and comes forward for the person to pass; the captcha then lands in the form and the window hides. Closing that window ends the wait with a message. A captcha that has not come after 7 s brings the window forward regardless, and the form has a “Show the site window” button. If the helper's web page dies, the form says so and the page reloads, at most twice a minute; a page that keeps crashing is closed, and the next request opens a fresh one. On WebKitGTK older than 2.54.1 (Ubuntu 26.04 ships 2.52.6; the AppImage bundles 2.50.4), WebKit's DMA-BUF renderer is turned off: those versions can corrupt the heap of a web process as it exits (WebKit bugs 305909 and 315577), which aborts WebKitWebProcess when CloverEye closes. `WEBKIT_DISABLE_DMABUF_RENDERER` set by hand wins, and `CLOVEREYE_KEEP_DMABUF=1` keeps the renderer. With libsoup older than 3.8 (Ubuntu 22.04's 3.0.7, which the AppImage bundles; 24.04's 3.4.4; 26.04's 3.6.6), WebKit loads over HTTP/1.1: those versions fail spur.us's HTTP/2 answer ("HTTP/2 Error: NO_ERROR"), and the site's captcha then says to unblock spur.us and mcl.io. `SOUP_FORCE_HTTP1` set by hand wins, and `CLOVEREYE_HTTP2=1` keeps HTTP/2. Helper steps are logged to the terminal (`clovereye post helper: …`); `CLOVEREYE_TRY_CAPTCHA=<board>` asks for one captcha at start and prints what came back (it never posts). The AppImage leaves colour fonts out (its bundled WebKit aborts on COLRv1 colour fonts such as Fedora's emoji), so emoji are black and white there; `CLOVEREYE_COLOR_FONTS=1` keeps them. **Not yet tested with a real post**; the human check was seen live but not passed by the tests. When the site asks for hCaptcha, “Post on the site's page instead” opens the site itself. Pre-written posts (`ui/js/pasta-model.js`, `pasta-view.js`, `ui/data/pastas.js`): right-click (or the menu key, Shift+F10) on Reply or New thread, or the form's own button, opens a popup of well-known posts (bump, classic copypastas) and your own; type to search, ↑/↓ and Enter pick one into the form, pin the ones you use to the top, and add, edit or delete your own (kept in settings, merged across windows; text you were writing there comes back if the popup closed before Save) |
| Stats pane (`ui/js/stats-model.js`, `my-stats-model.js`, `stats.js`, `stats-view.js`, `src-tauri/src/stats.rs`) | Browse → Stats, like 4stats.io: for each board followed (the favourites, or every worksafe or every visible board; boards with samples are listed too, never NSFW ones while those are off) the posts a minute now (from the rise in the board's highest post number between two samples), averages over the last hour and 24 h once samples cover enough of them, threads an hour (new opening posts between samples), live threads, the busiest thread now (most replies gained since the sample before; opens on click) and a 24-hour sparkline. Sortable by board, posts a minute and threads an hour; “Collecting… (needs two samples)” until a rate exists; each board's last sample time. Every catalog the app loads anyway is a sample (no extra request); with Track board activity off, those samples stay in the window's memory and are never written to disk. Settings → Stats → Track board activity (off by default) samples in the main window only, through the same queue: one board at a time, only when no API request is waiting or under way in any window (`fetch_busy`), ≥ 10 s after its last sample, each board at most every 5, 10, 15 or 30 min (default 5), paused once the window has been hidden longer than that; the pane says what it is doing. F5/Ctrl+R/⌘R in the pane samples each listed board whose last sample is over a minute old. Samples are compact (time, highest No., live threads, new threads, busiest thread), kept 24 h and under 3 MiB, in `stats-boards.json` in the app's data folder (`stats_read`/`stats_write`, written atomically with a revision check so windows never overwrite each other), never in settings. **You** (Settings → Stats → Count my own activity, or the setup step; off by default, local only): per day for 90 days, time with a window focused and visible, threads opened, posts read (newly marked read), posts made, replies to you (each once), files viewed (gallery, click-to-open, hover preview), threads saved offline, and time and threads per board; today, 7 and 30 days, a per-day bar chart and top boards, in `stats-mine.json`; Delete my stats asks first. Off, nothing is counted |
| Thread stats and reverse image search (`ui/js/stats-model.js`, `sauce-model.js`) | The thread toolbar shows replies, files and posters (the OP's counts and `unique_ips`, else counted from the thread and its poster IDs) and the thread's page in the board's catalog, “Page 3 of 10”, when that catalog is already loaded (never fetched for this; the page's tooltip says when it was loaded). The last page, the bump limit and the image limit show in the warning colour. Each file has a Search menu: SauceNAO, Google Lens, Yandex and IQDB by default, TinEye and trace.moe in Settings → Reverse image search (none ticked: no menu). The search gets the file's address on the image host (a video's, PDF's or other non-picture's thumbnail), opens in the system browser, and nothing is sent before a site is picked; the desktop app may open only those six search addresses |
| Alerts: Notify filters (`ui/js/alert-model.js`, `alerts-view.js`) | A filter whose action is Notify tells you when a new thread or post matches it: on its boards (at most 10, and 10 boards in all) or in one thread (Notify me… in a board's or a thread's bar starts one, its board or thread filled in). The main window reads those boards' catalogs (each thread's opening post and the last replies the catalog shows) when they are a minute old or more, and those threads unless open (open ones update themselves), through the one queue; every catalog and thread loaded anyway is read too. So a busy thread's replies can pass between two looks at the catalog; a thread's own Notify filter sees every post. A filter's first look at a place (a board's catalog, a thread) only notes the newest post number, so turning one on, or opening an old thread, brings no flood. Matches go to Alerts in the sidebar (count of new ones; the newest 50 kept, each opens its post and is then read; Mark all read, Clear) and, unless Settings → Filters turns it off, a desktop notification (one for several at once). Matching posts are drawn highlighted. Alerts only happen while CloverEye is open. **Not yet checked in the desktop app** (the notification plugin; the browser preview keeps them in `globalThis.__clovereyeNotified`) |
| Links in a thread (`browse.js` `linksPanel`, `link-model.js` `threadLinks`) | Links (n) in a thread's bar opens a panel of every web address posted in the thread (hidden and filtered posts left out), each once, in the order first posted: the address opens in the system browser, and the posts that shared it (up to six, then “and N more”) are buttons that scroll to them. From eight links on, a box finds one; Copy all copies the addresses shown. It follows the thread's updates while open |
| Links and embeds (`ui/js/link-model.js`, `embeds.js`) | Web addresses in post text become links (http and https; a bare `www.…` or `domain.tld/…` is taken as https; trailing punctuation left out, addresses broken by `<wbr>` joined, nothing glued to a word or an e-mail address, no `user:password@`). They open in the system browser through `open_link`, which accepts http and https only; the opener's own list of hosts is unchanged. YouTube (watch, youtu.be, shorts, embed, live; start time kept), Vimeo, Streamable and SoundCloud links get an Embed button that plays them in one player docked in the window's lower-left corner, outside the panes, so thread updates never reload it (Esc or × closes it; ↗ opens the page in the browser). Nothing loads from those sites before the click. YouTube plays from `youtube-nocookie.com`, Vimeo with `dnt=1`; frames are sandboxed (scripts, same origin, fullscreen: no pop-ups, no navigating the app). The CSP gains only `frame-src 'self'` plus those four player hosts. Twitter/X stays a link (its embed needs the site's script in the page). Settings → Content → Embeds: Off or Click to load (default). **Not yet checked in the desktop app**: YouTube may refuse to play in a page served from the app's own scheme (its player wants a web referrer); the player's ↗ then opens it in the browser |
| Logo and start-up | An oekaki-style golden clover; a short start-up animation (skipped with reduced motion) |
| Live API probe (`crates/fetch/examples/probe.rs`) | Run once on 4 November 2026: no 429s; results in [docs/C0-PROBE.md](docs/C0-PROBE.md) |

Not done yet (C0 gates in SCOPE §7): the week of normal browsing with zero
429s, WebM playback in WebKitGTK and WKWebView, and the hand-posted
codec/MP4/dimension checks.

## Layout

```
crates/fetch      clovereye-fetch: queue, limits, cache, back-off, API models
crates/ffcheck    clovereye-ffcheck: what the local ffmpeg can do for Clip
ui/               the app's UI: plain HTML/CSS/JS, no build step, no CDN
  js/setup-model.js   setup rules, DOM-free (tested with node --test)
  js/bridge.js        Tauri invoke inside the app, a mock in a browser
src-tauri/        Tauri 2 shell (excluded from the root Cargo workspace)
tests/            node tests for ui/
```

## Dependencies per platform

The Rust crates and the UI need only Rust and Node. The desktop shell (Tauri 2) also
needs the system web view's development files on Linux, and the Tauri CLI
(`cargo install tauri-cli --version '^2' --locked`) only for bundling. Toolchain
used: Rust 1.99 (Fedora's; the workspace's floor is 1.77), Node 22. TLS uses
rustls, so `openssl-devel` is not needed. The project never runs a package manager
on your machine; the Linux and Windows package scripts run in containers (podman)
and install what they need there.

| | Build | Run |
|---|---|---|
| **Linux** | Rust, a C compiler, pkg-config, WebKitGTK 4.1, GTK 3, libsoup 3, librsvg; `rpm-build` for the host's own RPM; podman for the other RPMs, the `.deb` and the AppImage (Ubuntu 22.04 containers). The x86_64 packages are built on the Beelink by Forgejo's `release.yml`; arm64 ones by hand | the RPM and `.deb` pull in WebKitGTK; the AppImage carries its own and needs glibc 2.35+. ffmpeg only for Clip |
| **macOS** | Apple's command line tools, Rust from rustup (Homebrew's `rust` has no Intel standard library), the Tauri CLI. One Apple silicon Mac builds both dmgs (Forgejo's Mac runner) | macOS 10.13+, nothing else (the system WebKit). ffmpeg only for Clip |
| **Windows** | the NSIS installers (x64, ARM64) are cross-built on Linux with cargo-xwin (`packaging/build-windows.sh`: Debian 13 / Ubuntu 24.04+, or podman anywhere else); the x64 MSI is built natively on GitHub's `windows-latest` (WiX runs only on Windows) | WebView2, which both installers add if it is missing. ffmpeg only for Clip |

Tests: Rust and Node 22 (see [Tests](#tests)); the browser preview needs Python 3.
Clip's setup step checks ffmpeg and shows the command for this OS.

Fedora 44 and 45 (on an Atomic desktop, inside a toolbox). Package names checked with
`dnf repoquery --whatprovides 'pkgconfig(webkit2gtk-4.1)'` (and the same for
`gtk+-3.0`, `libsoup-3.0`, `librsvg-2.0`); `javascriptcoregtk4.1-devel` comes in as a
dependency of `webkit2gtk4.1-devel`:

```sh
sudo dnf install cargo rust gcc nodejs webkit2gtk4.1-devel gtk3-devel libsoup3-devel librsvg2-devel \
  rpm-build podman ffmpeg-free
cargo install tauri-cli --version '^2' --locked
```

Debian 12+ / Ubuntu 22.04+ (Node 22 from nodejs.org if the distribution's is older):

```sh
sudo apt install build-essential pkg-config curl nodejs libwebkit2gtk-4.1-dev libgtk-3-dev \
  libsoup-3.0-dev librsvg2-dev podman ffmpeg
curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
cargo install tauri-cli --version '^2' --locked
```

On a Mac, with Homebrew only:

```sh
xcode-select --install                               # Apple's compiler and linker
brew install rustup node ffmpeg
export PATH="$(brew --prefix rustup)/bin:$PATH"     # Homebrew's rustup is keg-only
rustup default stable
rustup target add aarch64-apple-darwin x86_64-apple-darwin
cargo install tauri-cli --version '^2' --locked
```

On Windows, to build the MSI there (the NSIS installers come from Linux):

```powershell
winget install --id Rustlang.Rustup -e
winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
winget install --id Gyan.FFmpeg -e                   # only for Clip
cargo install tauri-cli --version '^2' --locked
```

## Tests

```sh
CARGO_BUILD_JOBS=4 cargo test     # Rust: fetch limits, models, ffmpeg parsing
node --test tests/*.test.mjs      # UI: setup model, bridge, comment parser, static checks
```

All automated tests use recorded fixtures and a fake clock; none touches the
network. The fixtures and how they were recorded are listed in
`crates/fetch/tests/fixtures/SOURCE.txt` (two GETs, three seconds apart).

## Run the UI in a browser

ES modules need a server (not `file://`):

```sh
python3 -m http.server 7397 --bind 127.0.0.1 --directory ui
# open http://127.0.0.1:7397/
```

In a browser the bridge is a mock and never contacts the site: every board
shows the synthetic catalog in `ui/data/catalog.sample.json`, threads are
built from it, and files show local pictures. Settings live in `localStorage`, the board
list comes from the recorded `ui/data/boards.sample.json`, and the ffmpeg
check returns a canned result matching the Fedora 45 machine CloverEye is
built on. Query parameters exercise the other states:

| Parameter | Effect |
|---|---|
| `?mock-boards=fail` / `fail-once` | Board list fails (always / first try only): Retry and Skip |
| `?mock-catalog=fail` | Every catalog fails: the error and Try again |
| `?mock-grow` | Every later fetch of a thread adds one reply (for the watcher) |
| `?mock-cross` | Every thread gets one more reply quoting another thread's post, a thread that is gone and a dead post |
| `?mock-links` | Every thread gets one more reply with web addresses: YouTube, Vimeo, Streamable and SoundCloud (Embed), X, one split by `<wbr>`, one in a spoiler, and ones that must stay text |
| `?mock-captcha=wait` / `none` | The captcha asks to wait, or is not needed. The mock captcha's right answer is the 3rd choice, then the 2nd |
| `?mock-save=fail` | Save offline fails every full file (thumbnails pass), to see the run stop after five failures |
| `?mock-stats` | Seeds a day of board samples (every 5 min for /g/ /v/ /a/ /tv/ /diy/ /sci/ /ck/ /fit/, with a two-hour gap on /tv/) and 30 days of your own counts, when there is little stored. The mock catalog always moves with the clock (each board its own pace, new threads, one busy thread), so rates appear without it too |
| `?mock-ffmpeg=missing` / `partial` / `no-vp9` | ffmpeg absent, optional extras missing, or VP9 missing |
| `?mock-delay=0` | No artificial delay |
| `#setup` | Run setup again after it was finished |

To start over, clear the site data for `127.0.0.1:7397`.

### Browser checks (Playwright)

With the server above running, two scripts drive the UI. Playwright is not a
dependency of this repo; point `PLAYWRIGHT` at an installed copy's
`index.mjs`.

```sh
PLAYWRIGHT=/path/to/playwright/index.mjs node tests/e2e/setup-flow.mjs chromium   # or firefox
PLAYWRIGHT=/path/to/playwright/index.mjs SHOTS_DIR=shots node tests/e2e/layout.mjs chromium
```

`setup-flow.mjs` walks all seven steps and Settings with the mouse and
again with the keyboard only (Enter, Esc, arrows, Tab, Space), plus the
board-list failure and missing-ffmpeg states. `layout.mjs` screenshots every step, the dialogs
the shell and Settings (with a few Classic and Atrium themes) at widths
360, 800, 1280 and 1920 in dark and light, and
reports horizontal scroll, off-screen or clipped elements, overlapping
controls and console errors.

## Run the desktop shell

```sh
cd src-tauri
CARGO_BUILD_JOBS=4 cargo run
```

Notes for the first test builds:

- The release build was launched once on Fedora 45 (4 November 2026): the
  window opens with the custom title bar and the setup's first step renders
  with its fonts and icon. Not checked yet: the window controls on the title
  bar, the `ipc:` connection under the page's own CSP (`ui/index.html`
  carries a meta CSP as well as `tauri.conf.json`; if the IPC is blocked,
  drop the meta tag), and that the rules link opens in the system browser.
- `capabilities/default.json` allows only the four app commands
  (`get_settings`, `set_settings`, `check_ffmpeg`, `fetch_boards`), the
  title-bar window controls, and opening `https://www.4chan.org/rules`.
- The CSP's `frame-src` allows `'self'` and the four embed players
  (`www.youtube-nocookie.com`, `player.vimeo.com`, `streamable.com`,
  `w.soundcloud.com`); a frame is created only when Embed is clicked.
- Settings are JSON in the app config folder for now (SQLite comes in C1).

## Packages

Test builds are attached to the GitHub releases (0.1.6 shown):

```sh
sudo dnf install ./clovereye-0.1.6-1.fc45.x86_64.rpm   # Fedora 45 (or .fc44)
sudo apt install ./clovereye_0.1.6_amd64.deb   # Ubuntu 22.04+ or Debian 12+
chmod +x CloverEye-0.1.6-x86_64.AppImage && ./CloverEye-0.1.6-x86_64.AppImage   # other x86-64 Linux
```

`CloverEye-0.1.6-appimage-sources.tar` next to it is the Corresponding Source
for the AppImage: CloverEye's own source and the Ubuntu 22.04 source package
of every library it bundles (WebKitGTK, GTK 3, GStreamer and their
dependencies, LGPL and others), traced file by file (`files.tsv` inside).

The AppImage is built on Ubuntu 22.04 and needs glibc 2.35 or newer. It
carries its own WebKitGTK and GStreamer (base and good plugins, which
include the WebM demuxer and VP8/VP9 decoders); WebM playback in it is not
tested yet.

To build them yourself, see [Building releases](#building-releases).

## Building releases

Build instructions: [BUILDING.md](BUILDING.md).

Every platform builds the same thing: the Tauri shell in `src-tauri/` with the
UI in `ui/` embedded (no dev server). Release files follow one naming scheme,
and each GitHub release carries a `SHA256SUMS` covering all of them.

| Platform | Where it is built | Command | Release file |
|---|---|---|---|
| Fedora (host release) | a Fedora machine | `packaging/build-rpm.sh` | `clovereye-<v>-1.fc<N>.<arch>.rpm` |
| Fedora (other release or arch) | Linux or a Mac with podman; x86_64 for 44 and 45 by Forgejo's `release.yml` | `packaging/build-in-container.sh <N>` | `clovereye-<v>-1.fc<N>.<arch>.rpm` (x86_64, aarch64) |
| Ubuntu 22.04+ / Debian 12+ | Linux or a Mac with podman; amd64 by Forgejo's `release.yml` | `packaging/build-deb.sh` | `clovereye_<v>_<arch>.deb` (amd64, arm64) |
| Other Linux | Linux or a Mac with podman; by Forgejo's `release.yml` | `packaging/build-appimage.sh` | `CloverEye-<v>-x86_64.AppImage` + `CloverEye-<v>-appimage-sources.tar` |
| Windows (NSIS) | Linux, cross-built (Forgejo's `release.yml`) | `packaging/build-windows.sh` | `CloverEye-<v>-x64-setup.exe`, `CloverEye-<v>-arm64-setup.exe` |
| Windows (MSI) | GitHub Actions (`windows.yml`), natively | push a `v*` tag, or run it by hand | `CloverEye-<v>-x64.msi` |
| macOS (Apple silicon) | a Mac | `cargo tauri build --bundles app,dmg` | `CloverEye-<v>-aarch64.dmg` |
| macOS (Intel) | an Apple silicon Mac, with the official Rust toolchain | `cargo tauri build --target x86_64-apple-darwin --bundles app,dmg` | `CloverEye-<v>-x86_64.dmg` |

The Linux scripts write to `~/.cache/clovereye/packaging` (or the folder given
as their last argument), never into the repository.

### 1. Set the version

A version lives in five places; change them together and commit before
building, so every platform builds the same commit:

- `src-tauri/Cargo.toml` (`version = "…"`), then `cargo update -p clovereye --manifest-path src-tauri/Cargo.toml` to refresh `src-tauri/Cargo.lock`
- `src-tauri/tauri.conf.json` (`"version"`)
- `ui/js/version.js` (`VERSION`, shown in Settings)
- `tests/e2e/setup-flow.mjs` (the Settings version check)
- `packaging/clovereye.spec`: a new `%changelog` entry, `<v>-1`

The package scripts read the version from `src-tauri/Cargo.toml`. Run the
tests (see [Tests](#tests)) before building.

### 2. Linux

Needs podman for everything except the host's own RPM, which needs the
[build dependencies](#dependencies-per-platform) and
`rpm-build`.

```sh
packaging/build-rpm.sh                 # RPM for the Fedora release you are on
packaging/build-in-container.sh 44     # RPM for another release (here Fedora 44), in a container
packaging/build-deb.sh                 # .deb, in an Ubuntu 22.04 container
packaging/build-appimage.sh            # AppImage + its sources tar, in an Ubuntu 22.04 container
```

`PLATFORM` picks the container's architecture, and so the RPM's or the .deb's
(the .deb defaults to amd64). On an Apple silicon Mac (podman machine with
Rosetta enabled):

```sh
PLATFORM=linux/arm64 packaging/build-in-container.sh 44   # aarch64 RPM, native, ~3 min
PLATFORM=linux/amd64 packaging/build-in-container.sh 44   # x86_64 RPM, emulated, ~8 min
PLATFORM=linux/arm64 packaging/build-deb.sh               # arm64 .deb, native
PLATFORM=linux/amd64 packaging/build-appimage.sh          # the AppImage is x86_64 only
```

On an x86_64 Linux host, `PLATFORM=linux/arm64` needs qemu-user-static. If
`archive.ubuntu.com` is unreachable, `UBUNTU_MIRROR=http://us.archive.ubuntu.com`
points the AppImage build at one of Canonical's country mirrors,
which carry the same packages, source packages included.

`build-rpm.sh` makes the same release build as `cargo tauri build` and
packages it with `packaging/clovereye.spec`. The RPM recommends
`/usr/bin/ffmpeg`, so Fedora's `ffmpeg-free` and RPM Fusion's `ffmpeg` both
satisfy it. The containers copy the working tree in (uncommitted edits
included), so build from a clean checkout of the release commit. The `.deb`
and the AppImage link against Ubuntu 22.04, so they run on glibc 2.35 and
newer. The AppImage's sources tar is its Corresponding Source and ships with
every AppImage; `--no-sources` is for quick local rebuilds only.

A `v*` tag pushed to Forgejo, and every testing build, makes the x86_64
packages on the Beelink and attaches them to the release
(`.forgejo/workflows/release.yml`): the Fedora 44 and 45 RPMs, the amd64
`.deb`, and the AppImage with its sources tar. A job there already is a
Fedora or Ubuntu 22.04 container and cannot start podman, so it runs each
script with `--here`: the same steps, in its own container, as root. `--here`
installs packages with dnf or apt, so it refuses to run anywhere but as root
in the right release; never use it on your own computer. The aarch64 RPMs and
the arm64 `.deb` are still built by hand on an Apple silicon Mac (above) and
attached to the Forgejo release before publishing.

### 3. Windows

The NSIS installers, x64 and ARM64, are cross-built on Linux by
`packaging/build-windows.sh` (cargo-xwin, clang-cl and lld-link against
Microsoft's CRT and Windows SDK, which it downloads). A `v*` tag pushed to
Forgejo builds them on the Beelink and attaches them to the release
(`.forgejo/workflows/release.yml`); by hand:

```sh
packaging/build-windows.sh out x64 arm64
```

The x64 MSI is built natively on a GitHub Windows runner by
`.github/workflows/windows.yml` (WiX runs only on Windows), which also runs
the Rust tests there and adds the MSI to the GitHub release when the tag is
published. Both installers add WebView2 if it is missing.

To build on a Windows machine instead: install Rust (MSVC toolchain) and the
Tauri CLI (`cargo install tauri-cli --version '^2' --locked`), then
`cd src-tauri` and `cargo tauri build --bundles nsis,msi`. The installers
land in `src-tauri/target/release/bundle/nsis/` and `bundle/msi/`; rename
them as in the table.

### 4. macOS

Built on a Mac with the Xcode Command Line Tools (`xcode-select --install`),
Rust, and the Tauri CLI (`cargo install tauri-cli --version '^2' --locked`).
No other libraries: the app uses the system WebKit.

```sh
cd src-tauri
cargo tauri build --bundles app,dmg
cp target/release/bundle/dmg/CloverEye_<v>_aarch64.dmg ../out/CloverEye-<v>-aarch64.dmg
```

That builds for the Mac's own architecture (Apple silicon here). The Intel
build (0.1.2 and later) is cross-built on the same Mac, but not with
Homebrew's Rust: Homebrew builds its own standard library, and it has none for
`x86_64-apple-darwin` (the official one is refused, since its compiler reports
a different version string). Use the official toolchain instead, from rustup
(`rustup target add x86_64-apple-darwin`) or unpacked into a folder of its
own. The official tarballs are on static.rust-lang.org, each with a `.sha256`:
`rust-<rust>-aarch64-apple-darwin.tar.xz` for the compiler and
`rust-std-<rust>-x86_64-apple-darwin.tar.xz` for the Intel library.

```sh
# once: official Rust in ~/.cache/clovereye/rust-<rust>, Homebrew untouched
P=~/.cache/clovereye/rust-<rust>
sh rust-<rust>-aarch64-apple-darwin/install.sh --prefix=$P --components=rustc,cargo,rust-std-aarch64-apple-darwin --disable-ldconfig
sh rust-std-<rust>-x86_64-apple-darwin/install.sh --prefix=$P --disable-ldconfig

cd src-tauri
PATH=$P/bin:$PATH cargo tauri build --target x86_64-apple-darwin --bundles app,dmg
cp target/x86_64-apple-darwin/release/bundle/dmg/CloverEye_<v>_x64.dmg ../out/CloverEye-<v>-x86_64.dmg
```

`lipo -archs` on `CloverEye.app/Contents/MacOS/clovereye` should print
`x86_64`; on an Apple silicon Mac the app also runs under Rosetta, a quick
check that it starts. Both dmgs need macOS 10.13 or later.

The macOS bundle uses its own icon, `icons/macos/icon.icns` (set in
`tauri.macos.conf.json`), made from `icons/macos/icon.svg`: the logo as an
824 px tile on a 1024 px canvas, Apple's icon grid. macOS 26 and later put an
icon that fills its whole canvas on a system tile, dark in dark mode. To
remake it after the logo changes:

```sh
mkdir icon.iconset
for p in 16 32 128 256 512; do
  rsvg-convert -w $p -h $p src-tauri/icons/macos/icon.svg -o icon.iconset/icon_${p}x${p}.png
  rsvg-convert -w $((p*2)) -h $((p*2)) src-tauri/icons/macos/icon.svg -o icon.iconset/icon_${p}x${p}@2x.png
done
iconutil -c icns icon.iconset -o src-tauri/icons/macos/icon.icns
```

The app is ad-hoc signed and not notarised, so the first launch
needs right-click → Open (or System Settings → Privacy & Security → Open
Anyway). `codesign --verify` reports "code has no resources but signature
indicates they must be present" for this ad-hoc signature; every release so
far has done the same.

### 5. Publish

Put every file for the release in one folder, write the checksums, and
attach them. A test build goes out as a pre-release, so the website and the
"Latest" release stay on the last stable version:

```sh
cd out/
shasum -a 256 clovereye-<v>-* clovereye_<v>_* CloverEye-<v>-* > SHA256SUMS   # sha256sum on Linux
gh release create v<v> --prerelease --title "CloverEye <v> (test build)" ./*
gh release upload v<v> <file>… SHA256SUMS --clobber   # adding files to an existing release
```

`gh release upload --clobber` replaces a file of the same name, so upload
the rewritten `SHA256SUMS` along with any file added later. Check the result
by downloading it again and running `shasum -a 256 -c SHA256SUMS`. When a
version becomes the stable one, mark it Latest and update the download links
in `index.html` and at the top of this README.

## Live API probe (C0 gate)

```sh
cargo run -p clovereye-fetch --example probe -- --out results/probe.md
```

At most 8 requests (25 allowed), one queue, ≥ 1 s apart, honest
`User-Agent: CloverEye/0.1.0`: boards, `/g/` catalog twice (the second
conditional), `threads.json`, one live thread twice ≥ 10 s apart, and
`archive.json`. `--thumb` adds one thumbnail request to see whether the
image host answers a polite client or returns 429.

## Rules the client keeps

- At most one request per second for the whole app; thread updates no more
  often than every 10 s; `If-Modified-Since` on every repeat request
  (4chan's published API rules). These are hard limits, not settings.
- Back-off on 429, 5xx, other unexpected statuses (403, 3xx) and network
  errors. A server's `Retry-After` is waited in full (only values over 24 h
  are cut); without one the delay doubles from 2 s, capped at five minutes.
- Redirects are not followed, so no request skips the queue.
- `User-Agent: CloverEye/<version>`. Nothing about the user is sent.
- NSFW boards (`ws_board: 0`) stay hidden until the user opts in, in
  Settings → Content, with an explicit 18+ confirmation. Setup never asks.
- No package manager is ever run and no admin rights are asked for; missing
  tools come with a command to copy.

## Third-party files

- Inter (variable), © The Inter Project Authors, SIL OFL 1.1:
  `ui/fonts/Inter-OFL.txt`
- Noto Sans Mono (variable), © The Noto Project Authors, SIL OFL 1.1:
  `ui/fonts/NotoSansMono-OFL.txt`

Both are subset to Latin, Greek and Cyrillic and converted to WOFF2.
