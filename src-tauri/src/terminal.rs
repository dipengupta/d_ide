use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use dide_core::pty::{default_shell, Pty, PtyOptions};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

#[derive(Default)]
pub struct Terminals {
    next: AtomicU32,
    open: Mutex<HashMap<u32, Arc<Pty>>>,
}

impl Terminals {
    fn get(&self, id: u32) -> Option<Arc<Pty>> {
        self.open.lock().unwrap().get(&id).cloned()
    }

    /// Terminals where closing would stop something.
    pub fn busy(&self) -> Vec<u32> {
        let open = self.open.lock().unwrap();
        open.iter()
            .filter(|(_, pty)| pty.is_busy())
            .map(|(id, _)| *id)
            .collect()
    }

    pub fn close_all(&self) {
        self.open.lock().unwrap().clear();
    }
}

#[tauri::command]
pub fn term_open(
    terminals: State<Terminals>,
    cwd: String,
    command: Option<String>,
    cols: u16,
    rows: u16,
    output: Channel<InvokeResponseBody>,
    exit: Channel<u32>,
) -> Result<u32, String> {
    let pty = Pty::spawn(
        PtyOptions {
            cwd: cwd.into(),
            shell: default_shell(),
            command,
            cols,
            rows,
        },
        move |bytes| drop(output.send(InvokeResponseBody::Raw(bytes))),
        move |code| drop(exit.send(code)),
    )
    .map_err(|e| format!("{e:#}"))?;
    let id = terminals.next.fetch_add(1, Ordering::Relaxed);
    terminals.open.lock().unwrap().insert(id, Arc::new(pty));
    Ok(id)
}

// These stay synchronous on purpose: they return at once, and running them in
// call order is what keeps keystrokes in order. Calls for a terminal that has
// already closed are normal during shutdown, so they are ignored.

#[tauri::command]
pub fn term_write(terminals: State<Terminals>, id: u32, data: String) {
    if let Some(pty) = terminals.get(id) {
        let _ = pty.write(data);
    }
}

#[tauri::command]
pub fn term_ack(terminals: State<Terminals>, id: u32) {
    if let Some(pty) = terminals.get(id) {
        pty.ack();
    }
}

#[tauri::command]
pub fn term_resize(terminals: State<Terminals>, id: u32, cols: u16, rows: u16) {
    if let Some(pty) = terminals.get(id) {
        let _ = pty.resize(cols, rows);
    }
}

#[tauri::command]
pub fn term_close(terminals: State<Terminals>, id: u32) {
    terminals.open.lock().unwrap().remove(&id);
}

#[tauri::command]
pub fn term_busy(terminals: State<Terminals>) -> Vec<u32> {
    terminals.busy()
}
