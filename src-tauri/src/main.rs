#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod terminal;

use tauri::{Manager, RunEvent};

/// What the window needs to know at startup.
#[derive(serde::Serialize)]
struct Startup {
    cwd: String,
    /// Set by `D_IDE_BENCH=1`: run the terminal measurements, print, and quit.
    bench: bool,
}

#[tauri::command]
fn startup() -> Startup {
    let cwd = std::env::args()
        .nth(1)
        .and_then(|p| std::fs::canonicalize(p).ok())
        .filter(|p| p.is_dir())
        .or_else(std::env::home_dir)
        .unwrap_or_else(|| "/".into());
    Startup {
        cwd: cwd.to_string_lossy().into_owned(),
        bench: std::env::var_os("D_IDE_BENCH").is_some(),
    }
}

#[tauri::command]
fn bench_done(app: tauri::AppHandle, report: String) {
    println!("{report}");
    app.exit(0);
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .manage(terminal::Terminals::default())
        .invoke_handler(tauri::generate_handler![
            startup,
            bench_done,
            terminal::term_open,
            terminal::term_write,
            terminal::term_ack,
            terminal::term_resize,
            terminal::term_close,
        ])
        .build(tauri::generate_context!())
        .expect("could not start d_ide")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<terminal::Terminals>().close_all();
            }
        });
}
