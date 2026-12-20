// The model server CloverEye starts itself: llama.cpp's server
// (llama-server), with one of a few small models (ai-model.js
// SERVER_MODELS), on this computer only (127.0.0.1). The person presses
// Start in setup or Settings → Assistant; llama-server downloads the model
// from Hugging Face the first time (into its own cache), and CloverEye
// stops it when CloverEye quits. CloverEye never installs llama.cpp: when
// llama-server is not found, setup shows how to install it.

use std::collections::VecDeque;
use std::io::Read;
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::Manager;

/// The models CloverEye starts the server with (Hugging Face repo:quant),
/// and the name the server gives each (its --alias). The same list as
/// ui/js/ai-model.js SERVER_MODELS (tests/ai-model.test.mjs checks).
pub const STARTABLE: [(&str, &str); 6] = [
    ("ggml-org/gemma-3-1b-it-GGUF:Q4_K_M", "gemma-3-1b-it"),
    ("bartowski/Llama-3.2-3B-Instruct-GGUF:Q4_K_M", "llama-3.2-3b-instruct"),
    ("unsloth/Qwen3-4B-Instruct-2507-GGUF:Q4_K_M", "qwen3-4b-instruct"),
    ("ggml-org/gemma-3-4b-it-GGUF:Q4_K_M", "gemma-3-4b-it"),
    ("bartowski/Meta-Llama-3.1-8B-Instruct-GGUF:Q4_K_M", "llama-3.1-8b-instruct"),
    ("ggml-org/gemma-3-12b-it-GGUF:Q4_K_M", "gemma-3-12b-it"),
];

/// What the page shows when a start is refused.
const NOT_STARTABLE: &str = "That model is not one CloverEye starts.";
const NOT_INSTALLED: &str = "llama.cpp’s server (llama-server) is not installed on this computer.";

/// Lines of the server's output kept for the status (the last ones).
const TAIL_LINES: usize = 40;
/// How long the server may sit idle before it frees the model's memory
/// (it loads it again on the next question), where it can.
const SLEEP_IDLE_S: u32 = 600;

#[derive(Default)]
struct Tail {
    lines: VecDeque<String>,
    /// What the output last said it was doing: starting, downloading,
    /// loading, listening.
    phase: &'static str,
}

struct Managed {
    child: Child,
    model: String,
    alias: String,
    port: u16,
    started: Instant,
    out: Arc<Mutex<Tail>>,
    /// Set once the process has ended: its exit code (-1 unknown).
    exited: Option<i32>,
}

#[derive(Default)]
pub struct ServerState {
    managed: Mutex<Option<Managed>>,
    /// Held through a start, so two windows starting it at once (each
    /// does at launch) start one server.
    starting: Mutex<()>,
}

/// llama-server on this computer: the PATH first, then where Homebrew,
/// pip/cargo-style installs and winget put it (an app started from a menu
/// may not have those on its PATH).
pub fn find() -> Option<PathBuf> {
    let exe = if cfg!(windows) { "llama-server.exe" } else { "llama-server" };
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    for d in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
        dirs.push(PathBuf::from(d));
    }
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(PathBuf::from(home).join(".local/bin"));
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        dirs.push(PathBuf::from(local).join("Microsoft").join("WinGet").join("Links"));
    }
    dirs.into_iter().map(|d| d.join(exe)).find(|p| p.is_file())
}

/// The alias of a model CloverEye starts, or None for any other.
pub fn alias_of(model: &str) -> Option<&'static str> {
    STARTABLE.iter().find(|(m, _)| *m == model).map(|(_, a)| *a)
}

/// The server's arguments. `help`: its --help text, so a flag an older
/// build lacks is left out; `gpu`: the computer has a graphics card.
pub fn args(model: &str, alias: &str, port: u16, ctx: u32, help: &str, gpu: bool) -> Vec<String> {
    let mut a: Vec<String> = ["-hf", model, "--host", "127.0.0.1", "--port", &port.to_string(), "-c", &ctx.to_string(), "-np", "1", "--alias", alias].iter().map(|s| s.to_string()).collect();
    if help.contains("--no-webui") {
        a.push("--no-webui".into());
    }
    if help.contains("--sleep-idle-seconds") {
        a.extend(["--sleep-idle-seconds".into(), SLEEP_IDLE_S.to_string()]);
    }
    // Newer builds put what fits on the graphics card by themselves
    // (--fit, -ngl auto); older ones need to be told.
    if gpu && !help.contains("--fit") {
        a.extend(["-ngl".into(), "99".into()]);
    }
    a
}

/// What a line of the server's output says it is doing, if anything.
pub fn phase_of(line: &str) -> Option<&'static str> {
    let l = line.to_ascii_lowercase();
    if l.contains("listening on") || l.contains("server is listening") || l.contains("all slots are idle") {
        Some("listening")
    } else if l.contains("download") || l.contains("%|") || l.contains("% (") {
        Some("downloading")
    } else if l.contains("loading model") || l.contains("load_model") || l.contains("llama_model_load") || l.contains("load_tensors") {
        Some("loading")
    } else {
        None
    }
}

/// A line fit for the status and the log: no colour codes, no control
/// characters, 300 characters at most.
fn clean(line: &str) -> String {
    let mut out = String::new();
    let mut esc = false;
    for c in line.chars() {
        if esc {
            if c.is_ascii_alphabetic() {
                esc = false;
            }
            continue;
        }
        if c == '\u{1b}' {
            esc = true;
            continue;
        }
        if !c.is_control() {
            out.push(c);
        }
    }
    out.trim().chars().take(300).collect()
}

/// Reads one of the server's pipes into the tail, a line at a time (a
/// progress bar's \r counts as a line end).
fn read_into(mut pipe: impl Read + Send + 'static, out: Arc<Mutex<Tail>>) {
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut line = Vec::new();
        loop {
            let n = match pipe.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => n,
            };
            for &b in &buf[..n] {
                if b == b'\n' || b == b'\r' {
                    let text = clean(&String::from_utf8_lossy(&line));
                    line.clear();
                    if text.is_empty() {
                        continue;
                    }
                    let mut t = out.lock().unwrap();
                    if let Some(p) = phase_of(&text) {
                        t.phase = p;
                    }
                    // a progress bar redraws itself: keep only its latest
                    if t.lines.back().is_some_and(|l| l.contains('%') && text.contains('%') && l.get(..12) == text.get(..12)) {
                        t.lines.pop_back();
                    }
                    t.lines.push_back(text);
                    while t.lines.len() > TAIL_LINES {
                        t.lines.pop_front();
                    }
                } else if line.len() < 4096 {
                    line.push(b);
                }
            }
        }
    });
}

/// Whether something answers on the port (127.0.0.1).
fn port_taken(port: u16) -> bool {
    TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_millis(300)).is_ok()
}

/// llama-server's /health: "ready" (200), "loading" (503), or None
/// (nothing answers yet).
fn health(port: u16) -> Option<&'static str> {
    let a = ureq::AgentBuilder::new().timeout_connect(Duration::from_millis(300)).timeout_read(Duration::from_millis(800)).redirects(0).build();
    match a.get(&format!("http://127.0.0.1:{port}/health")).call() {
        Ok(_) => Some("ready"),
        Err(ureq::Error::Status(503, _)) => Some("loading"),
        Err(ureq::Error::Status(_, _)) => Some("ready"),
        Err(_) => None,
    }
}

/// The managed server's state for the page: { state: none | starting |
/// downloading | loading | ready | exited, model, alias, port, seconds,
/// code, tail, path }.
fn status(state: &ServerState) -> Value {
    let path = find().map(|p| p.to_string_lossy().into_owned());
    let (model, alias, port, seconds, exited, phase, tail) = {
        let mut g = state.managed.lock().unwrap();
        let Some(m) = g.as_mut() else {
            return json!({ "state": "none", "path": path });
        };
        if m.exited.is_none() {
            if let Ok(Some(s)) = m.child.try_wait() {
                m.exited = Some(s.code().unwrap_or(-1));
                log_warn!("ai", "model server stopped by itself", model = m.model, port = m.port, code = s.code().unwrap_or(-1), seconds = m.started.elapsed().as_secs());
            }
        }
        let t = m.out.lock().unwrap();
        let keep = if m.exited.is_some() { 12 } else { 3 };
        let tail: Vec<String> = t.lines.iter().rev().take(keep).rev().cloned().collect();
        (m.model.clone(), m.alias.clone(), m.port, m.started.elapsed().as_secs(), m.exited, t.phase, tail)
    };
    let st = if exited.is_some() {
        "exited"
    } else {
        match health(port) {
            Some("ready") => "ready",
            Some(_) => "loading",
            None if phase == "downloading" => "downloading",
            None if phase == "loading" || phase == "listening" => "loading",
            None => "starting",
        }
    };
    json!({ "state": st, "model": model, "alias": alias, "port": port, "seconds": seconds, "code": exited, "tail": tail, "path": path })
}

fn stop_locked(g: &mut Option<Managed>, why: &str) {
    if let Some(mut m) = g.take() {
        if m.exited.is_none() {
            let _ = m.child.kill();
            let _ = m.child.wait();
        }
        log_info!("ai", "model server stopped", model = m.model, port = m.port, why = why, seconds = m.started.elapsed().as_secs());
    }
}

/// Stops the server CloverEye started (quitting).
pub fn shutdown(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<ServerState>() {
        stop_locked(&mut state.managed.lock().unwrap(), "quit");
    }
}

fn start(state: &ServerState, model: &str, port: u16, ctx: u32, gpu: bool) -> Result<Value, String> {
    let alias = alias_of(model).ok_or(NOT_STARTABLE)?;
    if port < 1024 {
        return Err("Choose a port from 1024 to 65535.".into());
    }
    let ctx = ctx.clamp(2048, 32768);
    let _one = state.starting.lock().unwrap();
    {
        let mut g = state.managed.lock().unwrap();
        let same = g.as_mut().map(|m| m.exited.is_none() && matches!(m.child.try_wait(), Ok(None)) && m.model == model && m.port == port);
        match same {
            // already running with this model: nothing to do
            Some(true) => {
                drop(g);
                return Ok(status(state));
            }
            Some(false) => stop_locked(&mut g, "another model"),
            None => {}
        }
    }
    let path = find().ok_or(NOT_INSTALLED)?;
    if port_taken(port) {
        return Err(format!("Something else already listens on port {port}."));
    }
    let mut help_cmd = Command::new(&path);
    help_cmd.arg("--help");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        help_cmd.creation_flags(0x0800_0000);
    }
    let help = crate::diag::output_within(&mut help_cmd, Duration::from_secs(5)).map(|o| format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))).unwrap_or_default();
    let argv = args(model, alias, port, ctx, &help, gpu);
    let mut cmd = Command::new(&path);
    cmd.args(&argv).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        // no console window from a windowed app
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return Err(format!("The model server did not start: {e}")),
    };
    let out = Arc::new(Mutex::new(Tail { phase: "starting", ..Tail::default() }));
    if let Some(p) = child.stdout.take() {
        read_into(p, out.clone());
    }
    if let Some(p) = child.stderr.take() {
        read_into(p, out.clone());
    }
    log_info!("ai", "model server started", model = model, port = port, ctx = ctx, gpu = gpu, path = path.to_string_lossy(), args = argv.join(" "));
    *state.managed.lock().unwrap() = Some(Managed { child, model: model.to_string(), alias: alias.to_string(), port, started: Instant::now(), out, exited: None });
    Ok(status(state))
}

/// Starts llama.cpp's server with one of the models CloverEye knows.
/// `ctx`: the context in tokens (ai-model.js AI_CTX); `gpu`: there is a
/// graphics card to put the model on.
#[tauri::command]
pub async fn ai_server_start(app: tauri::AppHandle, model: String, port: u16, ctx: u32, gpu: bool) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<ServerState>();
        start(&state, &model, port, ctx, gpu).inspect_err(|e| log_warn!("ai", "model server not started", model = model, port = port, error = e))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What the server CloverEye started is doing, and where llama-server is.
#[tauri::command]
pub async fn ai_server_status(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || status(&app.state::<ServerState>())).await.map_err(|e| e.to_string())
}

/// Stops the server CloverEye started (the model's memory is freed).
#[tauri::command]
pub async fn ai_server_stop(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<ServerState>();
        stop_locked(&mut state.managed.lock().unwrap(), "asked");
        status(&state)
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_models_start() {
        assert_eq!(alias_of("ggml-org/gemma-3-4b-it-GGUF:Q4_K_M"), Some("gemma-3-4b-it"));
        assert_eq!(alias_of("evil/model"), None);
        assert_eq!(alias_of("--help"), None);
        let st = ServerState::default();
        assert!(start(&st, "evil/model", 8080, 8192, false).is_err());
        assert!(start(&st, "ggml-org/gemma-3-1b-it-GGUF:Q4_K_M", 80, 8192, false).is_err());
        assert!(st.managed.lock().unwrap().is_none());
    }

    #[test]
    fn arguments_follow_the_build() {
        let new = "--fit [on|off]\n--no-webui\n--sleep-idle-seconds SECONDS";
        let a = args("ggml-org/gemma-3-1b-it-GGUF:Q4_K_M", "gemma-3-1b-it", 8080, 8192, new, true);
        assert_eq!(a[..2], ["-hf", "ggml-org/gemma-3-1b-it-GGUF:Q4_K_M"]);
        assert!(a.windows(2).any(|w| w == ["--host", "127.0.0.1"]));
        assert!(a.windows(2).any(|w| w == ["-c", "8192"]));
        assert!(a.windows(2).any(|w| w == ["-np", "1"]));
        assert!(a.windows(2).any(|w| w == ["--alias", "gemma-3-1b-it"]));
        assert!(a.contains(&"--no-webui".to_string()));
        assert!(a.windows(2).any(|w| w == ["--sleep-idle-seconds", "600"]));
        assert!(!a.contains(&"-ngl".to_string()));
        // an older build: told to use the graphics card, no newer flags
        let old = args("ggml-org/gemma-3-1b-it-GGUF:Q4_K_M", "gemma-3-1b-it", 8080, 4096, "-ngl N", true);
        assert!(old.windows(2).any(|w| w == ["-ngl", "99"]));
        assert!(!old.contains(&"--no-webui".to_string()));
        assert!(!args("m", "a", 8080, 4096, "-ngl N", false).contains(&"-ngl".to_string()));
    }

    #[test]
    fn output_phases() {
        assert_eq!(phase_of("common_download_file_single: downloading from https://huggingface.co/..."), Some("downloading"));
        assert_eq!(phase_of("llama_model_load: loading model from ..."), Some("loading"));
        assert_eq!(phase_of("main: server is listening on http://127.0.0.1:8080"), Some("listening"));
        assert_eq!(phase_of("build: 1 (abc)"), None);
        assert_eq!(clean("\u{1b}[32mhello\u{1b}[0m\u{7}"), "hello");
    }
}
