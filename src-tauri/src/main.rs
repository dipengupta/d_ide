#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "macos")]
mod menu;
mod project;
mod quit;
mod terminal;

use tauri::{Manager, RunEvent};

/// What the window needs to know at startup.
#[derive(serde::Serialize)]
struct Startup {
    /// The folder given on the command line.
    project: Option<String>,
    /// Set by `D_IDE_BENCH=1`: run the terminal measurements, print, and quit.
    bench: bool,
}

#[tauri::command]
fn startup() -> Startup {
    let project = std::env::args()
        .nth(1)
        .and_then(|p| std::fs::canonicalize(p).ok())
        .filter(|p| p.is_dir());
    Startup {
        project: project.map(|p| p.to_string_lossy().into_owned()),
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
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let config = app.path().app_config_dir()?;
            app.manage(project::Projects::new(config));
            #[cfg(target_os = "macos")]
            {
                menu::set(app)?;
                quit::ask_before_quitting(app.handle())?;
            }
            Ok(())
        })
        .manage(terminal::Terminals::default())
        .invoke_handler(tauri::generate_handler![
            startup,
            bench_done,
            quit::set_unsaved,
            project::recent_projects,
            project::forget_project,
            project::open_project,
            project::list_dir,
            project::pad_location,
            project::git_status,
            project::read_file,
            project::read_picture,
            project::write_file,
            project::compose_files,
            project::compose_project,
            project::compose_containers,
            terminal::term_open,
            terminal::term_write,
            terminal::term_ack,
            terminal::term_resize,
            terminal::term_close,
            terminal::term_busy,
        ])
        .build(tauri::generate_context!())
        .expect("could not start d_ide")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<terminal::Terminals>().close_all();
            }
        });
}
