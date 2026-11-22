// The embed player's picture: a small native web view inside the CloverEye
// window, over the player's box (ui/js/embeds.js keeps it placed).
//
// YouTube's player refuses to play without a Referer header ("Error 153"),
// and a page on tauri:// (Linux, macOS) sends none to a frame it holds. Its
// terms ask an app to name itself there with an https address on the app's
// own identifier: so the player's address is opened in a web view of its
// own, with `Referer: https://app.clovereye.desktop/`.
//
// The view is made with wry, the library Tauri itself draws its windows
// with, and not as a Tauri webview: it has no IPC, no Tauri scripts and no
// capability, whatever page it shows. (Tauri's own child webviews need its
// "unstable" feature, which turns every window's page into a child view:
// on Linux and Windows the borderless windows then lose their resize
// edges.) Linux: wry's view goes in a GtkFixed laid over the window's page
// (a GtkOverlay put around it the first time). Windows and macOS: a child of
// the window (wry's build_as_child). Everything here runs on the main
// thread; the commands hand their work to it.
//
// Only https pages on EMBED_HOSTS open (the same list as link-model.js; a
// test keeps them equal). Inside the view, the page may move only around
// those hosts: anything else is refused, frames too, so an ad frame never
// loads (Linux and macOS ask wry's handler for every frame; WebView2 asks it
// for the page only, so on Windows the frames are checked by a hook of our
// own, win::guard_frames). A link that asks for a new window opens in the
// system browser only when it is a page of the embed sites themselves
// (EMBED_SITES: "Watch on YouTube", a title), after a click (macOS lets a
// script open windows unasked by default: turned off). No downloads. The
// players keep their own storage (Linux, Windows: a web context of their
// own; macOS 14+: a data store of their own, the default store before 14).
// The log names the player's host and kind, sizes and times: never the
// address, the video or anything typed.
//
// Windows: dropping a WebView2 view, a child one too, takes the window's
// own subclass away (wry), and the app's page then stops following the
// window's size. Linux: on X11 with NVIDIA, dropping a WebKit view while
// its window lives crashes WebKitGTK 2.54 (WebPageProxy::close, with the
// DMA-BUF renderer). So a window's player view is never dropped while the
// window lives: closed, it is hidden on a blank page and kept (PARKED) for
// the window's next player; it goes with the window.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::Manager;

/// Where embeds may load from: the hosts of EMBED_HOSTS in ui/js/link-model.js.
pub const EMBED_HOSTS: [&str; 4] = ["www.youtube-nocookie.com", "player.vimeo.com", "streamable.com", "w.soundcloud.com"];

/// How CloverEye names itself to the player (tauri.conf.json "identifier").
pub const REFERER: &str = "https://app.clovereye.desktop/";

/// The sites whose own pages (and their subdomains) a player may open in
/// the system browser.
pub const EMBED_SITES: [&str; 6] = ["youtube.com", "youtu.be", "youtube-nocookie.com", "vimeo.com", "soundcloud.com", "streamable.com"];

/// macOS 14+: the players' own data store (WKWebsiteDataStore identifier).
#[cfg(target_os = "macos")]
const EMBED_STORE: [u8; 16] = *b"CloverEye-embeds";

const MAX_SRC: usize = 2048;
const NOT_OWN: &str = "Only CloverEye's own windows can play embeds.";
const BAD_SRC: &str = "The player opens only the video sites CloverEye knows.";
const BAD_RECT: &str = "The player's place in the window is not a box.";
const NO_ANSWER: &str = "The player did not answer.";
#[cfg(target_os = "linux")]
const NO_PAGE: &str = "The window has no page to put the player over.";

/// The player's box, in the calling page's CSS pixels, and that page's
/// width in CSS pixels (window.innerWidth) for its zoom.
#[derive(Debug, Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub view_width: f64,
}

/// The view's place in the window's content, in logical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Place {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// Whether a window is one of CloverEye's own (main, w-*).
fn own_window(label: &str) -> bool {
    label == "main" || label.starts_with("w-")
}

/// The key of a window's player (one per window): "embed-" and the
/// window's label, with anything but letters, digits, - and _ made _.
pub fn key_for(window_label: &str) -> String {
    let safe: String = window_label.chars().take(48).map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    format!("embed-{safe}")
}

/// Whether a host is one the player loads from.
pub fn is_embed_host(host: &str) -> bool {
    EMBED_HOSTS.contains(&host)
}

/// The player's kind for the log, by host.
pub fn kind_of(host: &str) -> &'static str {
    match host {
        "www.youtube-nocookie.com" => "youtube",
        "player.vimeo.com" => "vimeo",
        "streamable.com" => "streamable",
        "w.soundcloud.com" => "soundcloud",
        _ => "other",
    }
}

/// The address to open in the player, or why not: https, a host of
/// EMBED_HOSTS exactly, no port, no user name, a path, no control
/// characters or spaces, at most MAX_SRC long.
pub fn checked_src(raw: &str) -> Result<tauri::Url, String> {
    if raw.is_empty() || raw.len() > MAX_SRC || raw.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(BAD_SRC.into());
    }
    let url = tauri::Url::parse(raw).map_err(|_| BAD_SRC.to_string())?;
    let ok = url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.host_str().is_some_and(is_embed_host)
        && url.path().len() > 1;
    if ok {
        Ok(url)
    } else {
        Err(BAD_SRC.into())
    }
}

/// Whether the player's page may go to (or load a frame from) `raw`: a
/// blank page, or an https page on the embed hosts. Everything else is
/// refused.
pub fn may_navigate(raw: &str) -> bool {
    let Ok(url) = tauri::Url::parse(raw) else { return false };
    match url.scheme() {
        "about" => matches!(url.path(), "blank" | "srcdoc"),
        "https" => url.username().is_empty() && url.password().is_none() && url.port().is_none() && url.host_str().is_some_and(is_embed_host),
        _ => false,
    }
}

/// Whether a window the player asks for may open in the system browser: an
/// https page of EMBED_SITES (or a subdomain), no port, no user name.
pub fn may_open_outside(raw: &str) -> bool {
    let Ok(url) = tauri::Url::parse(raw) else { return false };
    let site = |h: &str| EMBED_SITES.iter().any(|s| h == *s || h.strip_suffix(s).is_some_and(|sub| sub.len() > 1 && sub.ends_with('.')));
    url.scheme() == "https" && url.username().is_empty() && url.password().is_none() && url.port().is_none() && url.host_str().is_some_and(site)
}

/// An address's host for the log (never the rest of it).
fn host_of(raw: &str) -> String {
    tauri::Url::parse(raw).ok().and_then(|u| u.host_str().map(|h| h.chars().take(64).collect())).unwrap_or_else(|| "(none)".into())
}

/// The box in logical pixels: the CSS box times the page's zoom (its
/// width in logical pixels over its width in CSS pixels; 1 when either is
/// unknown). None for a box that is not finite, empty or huge.
pub fn placed(r: Rect, page_width: f64) -> Option<Place> {
    let within = |v: f64, lo: f64, hi: f64| v.is_finite() && (lo..=hi).contains(&v);
    if !within(r.x, -20_000.0, 20_000.0) || !within(r.y, -20_000.0, 20_000.0) || !within(r.width, 1.0, 20_000.0) || !within(r.height, 1.0, 20_000.0) {
        return None;
    }
    let mut zoom = if within(r.view_width, 50.0, 40_000.0) && within(page_width, 50.0, 40_000.0) { (page_width / r.view_width).clamp(0.25, 5.0) } else { 1.0 };
    if (zoom - 1.0).abs() < 0.01 {
        zoom = 1.0;
    }
    Some(Place {
        x: (r.x * zoom).round() as i32,
        y: (r.y * zoom).round() as i32,
        width: ((r.width * zoom).round() as i32).max(1),
        height: ((r.height * zoom).round() as i32).max(1),
    })
}

/// Whether a view must be placed again: a new place, or the same place in
/// a window now on a screen of another scale (Windows turns the logical
/// place into the screen's pixels when the view is placed, and never again
/// when the window moves to another screen).
pub fn needs_place(was: Place, was_scale: f64, now: Place, now_scale: f64) -> bool {
    was != now || (was_scale - now_scale).abs() > 1e-6
}

/// At most one page opened in the system browser from a player each 1.5 s
/// (a page that asks for many windows opens one).
fn browser_gate() -> bool {
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    let mut last = LAST.lock().unwrap();
    if last.is_some_and(|t| t.elapsed() < Duration::from_millis(1500)) {
        return false;
    }
    *last = Some(Instant::now());
    true
}

/// What a view is playing now, for its handlers and the log (a kept view
/// gets a new one each time it opens).
struct Session {
    host: String,
    kind: &'static str,
    opened: Instant,
    loaded: bool,
    /// The hosts refused so far (logged once each at the default level).
    denied: HashSet<String>,
}

type Shared = Rc<RefCell<Session>>;

/// One window's player.
struct Embed {
    view: wry::WebView,
    place: Place,
    /// The window's scale when the view was placed.
    scale: f64,
    visible: bool,
    /// Linux: the page asked for full screen (the view fills the window).
    full: Rc<std::cell::Cell<bool>>,
    session: Shared,
}

thread_local! {
    /// The players, by key_for(window label). Main thread only.
    static EMBEDS: RefCell<HashMap<String, Embed>> = RefCell::new(HashMap::new());
    /// Closed players' views kept for their window's next player (Windows),
    /// by key. Hidden, on a blank page.
    static PARKED: RefCell<HashMap<String, Embed>> = RefCell::new(HashMap::new());
    /// The players' own web context (their own storage), while one is open.
    static CONTEXT: RefCell<Option<wry::WebContext>> = const { RefCell::new(None) };
}

/// Whether a closed player's view is kept for the window's next player
/// rather than dropped: on Windows and Linux (see the top of the file);
/// on macOS only for the self-test of that path.
fn keep_views() -> bool {
    cfg!(any(target_os = "windows", target_os = "linux")) || selftest::keep_views()
}

/// The navigation check of a player's view (its page, and its frames):
/// may_navigate, and a log line for a refused host.
fn guard(session: &Shared, to: &str) -> bool {
    if may_navigate(to) {
        return true;
    }
    // once per host and player at the default level (ad and tracking
    // frames ask again and again)
    let h = host_of(to);
    let first = session.try_borrow_mut().ok().and_then(|mut s| s.denied.insert(h.clone()).then(|| s.host.clone()));
    match first {
        Some(from) => log_info!("embed", "kept the player from loading another site", host = h, from = from),
        None => log_debug!("embed", "kept the player from loading another site", host = h),
    }
    false
}

/// The window label of a command's caller: the page of one of CloverEye's
/// own windows (not a view inside it).
fn caller(webview: &tauri::Webview) -> Result<String, String> {
    let label = webview.label().to_string();
    if !own_window(&label) || webview.window().label() != label {
        log_warn!("embed", "a window that is not CloverEye's asked for the player", win = label.chars().take(24).collect::<String>());
        return Err(NOT_OWN.into());
    }
    Ok(label)
}

/// Runs `f` on the main thread and waits for its answer.
async fn on_main<T: Send + 'static>(app: &tauri::AppHandle, f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(f());
    })
    .map_err(|e| e.to_string())?;
    rx.await.map_err(|_| NO_ANSWER.to_string())
}

/// The calling page's width in logical pixels (Windows, macOS; Linux reads
/// its widget on the main thread).
#[cfg(not(target_os = "linux"))]
fn page_width(webview: &tauri::Webview) -> f64 {
    let scale = webview.window().scale_factor().unwrap_or(1.0);
    webview.size().map(|s| s.to_logical::<f64>(scale).width).unwrap_or(0.0)
}

/// The calling window's scale (Linux: GTK places in logical pixels, 1).
fn scale_of(webview: &tauri::Webview) -> f64 {
    if cfg!(target_os = "linux") {
        return 1.0;
    }
    webview.window().scale_factor().unwrap_or(1.0)
}

/// Opens the player's address in the calling window's player view (a new
/// one; the one there before is closed). `rect` is the player's box.
#[tauri::command]
pub async fn embed_open(app: tauri::AppHandle, webview: tauri::Webview, src: String, rect: Rect) -> Result<(), String> {
    let label = caller(&webview)?;
    let chars = src.chars().count();
    let url = checked_src(&src).inspect_err(|e| log_info!("embed", "address refused", reason = e, chars = chars))?;
    #[cfg(not(target_os = "linux"))]
    let width = page_width(&webview);
    #[cfg(target_os = "linux")]
    let width: f64 = 0.0;
    if placed(rect, width.max(1.0)).is_none() {
        return Err(BAD_RECT.into());
    }
    let scale = scale_of(&webview);
    let window = webview.window();
    let handle = app.clone();
    on_main(&app, move || open_on_main(&handle, &window, &label, url, rect, width, scale)).await?
}

/// Moves and sizes the calling window's player view.
#[tauri::command]
pub async fn embed_place(app: tauri::AppHandle, webview: tauri::Webview, rect: Rect) -> Result<(), String> {
    let label = caller(&webview)?;
    #[cfg(not(target_os = "linux"))]
    let width = page_width(&webview);
    #[cfg(target_os = "linux")]
    let width: f64 = 0.0;
    if placed(rect, width.max(1.0)).is_none() {
        return Err(BAD_RECT.into());
    }
    let scale = scale_of(&webview);
    on_main(&app, move || place_on_main(&key_for(&label), rect, width, scale)).await
}

/// Shows or hides the calling window's player view (the page hides it
/// while something of its own is over the player: a native view draws
/// above the page).
#[tauri::command]
pub async fn embed_show(app: tauri::AppHandle, webview: tauri::Webview, visible: bool) -> Result<(), String> {
    let label = caller(&webview)?;
    on_main(&app, move || show_on_main(&key_for(&label), visible)).await
}

/// Closes the calling window's player view.
#[tauri::command]
pub async fn embed_close(app: tauri::AppHandle, webview: tauri::Webview) -> Result<(), String> {
    let label = caller(&webview)?;
    on_main(&app, move || close_on_main(&key_for(&label), "closed")).await
}

/// A window was destroyed: its player goes too.
pub fn window_gone(app: &tauri::AppHandle, label: &str) {
    if !own_window(label) {
        return;
    }
    let key = key_for(label);
    let _ = app.run_on_main_thread(move || close_on_main(&key, "window closed"));
}

fn close_on_main(key: &str, why: &str) {
    let window_gone = why == "window closed";
    let gone = EMBEDS.with(|m| m.borrow_mut().remove(key));
    if let Some(mut e) = gone {
        let _ = e.view.set_visible(false);
        {
            let s = e.session.borrow();
            log_info!("embed", "player closed", kind = s.kind, host = s.host, why = why, open_s = s.opened.elapsed().as_secs());
        }
        if keep_views() && !window_gone {
            // kept for the window's next player: silent, on a blank page
            let _ = e.view.load_url("about:blank");
            e.visible = false;
            e.full.set(false);
            PARKED.with(|p| p.borrow_mut().insert(key.to_string(), e));
            log_debug!("embed", "player view kept for the window's next player");
        } else {
            drop(e);
        }
    }
    if window_gone {
        // the window is gone: its kept view goes too
        drop(PARKED.with(|p| p.borrow_mut().remove(key)));
    }
    // the players' web context (its processes) goes with the last player,
    // unless another one opens at once
    if why != "replaced" && EMBEDS.with(|m| m.borrow().is_empty()) && PARKED.with(|p| p.borrow().is_empty()) {
        CONTEXT.with(|c| c.borrow_mut().take());
    }
}

fn show_on_main(key: &str, visible: bool) {
    EMBEDS.with(|m| {
        if let Some(e) = m.borrow_mut().get_mut(key) {
            if e.visible != visible {
                e.visible = visible;
                let _ = e.view.set_visible(visible);
                log_debug!("embed", if visible { "player shown" } else { "player hidden (the page covers it)" }, kind = e.session.borrow().kind);
            }
        }
    });
}

fn place_on_main(key: &str, rect: Rect, width: f64, scale: f64) {
    EMBEDS.with(|m| {
        if let Some(e) = m.borrow_mut().get_mut(key) {
            #[cfg(target_os = "linux")]
            let width = linux::page_width_of(&e.view).unwrap_or(width);
            if let Some(p) = placed(rect, width.max(1.0)) {
                if needs_place(e.place, e.scale, p, scale) {
                    e.place = p;
                    e.scale = scale;
                    if !e.full.get() {
                        set_place(&e.view, p);
                    }
                }
            }
        }
    });
}

#[cfg(target_os = "linux")]
fn set_place(view: &wry::WebView, p: Place) {
    linux::set_place(view, p);
}

#[cfg(not(target_os = "linux"))]
fn set_place(view: &wry::WebView, p: Place) {
    let _ = view.set_bounds(wry::Rect {
        position: wry::dpi::LogicalPosition::new(p.x, p.y).into(),
        size: wry::dpi::LogicalSize::new(p.width, p.height).into(),
    });
}

fn open_on_main(app: &tauri::AppHandle, window: &tauri::Window, label: &str, url: tauri::Url, rect: Rect, width: f64, scale: f64) -> Result<(), String> {
    let key = key_for(label);
    close_on_main(&key, "replaced");
    let t0 = Instant::now();
    let host = url.host_str().unwrap_or_default().to_string();
    let kind = kind_of(&host);

    // Linux: the page's own widget tells its width
    #[cfg(target_os = "linux")]
    let _ = width;
    #[cfg(target_os = "linux")]
    let (layer, width) = {
        let vbox = window.default_vbox().map_err(|e| e.to_string())?;
        let (layer, page) = linux::layer_for(&vbox).ok_or_else(|| NO_PAGE.to_string())?;
        let w = {
            use gtk::prelude::WidgetExt;
            page.allocated_width() as f64
        };
        (layer, w)
    };
    let place = placed(rect, width.max(1.0)).ok_or_else(|| BAD_RECT.to_string())?;
    let session = Session { host: host.clone(), kind, opened: t0, loaded: false, denied: HashSet::new() };

    // the window's kept view (Windows), else a new one
    let embed = match PARKED.with(|p| p.borrow_mut().remove(&key)) {
        Some(mut e) => {
            *e.session.borrow_mut() = session;
            e.place = place;
            e.scale = scale;
            e.visible = true;
            set_place(&e.view, place);
            let _ = e.view.set_visible(true);
            log_debug!("embed", "player view reused", kind = kind);
            e
        }
        None => {
            let session = Rc::new(RefCell::new(session));
            #[cfg(target_os = "linux")]
            let view = build(app, window, &layer, &key, place, &session)?;
            #[cfg(not(target_os = "linux"))]
            let view = build(app, window, &key, place, &session)?;
            let full = Rc::new(std::cell::Cell::new(false));
            #[cfg(target_os = "linux")]
            {
                linux::no_downloads(&view);
                linux::watch(&view, &session, full.clone(), key.clone());
                linux::set_place(&view, place);
            }
            Embed { view, place, scale, visible: true, full, session }
        }
    };
    #[cfg(target_os = "linux")]
    if selftest::muted() {
        linux::mute(&embed.view);
    }

    // the address, with the Referer the player asks for; a plain load if
    // the platform refuses the header
    let mut headers = wry::http::HeaderMap::new();
    headers.insert(wry::http::header::REFERER, wry::http::HeaderValue::from_static(REFERER));
    if let Err(e) = embed.view.load_url_with_headers(url.as_str(), headers) {
        log_warn!("embed", "the player's address could not be opened with its Referer; opening it plainly", kind = kind, error = e);
        if let Err(e) = embed.view.load_url(url.as_str()) {
            // kept for the next player where views are kept, else dropped
            PARKED.with(|p| {
                if keep_views() {
                    p.borrow_mut().insert(key.clone(), embed);
                }
            });
            return Err(format!("The player's address could not be opened: {e}"));
        }
    }
    log_info!("embed", "player opened", kind = kind, host = host, w = place.width, h = place.height, ms = t0.elapsed().as_millis());
    EMBEDS.with(|m| {
        m.borrow_mut().insert(key, embed);
    });
    Ok(())
}

/// A new player view in `window` at `place`, with the players' web context
/// and the guards (navigation, frames, new windows, downloads).
fn build(
    app: &tauri::AppHandle,
    window: &tauri::Window,
    #[cfg(target_os = "linux")] layer: &gtk::Fixed,
    key: &str,
    place: Place,
    session: &Shared,
) -> Result<wry::WebView, String> {
    // the players' own storage, apart from the app's pages
    let dir = app.path().app_local_data_dir().map(|d| d.join("embed-webview")).ok();
    CONTEXT.with(|c| {
        let mut c = c.borrow_mut();
        if c.is_none() {
            *c = Some(wry::WebContext::new(dir));
        }
    });

    let opener = app.clone();
    let (s_nav, s_load) = (session.clone(), session.clone());
    let built = CONTEXT.with(|c| {
        let mut c = c.borrow_mut();
        let ctx = c.as_mut().expect("context made above");
        let builder = wry::WebViewBuilder::new_with_web_context(ctx)
            .with_id(key)
            .with_url("about:blank")
            .with_focused(false)
            .with_autoplay(true)
            .with_clipboard(false)
            .with_hotkeys_zoom(false)
            .with_devtools(false)
            .with_background_color((0, 0, 0, 255))
            .with_bounds(wry::Rect {
                position: wry::dpi::LogicalPosition::new(place.x, place.y).into(),
                size: wry::dpi::LogicalSize::new(place.width, place.height).into(),
            })
            .with_navigation_handler(move |to: String| guard(&s_nav, &to))
            .with_new_window_req_handler(move |to: String, _features| {
                let h = host_of(&to);
                match crate::links::checked_link(&to) {
                    Ok(_) if !may_open_outside(&to) => log_info!("embed", "the player asked for a window on another site; refused", host = h),
                    Ok(u) if browser_gate() => {
                        use tauri_plugin_opener::OpenerExt;
                        match opener.opener().open_url(u, None::<&str>) {
                            Ok(()) => log_info!("embed", "a link from the player opened in the system browser", host = h),
                            Err(_) => log_warn!("embed", "the system browser did not open a link from the player", host = h),
                        }
                    }
                    Ok(_) => log_info!("embed", "a second window request from the player in a row was dropped", host = h),
                    Err(_) => log_info!("embed", "the player asked for a window that is not a web page", host = h),
                }
                wry::NewWindowResponse::Deny
            })
            .with_on_page_load_handler(move |ev, to| {
                if !matches!(ev, wry::PageLoadEvent::Finished) {
                    return;
                }
                let Ok(mut s) = s_load.try_borrow_mut() else { return };
                if !s.loaded && host_of(&to) == s.host {
                    s.loaded = true;
                    log_info!("embed", "player loaded", kind = s.kind, host = s.host, ms = s.opened.elapsed().as_millis());
                }
            });
        #[cfg(not(target_os = "linux"))]
        let builder = builder.with_download_started_handler(|_, _| false);
        #[cfg(target_os = "macos")]
        let builder = {
            use wry::WebViewBuilderExtDarwin;
            builder.with_data_store_identifier(EMBED_STORE)
        };
        #[cfg(target_os = "linux")]
        {
            use wry::WebViewBuilderExtUnix;
            let _ = window;
            builder.build_gtk(layer)
        }
        #[cfg(not(target_os = "linux"))]
        {
            builder.build_as_child(window)
        }
    });
    let kind = session.borrow().kind;
    let view = match built {
        Ok(v) => v,
        Err(e) => {
            log_error!("embed", "the player's view could not be made", kind = kind, error = e);
            return Err(format!("The player's view could not be made: {e}"));
        }
    };
    #[cfg(target_os = "windows")]
    {
        let s_frame = session.clone();
        if let Err(e) = win::guard_frames(&view, move |to| guard(&s_frame, &to)) {
            // no player that could load other sites' frames; and the view
            // is not dropped while the window lives (see the top of the
            // file): left hidden on a blank page until the app exits
            log_error!("embed", "the player's frame guard could not be set", kind = kind, error = e);
            let _ = view.set_visible(false);
            let _ = view.load_url("about:blank");
            std::mem::forget(view);
            return Err(format!("The player's view could not be made: {e}"));
        }
    }
    #[cfg(target_os = "macos")]
    mac::no_popups(&view);
    Ok(view)
}

#[cfg(target_os = "windows")]
mod win {
    // WebView2 asks wry's navigation handler (NavigationStarting) for the
    // page only; frames navigate through FrameNavigationStarting, which wry
    // never hooks. Same shape as wry's own handler (webview2/mod.rs).

    use webview2_com::NavigationStartingEventHandler;
    use wry::WebViewExtWindows;

    /// Every frame of the view goes through `check` (true: may load).
    pub fn guard_frames(view: &wry::WebView, check: impl Fn(String) -> bool + 'static) -> Result<(), String> {
        let core = view.webview();
        let handler = NavigationStartingEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else {
                return Ok(());
            };
            let uri = {
                let mut uri = windows_core::PWSTR::null();
                unsafe { args.Uri(&mut uri)? };
                webview2_com::take_pwstr(uri)
            };
            let allow = check(uri);
            unsafe { args.SetCancel(!allow)? };
            Ok(())
        }));
        let mut token: i64 = 0;
        unsafe { core.add_FrameNavigationStarting(&handler, &mut token) }.map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use wry::WebViewExtMacOS;

    /// WKWebView lets a script open windows without a click on macOS (its
    /// default there, NO on iOS); a player may not.
    pub fn no_popups(view: &wry::WebView) {
        let wk = view.webview();
        unsafe { wk.configuration().preferences().setJavaScriptCanOpenWindowsAutomatically(false) };
    }
}

#[cfg(target_os = "linux")]
mod linux {
    // The overlay: GtkOverlay { page, GtkFixed (players) } in place of the
    // page in the window's box. The fixed layer lets input through where it
    // has no view (pass-through), so the page under it works as before.

    use std::cell::Cell;
    use std::rc::Rc;

    use gtk::prelude::*;
    use webkit2gtk::{PolicyDecisionExt, PolicyDecisionType, ResponsePolicyDecision, ResponsePolicyDecisionExt, WebViewExt};
    use wry::WebViewExtUnix;

    use super::{Embed, Place, Shared, EMBEDS};

    const OVERLAY: &str = "clovereye-embed-overlay";
    const LAYER: &str = "clovereye-embed-layer";

    /// The players' layer over the page in this window's box, made the
    /// first time, and the page itself.
    pub fn layer_for(vbox: &gtk::Box) -> Option<(gtk::Fixed, webkit2gtk::WebView)> {
        for child in vbox.children() {
            if let Ok(ov) = child.clone().downcast::<gtk::Overlay>() {
                if ov.widget_name() == OVERLAY {
                    let page = ov.child()?.downcast::<webkit2gtk::WebView>().ok()?;
                    let layer = ov.children().into_iter().find(|w| w.widget_name() == LAYER)?.downcast::<gtk::Fixed>().ok()?;
                    return Some((layer, page));
                }
            }
        }
        let children = vbox.children();
        let at = children.iter().position(|w| w.is::<webkit2gtk::WebView>())?;
        let page = children[at].clone().downcast::<webkit2gtk::WebView>().ok()?;
        let had_focus = page.has_focus();
        let ov = gtk::Overlay::new();
        ov.set_widget_name(OVERLAY);
        let layer = gtk::Fixed::new();
        layer.set_widget_name(LAYER);
        // `page` holds a reference: removing it from the box keeps it alive
        vbox.remove(&page);
        ov.add(&page);
        ov.add_overlay(&layer);
        ov.set_overlay_pass_through(&layer, true);
        vbox.pack_start(&ov, true, true, 0);
        vbox.reorder_child(&ov, at as i32);
        // a player asking for full screen fills its window: follow its size
        ov.connect_size_allocate(|ov, alloc| {
            let (w, h) = (alloc.width(), alloc.height());
            let ov = ov.downgrade();
            gtk::glib::idle_add_local_once(move || {
                if let Some(ov) = ov.upgrade() {
                    fill_full(&ov, w, h);
                }
            });
        });
        ov.show_all();
        // moving the page out of the box and back takes GTK's focus away
        if had_focus {
            page.grab_focus();
        }
        log_debug!("embed", "player layer made over the page");
        Some((layer, page))
    }

    /// The overlay a player's view is in (view → layer → overlay).
    pub fn overlay_of(e: &Embed) -> Option<gtk::Widget> {
        e.view.webview().parent()?.parent()
    }

    /// The players in full screen in this overlay's window fill it (w x h);
    /// the other windows' players stay as they are.
    fn fill_full(ov: &gtk::Overlay, w: i32, h: i32) {
        EMBEDS.with(|m| {
            let Ok(m) = m.try_borrow() else { return };
            for e in m.values() {
                if e.full.get() && overlay_of(e).is_some_and(|o| &o == ov.upcast_ref::<gtk::Widget>()) {
                    fill(e, w, h);
                }
            }
        });
    }

    fn fill(e: &Embed, w: i32, h: i32) {
        let v = e.view.webview();
        if let Some(layer) = v.parent().and_then(|p| p.downcast::<gtk::Fixed>().ok()) {
            layer.move_(&v, 0, 0);
        }
        v.set_size_request(w.max(1), h.max(1));
    }

    /// The page's width (logical pixels) beside a player view.
    pub fn page_width_of(view: &wry::WebView) -> Option<f64> {
        let ov = view.webview().parent()?.parent()?.downcast::<gtk::Overlay>().ok()?;
        Some(ov.child()?.allocated_width() as f64)
    }

    pub fn set_place(view: &wry::WebView, p: Place) {
        let v = view.webview();
        if let Some(layer) = v.parent().and_then(|p| p.downcast::<gtk::Fixed>().ok()) {
            layer.move_(&v, p.x, p.y);
        }
        v.set_size_request(p.width, p.height);
    }

    pub fn mute(view: &wry::WebView) {
        view.webview().set_is_muted(true);
    }

    /// No downloads from a player: the players' web context (theirs
    /// alone) cancels any. Once per context. The context is only looked at
    /// (a weak reference): it goes when the last player closes.
    pub fn no_downloads(view: &wry::WebView) {
        use webkit2gtk::{DownloadExt, WebContextExt};
        let Some(ctx) = view.webview().context() else { return };
        GUARDED.with(|g| {
            let g = g.borrow();
            if g.upgrade().as_ref() == Some(&ctx) {
                return;
            }
            ctx.connect_download_started(|_, d| {
                d.cancel();
                log_info!("embed", "a download from the player was refused");
            });
            g.set(Some(&ctx));
        });
    }

    thread_local! {
        /// The players' WebKit context whose downloads are refused.
        static GUARDED: std::cell::RefCell<gtk::glib::WeakRef<webkit2gtk::WebContext>> = std::cell::RefCell::new(gtk::glib::WeakRef::new());
    }

    /// Whether the players' WebKit context is still alive (the self-test
    /// checks it goes with the last player).
    #[cfg(debug_assertions)]
    pub fn context_alive() -> bool {
        GUARDED.with(|g| g.borrow().upgrade().is_some())
    }

    /// Load failures, a crashed player page, full screen; and responses
    /// WebKit cannot show (a download) are refused.
    pub fn watch(view: &wry::WebView, session: &Shared, full: Rc<Cell<bool>>, key: String) {
        let v = view.webview();
        // the kind of what plays now (a kept view plays one after another)
        let s = session.clone();
        let kind = move || s.try_borrow().map(|s| s.kind).unwrap_or("other");
        let (kind1, kind2, kind3, kind4) = (kind.clone(), kind.clone(), kind.clone(), kind);
        // wry answers navigation decisions; responses come here
        v.connect_decide_policy(|_, decision, kind| {
            if kind != PolicyDecisionType::Response {
                return false;
            }
            if let Some(r) = decision.downcast_ref::<ResponsePolicyDecision>() {
                if !r.is_mime_type_supported() {
                    decision.ignore();
                    log_info!("embed", "a file the player would download was refused");
                    return true;
                }
            }
            false
        });
        let s = session.clone();
        v.connect_load_failed(move |_, _ev, uri, err| {
            let what = match err.kind::<webkit2gtk::NetworkError>() {
                Some(webkit2gtk::NetworkError::Cancelled) => return false,
                Some(k) => format!("network:{k:?}"),
                None => match err.kind::<webkit2gtk::PolicyError>() {
                    Some(webkit2gtk::PolicyError::FrameLoadInterruptedByPolicyChange) => return false,
                    Some(k) => format!("policy:{k:?}"),
                    None => "other".into(),
                },
            };
            let player = s.try_borrow().map(|s| s.host.clone()).unwrap_or_default();
            log_warn!("embed", "the player's page did not load", kind = kind1(), host = super::host_of(uri), error = what, player = player);
            false
        });
        v.connect_web_process_terminated(move |_, reason| {
            log_warn!("embed", "the player's page died", kind = kind2(), why = format!("{reason:?}"));
        });
        let (f1, f2) = (full.clone(), full);
        let k1 = key.clone();
        v.connect_enter_fullscreen(move |v| {
            f1.set(true);
            if let Some(ov) = v.parent().and_then(|p| p.parent()) {
                let (w, h) = (ov.allocated_width(), ov.allocated_height());
                EMBEDS.with(|m| {
                    if let Some(e) = m.try_borrow().ok().as_ref().and_then(|m| m.get(&k1)) {
                        fill(e, w, h);
                    }
                });
            }
            log_info!("embed", "player in full screen", kind = kind3());
            false
        });
        v.connect_leave_fullscreen(move |_| {
            f2.set(false);
            EMBEDS.with(|m| {
                if let Some(e) = m.try_borrow().ok().as_ref().and_then(|m| m.get(&key)) {
                    set_place(&e.view, e.place);
                }
            });
            log_info!("embed", "player left full screen", kind = kind4());
            false
        });
    }
}

/// The debug-only check of the player in the real app (Linux):
///   CLOVEREYE_EMBED_SELFTEST=<embed address>
///   CLOVEREYE_EMBED_SELFTEST_OUT=<folder for the results and pictures>
/// After start-up the main window's page opens the player through the UI's
/// own code (embeds.js, bridge.js, the commands); after ~10 s the player's
/// video is played muted and its time, size and error text read; the
/// player's own snapshot and the window are saved as PNG; a dialog is
/// opened over it (the view must hide) and closed (shown again); full
/// screen is asked for and left; the player is closed; the app exits.
#[cfg(any(not(debug_assertions), not(target_os = "linux")))]
pub mod selftest {
    pub fn muted() -> bool {
        false
    }
    pub fn keep_views() -> bool {
        false
    }
    pub fn start(_app: &tauri::AppHandle) {}
}

#[cfg(all(debug_assertions, target_os = "linux"))]
pub mod selftest {
    use std::path::PathBuf;
    use std::time::Duration;

    use gtk::prelude::*;
    use tauri::Manager;
    use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebViewExt};
    use wry::WebViewExtUnix;

    use super::{EMBEDS, PARKED};

    pub fn muted() -> bool {
        std::env::var_os("CLOVEREYE_EMBED_SELFTEST").is_some()
    }

    /// CLOVEREYE_EMBED_SELFTEST_KEEP=1: closed views are kept for the
    /// window's next player, as on Windows (that path, tried here).
    pub fn keep_views() -> bool {
        muted() && std::env::var_os("CLOVEREYE_EMBED_SELFTEST_KEEP").is_some()
    }

    fn out() -> PathBuf {
        std::env::var_os("CLOVEREYE_EMBED_SELFTEST_OUT").map(PathBuf::from).unwrap_or_else(std::env::temp_dir)
    }

    fn write(name: &str, text: &str) {
        let _ = std::fs::create_dir_all(out());
        let _ = std::fs::write(out().join(name), text);
        eprintln!("[embed selftest] {name}: {text}");
    }

    /// Runs `f` on the main thread and waits for its answer.
    async fn main<T: Send + 'static>(app: &tauri::AppHandle, f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
        super::on_main(app, f).await.ok()
    }

    /// Script in the player's page, its answer (JSON) as text.
    async fn player_js(app: &tauri::AppHandle, js: &'static str) -> String {
        let (tx, rx) = tokio::sync::oneshot::channel::<String>();
        let tx = std::sync::Mutex::new(Some(tx));
        let sent = main(app, move || {
            EMBEDS.with(|m| {
                let m = m.borrow();
                let Some(e) = m.get("embed-main") else { return false };
                e.view
                    .evaluate_script_with_callback(js, move |r| {
                        if let Some(tx) = tx.lock().unwrap().take() {
                            let _ = tx.send(r);
                        }
                    })
                    .is_ok()
            })
        })
        .await
        .unwrap_or(false);
        if !sent {
            return "\"no player\"".into();
        }
        tokio::time::timeout(Duration::from_secs(5), rx).await.ok().and_then(|r| r.ok()).unwrap_or_else(|| "\"no answer\"".into())
    }

    /// The player's own picture of itself (WebKit's snapshot) as PNG.
    async fn snapshot(app: &tauri::AppHandle, name: &'static str) {
        let path = out().join(name);
        let (tx, rx) = tokio::sync::oneshot::channel::<String>();
        let ok = main(app, move || {
            EMBEDS.with(|m| {
                let m = m.borrow();
                let Some(e) = m.get("embed-main") else { return false };
                e.view.webview().snapshot(SnapshotRegion::Visible, SnapshotOptions::NONE, None::<&gtk::gio::Cancellable>, move |res| {
                    let msg = match res {
                        Ok(s) => match gtk::cairo::ImageSurface::try_from(s) {
                            Ok(img) => {
                                let (w, h) = (img.width(), img.height());
                                match gtk::gdk::pixbuf_get_from_surface(&img, 0, 0, w, h).map(|p| p.savev(&path, "png", &[])) {
                                    Some(Ok(())) => format!("{w}x{h}"),
                                    _ => "save failed".into(),
                                }
                            }
                            Err(_) => "not an image".into(),
                        },
                        Err(e) => format!("snapshot failed: {e}"),
                    };
                    let _ = tx.send(msg);
                });
                true
            })
        })
        .await
        .unwrap_or(false);
        let msg = if ok { tokio::time::timeout(Duration::from_secs(5), rx).await.ok().and_then(|r| r.ok()).unwrap_or_else(|| "no answer".into()) } else { "no player".into() };
        write(&format!("{name}.txt"), &msg);
    }

    /// The whole window as the X server has it (X11 only: GDK_BACKEND=x11).
    async fn window_shot(app: &tauri::AppHandle, name: &'static str) {
        let path = out().join(name);
        let Some(win) = app.get_webview_window("main") else { return };
        let msg = main(app, move || {
            let Ok(gw) = win.gtk_window() else { return "no window".to_string() };
            let Some(gdkw) = gw.window() else { return "not realized".into() };
            let (w, h) = (gdkw.width(), gdkw.height());
            match gdkw.pixbuf(0, 0, w, h).map(|p| p.savev(&path, "png", &[])) {
                Some(Ok(())) => format!("{w}x{h}"),
                _ => "capture failed (Wayland cannot be read; run with GDK_BACKEND=x11)".into(),
            }
        })
        .await
        .unwrap_or_default();
        write(&format!("{name}.txt"), &msg);
    }

    /// The player's state on the Rust side: open, shown, full, its place
    /// and its widget's allocation (and the window's page beside it).
    async fn state(app: &tauri::AppHandle) -> String {
        main(app, || {
            EMBEDS.with(|m| {
                let m = m.borrow();
                let Some(e) = m.get("embed-main") else { return "{\"open\":false}".to_string() };
                let v = e.view.webview();
                let a = v.allocation();
                let page = super::linux::page_width_of(&e.view).unwrap_or(0.0);
                let fs = v.toplevel().and_then(|t| t.window()).map(|w| w.state().contains(gtk::gdk::WindowState::FULLSCREEN)).unwrap_or(false);
                format!(
                    "{{\"open\":true,\"visible\":{},\"widget_visible\":{},\"full\":{},\"window_fullscreen\":{},\"place\":[{},{},{},{}],\"alloc\":[{},{},{},{}],\"page_width\":{}}}",
                    e.visible,
                    v.is_visible(),
                    e.full.get(),
                    fs,
                    e.place.x,
                    e.place.y,
                    e.place.width,
                    e.place.height,
                    a.x(),
                    a.y(),
                    a.width(),
                    a.height(),
                    page
                )
            })
        })
        .await
        .unwrap_or_default()
    }

    /// Which windows have a player (and a kept view), the windows open,
    /// and whether the players' WebKit context is alive.
    async fn keys(app: &tauri::AppHandle) -> String {
        let (mut players, mut parked, context) = main(app, || {
            (
                EMBEDS.with(|m| m.borrow().keys().cloned().collect::<Vec<_>>()),
                PARKED.with(|m| m.borrow().keys().cloned().collect::<Vec<_>>()),
                super::linux::context_alive(),
            )
        })
        .await
        .unwrap_or_default();
        players.sort();
        parked.sort();
        let mut windows: Vec<String> = app.webview_windows().into_keys().collect();
        windows.sort();
        format!("{{\"players\":{players:?},\"parked\":{parked:?},\"windows\":{windows:?},\"context_alive\":{context}}}")
    }

    fn page_eval(app: &tauri::AppHandle, js: &str) {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.eval(js);
        }
    }

    pub fn start(app: &tauri::AppHandle) {
        let Some(src) = std::env::var("CLOVEREYE_EMBED_SELFTEST").ok().filter(|s| !s.is_empty()) else { return };
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let pause = |s: u64| tokio::time::sleep(Duration::from_millis(s));
            pause(6000).await;
            // the UI's own player, as a post's Embed button opens it
            let open = format!(
                "(async () => {{ try {{ const b = await import('./js/bridge.js'); const e = await import('./js/embeds.js'); \
                 const bridge = b.createBridge({{ tauri: window.__TAURI__ }}); \
                 window.__ceSelfPlayer = e.createEmbedPlayer({{ openLink: () => {{}}, native: bridge.embed }}); \
                 window.__ceSelfPlayer.open({{ kind: 'youtube', label: 'YouTube', src: {src:?}, ratio: '16 / 9' }}, 'https://youtu.be/selftest'); \
                 document.title = 'selftest: opened'; }} catch (err) {{ document.title = 'selftest: ' + err; }} }})()"
            );
            page_eval(&app, &open);
            pause(12000).await;
            write("1-state.json", &state(&app).await);
            // the IPC is not there in the player's page; then play, muted
            let probe = "JSON.stringify({ tauri: typeof window.__TAURI__, internals: typeof window.__TAURI_INTERNALS__, ipc: typeof window.ipc, referrer: document.referrer, video: !!document.querySelector('video'), error: (document.querySelector('.ytp-error') || {}).innerText || '' })";
            write("2-isolation.json", &player_js(&app, probe).await);
            let play = "(() => { const v = document.querySelector('video'); if (!v) return JSON.stringify({ video: false }); v.muted = true; v.play().catch(() => {}); return JSON.stringify({ video: true, t: v.currentTime, w: v.videoWidth, h: v.videoHeight, paused: v.paused }); })()";
            write("3-play-a.json", &player_js(&app, play).await);
            pause(4000).await;
            let read = "(() => { const v = document.querySelector('video'); if (!v) return JSON.stringify({ video: false }); const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : {}; return JSON.stringify({ video: true, t: v.currentTime, w: v.videoWidth, h: v.videoHeight, paused: v.paused, frames: q.totalVideoFrames || 0, error: (document.querySelector('.ytp-error') || {}).innerText || '' }); })()";
            write("4-play-b.json", &player_js(&app, read).await);
            snapshot(&app, "5-player-snapshot.png").await;
            window_shot(&app, "6-window-playing.png").await;
            // a dialog over the page: the view hides, a note shows
            page_eval(&app, "(() => { const d = document.createElement('dialog'); d.id = 'selftest-dialog'; d.textContent = 'A dialog over the player'; document.body.append(d); d.showModal(); })()");
            pause(1500).await;
            write("7-state-dialog.json", &state(&app).await);
            window_shot(&app, "8-window-dialog.png").await;
            page_eval(&app, "(() => { const d = document.getElementById('selftest-dialog'); d.close(); d.remove(); })()");
            pause(1500).await;
            write("9-state-after-dialog.json", &state(&app).await);
            // full screen from inside the player (as its own button asks)
            let fs = "(() => { const el = document.querySelector('#movie_player') || document.querySelector('video') || document.documentElement; try { const p = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen(); if (p && p.catch) p.catch((e) => { window.__ceFs = String(e); }); } catch (e) { window.__ceFs = String(e); } return 'asked'; })()";
            write("10-fullscreen-ask.json", &player_js(&app, fs).await);
            pause(2500).await;
            write("11-state-fullscreen.json", &state(&app).await);
            write("11b-fullscreen-page.json", &player_js(&app, "JSON.stringify({ element: !!document.fullscreenElement, err: window.__ceFs || '', w: innerWidth, h: innerHeight })").await);
            window_shot(&app, "12-window-fullscreen.png").await;
            let _ = player_js(&app, "(() => { if (document.fullscreenElement) document.exitFullscreen(); return 'left'; })()").await;
            pause(2500).await;
            write("13-state-left-fullscreen.json", &state(&app).await);
            window_shot(&app, "14-window-left-fullscreen.png").await;
            // the window resized: the player follows its box
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_size(tauri::LogicalSize::new(1000.0, 700.0));
            }
            pause(2000).await;
            write("15-state-resized.json", &state(&app).await);
            window_shot(&app, "16-window-resized.png").await;
            // the guard: another site in the player's page or in a frame of
            // it is refused (.invalid: never a real host); a window that is
            // not a web page is refused (nothing opens)
            let _ = player_js(&app, "(() => { location.href = 'https://example.invalid/'; return 'nav'; })()").await;
            pause(1500).await;
            let _ = player_js(&app, "(() => { const f = document.createElement('iframe'); f.src = 'https://frames.invalid/'; document.body.append(f); return 'frame'; })()").await;
            let _ = player_js(&app, "(() => { window.open('ftp://example.invalid/x'); return 'window'; })()").await;
            pause(1500).await;
            write("15b-guard.json", &player_js(&app, "JSON.stringify({ host: location.host, video: !!document.querySelector('video') })").await);
            // another embed while one plays: the view is replaced
            let again = format!("window.__ceSelfPlayer.open({{ kind: 'youtube', label: 'YouTube', src: {:?}, ratio: '16 / 9' }}, 'https://youtu.be/selftest-2')", format!("{src}&start=30"));
            page_eval(&app, &again);
            pause(9000).await;
            let _ = player_js(&app, play).await;
            pause(2000).await;
            write("15c-replaced.json", &player_js(&app, read).await);
            write("15d-state-replaced.json", &state(&app).await);
            // closed from the page (the player's Close button)
            page_eval(&app, "document.querySelector('.embed-player [data-key=\"embed-close\"]')?.click()");
            pause(1500).await;
            write("17-state-closed.json", &state(&app).await);
            write("17a-players-closed.json", &keys(&app).await);
            window_shot(&app, "18-window-closed.png").await;
            // opened again after the close (a kept view is reused) and
            // closed again
            page_eval(&app, &again);
            pause(9000).await;
            let _ = player_js(&app, play).await;
            pause(2000).await;
            write("18b-reopened.json", &player_js(&app, read).await);
            write("18c-state-reopened.json", &state(&app).await);
            page_eval(&app, "document.querySelector('.embed-player [data-key=\"embed-close\"]')?.click()");
            pause(1500).await;
            write("18d-players-closed-again.json", &keys(&app).await);
            let title = app.get_webview_window("main").and_then(|w| w.title().ok()).unwrap_or_default();
            write("19-page-title.txt", &title);
            // a second window with its own player, destroyed: the player
            // goes with it, the main window stays
            let label = crate::extra::open_window(app.clone(), "%5B%5D".into()).await.unwrap_or_default();
            pause(6000).await;
            if let Some(w) = app.get_webview_window(&label) {
                let _ = w.eval(&open);
            }
            pause(6000).await;
            write("20-players-two-windows.json", &keys(&app).await);
            if let Some(w) = app.get_webview_window(&label) {
                let _ = w.destroy();
            }
            pause(2000).await;
            write("21-players-after-destroy.json", &keys(&app).await);
            log_info!("embed", "selftest done");
            pause(500).await;
            app.exit(0);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_https_on_the_embed_hosts_opens() {
        for ok in [
            "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0",
            "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&start=65",
            "https://player.vimeo.com/video/76979871?dnt=1&autoplay=1",
            "https://streamable.com/e/moo2x?autoplay=1",
            "https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fa%2Fb&auto_play=true",
        ] {
            assert!(checked_src(ok).is_ok(), "{ok}");
        }
        for bad in [
            "",
            "http://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
            "https://www.youtube.com/embed/dQw4w9WgXcQ",
            "https://youtube-nocookie.com/embed/dQw4w9WgXcQ",
            "https://www.youtube-nocookie.com.evil.org/embed/x",
            "https://evil.org/?https://www.youtube-nocookie.com/embed/x",
            "https://user@www.youtube-nocookie.com/embed/x",
            "https://www.youtube-nocookie.com:8443/embed/x",
            "https://www.youtube-nocookie.com/",
            "https://www.youtube-nocookie.com",
            "https://www.youtube-nocookie.com/embed/a b",
            "https://www.youtube-nocookie.com/embed/a\nb",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "about:blank",
            "data:text/html,x",
        ] {
            assert!(checked_src(bad).is_err(), "{bad}");
        }
        assert!(checked_src(&format!("https://streamable.com/e/{}", "x".repeat(MAX_SRC))).is_err());
    }

    #[test]
    fn the_player_moves_only_around_the_embed_hosts() {
        for ok in ["about:blank", "about:srcdoc", "https://www.youtube-nocookie.com/embed/x?autoplay=1", "https://player.vimeo.com/video/1", "https://w.soundcloud.com/player/?url=x"] {
            assert!(may_navigate(ok), "{ok}");
        }
        for no in [
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://googleads.g.doubleclick.net/pagead/x",
            "https://accounts.google.com/",
            "http://www.youtube-nocookie.com/embed/x",
            "https://www.youtube-nocookie.com:444/embed/x",
            "https://a:b@player.vimeo.com/video/1",
            "about:config",
            "javascript:alert(1)",
            "data:text/html,x",
            "file:///etc/passwd",
            "tauri://localhost/index.html",
            "not an address",
        ] {
            assert!(!may_navigate(no), "{no}");
        }
    }

    #[test]
    fn only_the_embed_sites_own_pages_open_in_the_browser() {
        for ok in [
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://youtube.com/channel/x",
            "https://m.youtube.com/watch?v=x",
            "https://youtu.be/dQw4w9WgXcQ",
            "https://vimeo.com/76979871",
            "https://soundcloud.com/a/b",
            "https://streamable.com/moo2x",
            "https://www.youtube-nocookie.com/embed/x",
        ] {
            assert!(may_open_outside(ok), "{ok}");
        }
        for no in [
            "https://googleads.g.doubleclick.net/pagead/aclk?x=1",
            "https://evil.org/",
            "https://notyoutube.com/",
            "https://youtube.com.evil.org/",
            "https://evilyoutube.com/",
            "https://.youtube.com/",
            "http://www.youtube.com/watch?v=x",
            "https://www.youtube.com:8443/watch?v=x",
            "https://a:b@www.youtube.com/",
            "ftp://youtube.com/x",
            "javascript:alert(1)",
            "not an address",
        ] {
            assert!(!may_open_outside(no), "{no}");
        }
    }

    #[test]
    fn a_new_scale_places_the_view_again() {
        let p = Place { x: 16, y: 500, width: 478, height: 269 };
        assert!(!needs_place(p, 1.5, p, 1.5));
        // the window moved to a screen of another scale: same logical place
        assert!(needs_place(p, 1.5, p, 1.0));
        assert!(needs_place(p, 1.0, Place { y: 501, ..p }, 1.0));
    }

    #[test]
    fn keys_are_per_window_and_safe() {
        assert_eq!(key_for("main"), "embed-main");
        assert_eq!(key_for("w-12"), "embed-w-12");
        assert_eq!(key_for("w-1/../x y"), "embed-w-1____x_y");
        assert_eq!(key_for(&"w".repeat(100)).len(), "embed-".len() + 48);
        assert!(own_window("main") && own_window("w-3"));
        assert!(!own_window("post") && !own_window("post-agent") && !own_window("embed-main") && !own_window("mainx"));
    }

    #[test]
    fn kinds_and_hosts_for_the_log() {
        assert_eq!(kind_of("www.youtube-nocookie.com"), "youtube");
        assert_eq!(kind_of("w.soundcloud.com"), "soundcloud");
        assert_eq!(kind_of("example.org"), "other");
        assert_eq!(host_of("https://googleads.g.doubleclick.net/pagead/id?secret=1"), "googleads.g.doubleclick.net");
        assert_eq!(host_of("nonsense"), "(none)");
    }

    #[test]
    fn the_box_follows_the_page_zoom() {
        let r = Rect { x: 16.0, y: 400.4, width: 478.0, height: 268.9, view_width: 1280.0 };
        assert_eq!(placed(r, 1280.0), Some(Place { x: 16, y: 400, width: 478, height: 269 }));
        // a page zoomed to 125 %: 1024 CSS pixels over 1280 logical ones
        let z = Rect { view_width: 1024.0, ..r };
        assert_eq!(placed(z, 1280.0), Some(Place { x: 20, y: 501, width: 598, height: 336 }));
        // the page's width unknown: 1
        assert_eq!(placed(Rect { view_width: 0.0, ..r }, 1280.0), placed(r, 1280.0));
        assert_eq!(placed(r, 0.0), placed(r, 1280.0));
        // not a box
        for bad in [Rect { width: 0.0, ..r }, Rect { height: f64::NAN, ..r }, Rect { x: f64::INFINITY, ..r }, Rect { width: 1e9, ..r }] {
            assert_eq!(placed(bad, 1280.0), None);
        }
    }

    #[test]
    fn the_rect_reads_from_the_page() {
        let r: Rect = serde_json::from_str(r#"{"x":16,"y":500,"width":480,"height":270,"viewWidth":1280}"#).unwrap();
        assert_eq!(r, Rect { x: 16.0, y: 500.0, width: 480.0, height: 270.0, view_width: 1280.0 });
        // the page's pixel ratio comes too (embed-model.js rectFor); not read here
        let r: Rect = serde_json::from_str(r#"{"x":16,"y":500,"width":480,"height":270,"viewWidth":1280,"ratio":1.5}"#).unwrap();
        assert_eq!(r.view_width, 1280.0);
        let r: Rect = serde_json::from_str(r#"{"x":1,"y":2,"width":3,"height":4}"#).unwrap();
        assert_eq!(r.view_width, 0.0);
    }
}
