//! ORBIT Studio backend: USB serial bridge and file output.
//!
//! The webview cannot open serial ports (WKWebView/WebView2 have no Web Serial),
//! so the device link lives here. A reader thread splits the stream into lines
//! and emits them to the UI in ~16 ms batches ("serial-lines"); "serial-closed"
//! fires when the device goes away.

use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

#[derive(Serialize)]
struct PortInfo {
    name: String,
    description: String,
    vid: Option<u16>,
    pid: Option<u16>,
    likely_orbit: bool,
}

struct Link {
    writer: Box<dyn serialport::SerialPort>,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
    name: String,
}

#[derive(Default)]
struct SerialState(Mutex<Option<Link>>);

fn close_link(link: &mut Link) {
    link.stop.store(true, Ordering::SeqCst);
    if let Some(t) = link.thread.take() {
        let _ = t.join();
    }
}

#[tauri::command]
fn list_ports() -> Result<Vec<PortInfo>, String> {
    let ports = serialport::available_ports().map_err(|e| e.to_string())?;
    let mut out: Vec<PortInfo> = ports
        .into_iter()
        // macOS lists every device twice (tty.* and cu.*); cu.* is the one to open
        .filter(|p| !p.port_name.starts_with("/dev/tty."))
        .map(|p| {
            let (description, vid, pid) = match &p.port_type {
                serialport::SerialPortType::UsbPort(u) => (
                    u.product.clone().or_else(|| u.manufacturer.clone()).unwrap_or_else(|| "USB serial".into()),
                    Some(u.vid),
                    Some(u.pid),
                ),
                serialport::SerialPortType::BluetoothPort => ("Bluetooth".into(), None, None),
                serialport::SerialPortType::PciPort => ("PCI".into(), None, None),
                serialport::SerialPortType::Unknown => ("Serial".into(), None, None),
            };
            // STMicroelectronics VCP / STM32duino CDC, Espressif, Raspberry Pi
            let likely_orbit = matches!(vid, Some(0x0483) | Some(0x303A) | Some(0x2E8A));
            PortInfo { name: p.port_name, description, vid, pid, likely_orbit }
        })
        .collect();
    out.sort_by_key(|p| (!p.likely_orbit, p.name.clone()));
    Ok(out)
}

#[tauri::command]
fn connect(app: AppHandle, state: State<'_, SerialState>, port: String, baud: Option<u32>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(mut old) = guard.take() {
        close_link(&mut old);
    }
    let mut sp = serialport::new(&port, baud.unwrap_or(115_200))
        .timeout(Duration::from_millis(20))
        .open()
        .map_err(|e| format!("{port}: {e}"))?;
    // USB CDC devices (STM32duino, TinyUSB) only send while DTR is asserted
    let _ = sp.write_data_terminal_ready(true);
    let _ = sp.write_request_to_send(true);
    let mut reader = sp.try_clone().map_err(|e| e.to_string())?;

    let stop = Arc::new(AtomicBool::new(false));
    let stop_r = stop.clone();
    let name = port.clone();
    let thread = std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut acc: Vec<u8> = Vec::with_capacity(8192);
        let mut batch: Vec<String> = Vec::new();
        let mut last_emit = Instant::now();
        let mut reason = String::from("closed");
        while !stop_r.load(Ordering::SeqCst) {
            match reader.read(&mut buf) {
                Ok(0) => {}
                Ok(n) => {
                    acc.extend_from_slice(&buf[..n]);
                    while let Some(i) = acc.iter().position(|&b| b == b'\n') {
                        let line: Vec<u8> = acc.drain(..=i).collect();
                        let s = String::from_utf8_lossy(&line).trim_end_matches(['\r', '\n']).to_string();
                        if !s.is_empty() {
                            batch.push(s);
                        }
                    }
                    if acc.len() > 65_536 {
                        acc.clear(); // no newline in 64 KB: not a text stream
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::TimedOut => {}
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(e) => {
                    reason = e.to_string();
                    break;
                }
            }
            if !batch.is_empty() && (last_emit.elapsed() >= Duration::from_millis(16) || batch.len() > 400) {
                let _ = app.emit("serial-lines", std::mem::take(&mut batch));
                last_emit = Instant::now();
            }
        }
        if !batch.is_empty() {
            let _ = app.emit("serial-lines", batch);
        }
        if !stop_r.load(Ordering::SeqCst) {
            let _ = app.emit("serial-closed", reason);
        }
    });

    *guard = Some(Link { writer: sp, stop, thread: Some(thread), name });
    Ok(())
}

#[tauri::command]
fn disconnect(state: State<'_, SerialState>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(mut link) = guard.take() {
        close_link(&mut link);
    }
    Ok(())
}

#[tauri::command]
fn connected_port(state: State<'_, SerialState>) -> Option<String> {
    state.0.lock().ok().and_then(|g| g.as_ref().map(|l| l.name.clone()))
}

#[tauri::command]
fn send(state: State<'_, SerialState>, text: String) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    let link = guard.as_mut().ok_or("not connected")?;
    let mut line = text.into_bytes();
    if line.last() != Some(&b'\n') {
        line.push(b'\n');
    }
    link.writer.write_all(&line).map_err(|e| e.to_string())?;
    link.writer.flush().map_err(|e| e.to_string())
}

#[derive(Deserialize)]
struct OutFile {
    path: String,
    content: String,
}

/// Reject absolute paths and `..` so generated files can only land inside `dir`.
fn safe_join(dir: &Path, rel: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel);
    if p.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(format!("refusing path {rel}"));
    }
    Ok(dir.join(p))
}

#[tauri::command]
fn write_files(dir: String, files: Vec<OutFile>) -> Result<usize, String> {
    let base = PathBuf::from(&dir);
    for f in &files {
        let target = safe_join(&base, &f.path)?;
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
        }
        std::fs::write(&target, f.content.as_bytes()).map_err(|e| format!("{}: {e}", target.display()))?;
    }
    Ok(files.len())
}

#[tauri::command]
fn write_bytes(path: String, bytes: Vec<u8>) -> Result<(), String> {
    std::fs::write(&path, bytes).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
fn write_text(path: String, text: String) -> Result<(), String> {
    std::fs::write(&path, text).map_err(|e| format!("{path}: {e}"))
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(SerialState::default())
        .invoke_handler(tauri::generate_handler![
            list_ports,
            connect,
            disconnect,
            connected_port,
            send,
            write_files,
            write_bytes,
            write_text
        ])
        .run(tauri::generate_context!())
        .expect("error while running ORBIT Studio");
}
