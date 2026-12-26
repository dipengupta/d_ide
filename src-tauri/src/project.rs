use std::path::{Path, PathBuf};
use std::sync::Mutex;

use dide_core::docker::{self, Container};
use dide_core::files::{self, Entry, FileContent, SaveResult};
use dide_core::git::{self, Status};
use dide_core::pads;
use dide_core::projects::{Recent, Recents};
use dide_core::watch::{Changes, ProjectWatcher};
use tauri::ipc::Channel;
use tauri::State;

pub struct Projects {
    recents: Mutex<Recents>,
    watcher: Mutex<Option<ProjectWatcher>>,
    pads: PathBuf,
}

impl Projects {
    pub fn new(config_dir: PathBuf) -> Self {
        Projects {
            recents: Mutex::new(Recents::new(config_dir.join("projects.json"))),
            watcher: Mutex::default(),
            pads: config_dir.join("pads"),
        }
    }
}

type Answer<T> = Result<T, String>;

fn text(error: anyhow::Error) -> String {
    format!("{error:#}")
}

#[derive(serde::Serialize)]
pub struct Opened {
    root: String,
    name: String,
    /// Set when the project opened but cannot update by itself.
    warning: Option<String>,
}

// All of these touch the disk, so none may run on the window's own thread.

#[tauri::command(async)]
pub fn recent_projects(projects: State<Projects>) -> Vec<Recent> {
    projects.recents.lock().unwrap().list()
}

#[tauri::command(async)]
pub fn forget_project(projects: State<Projects>, path: String) -> Answer<()> {
    projects.recents.lock().unwrap().remove(&path).map_err(text)
}

#[tauri::command(async)]
pub fn open_project(
    projects: State<Projects>,
    path: String,
    changes: Channel<Changes>,
) -> Answer<Opened> {
    let root = std::fs::canonicalize(&path).map_err(|e| format!("Could not open {path}: {e}"))?;
    if !root.is_dir() {
        return Err(format!("{path} is not a folder"));
    }
    let name = root
        .file_name()
        .map_or("/".into(), |n| n.to_string_lossy().into_owned());
    let shown = root.to_string_lossy().into_owned();

    let watcher = ProjectWatcher::start(root, move |c| drop(changes.send(c)));
    let mut warning = watcher
        .as_ref()
        .err()
        .map(|e| format!("Live updates are off: {e:#}"));
    *projects.watcher.lock().unwrap() = watcher.ok();
    if let Err(e) = projects.recents.lock().unwrap().add(&shown) {
        warning.get_or_insert(format!("Could not remember this project: {e:#}"));
    }
    Ok(Opened {
        root: shown,
        name,
        warning,
    })
}

#[tauri::command(async)]
pub fn list_dir(projects: State<Projects>, root: String, dir: String) -> Answer<Vec<Entry>> {
    if let Some(watcher) = &*projects.watcher.lock().unwrap() {
        watcher.watch_dir(&dir);
    }
    files::list_dir(Path::new(&root), &dir).map_err(text)
}

/// Read and saved with [`read_file`] and [`write_file`]. It need not exist yet.
#[derive(serde::Serialize)]
pub struct Pad {
    root: String,
    path: String,
}

#[tauri::command]
pub fn pad_location(projects: State<Projects>, project: String) -> Pad {
    Pad {
        root: projects.pads.to_string_lossy().into_owned(),
        path: pads::file_name(&project),
    }
}

#[tauri::command(async)]
pub fn git_status(root: String) -> Answer<Option<Status>> {
    git::status(Path::new(&root)).map_err(text)
}

#[tauri::command(async)]
pub fn read_file(root: String, path: String) -> Answer<FileContent> {
    files::read_file(Path::new(&root), &path).map_err(text)
}

#[tauri::command(async)]
pub fn read_picture(root: String, path: String) -> Answer<tauri::ipc::Response> {
    files::read_picture(Path::new(&root), &path)
        .map(tauri::ipc::Response::new)
        .map_err(text)
}

#[tauri::command(async)]
pub fn write_file(
    root: String,
    path: String,
    text: String,
    crlf: bool,
    expected: Option<String>,
) -> Answer<SaveResult> {
    files::write_file(Path::new(&root), &path, &text, crlf, expected.as_deref()).map_err(self::text)
}

#[tauri::command(async)]
pub fn compose_files(root: String) -> Vec<String> {
    docker::find(Path::new(&root))
}

#[tauri::command(async)]
pub fn compose_project(root: String, file: String) -> Answer<docker::Project> {
    docker::load(Path::new(&root), &file).map_err(text)
}

#[tauri::command(async)]
pub fn compose_containers(project: String) -> Answer<Vec<Container>> {
    docker::containers(&project).map_err(text)
}
