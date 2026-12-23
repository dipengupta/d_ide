//! Tells the UI which parts of a project changed on disk.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, Weak};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::Result;
use ignore::WalkBuilder;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;

use crate::git;

/// Changes are gathered this long, so a checkout is one update and not hundreds.
const GATHER: Duration = Duration::from_millis(120);

/// Linux needs one watch per folder and has a limit shared by all programs.
const MAX_WATCHED: usize = 10_000;

/// macOS watches a whole tree at once, for free.
const WATCHES_TREES: bool = cfg!(target_os = "macos");

/// Paths are relative to the project; "" is the project folder itself.
#[derive(Serialize, Debug, Default, Clone, PartialEq)]
pub struct Changes {
    /// Folders where something was added, removed or renamed.
    pub dirs: BTreeSet<String>,
    pub files: BTreeSet<String>,
    /// Events were lost: anything may have changed.
    pub all: bool,
    /// The repository itself changed, for example by a commit or checkout.
    pub git: bool,
}

type Shared = Mutex<RecommendedWatcher>;

/// Stops watching when dropped.
pub struct ProjectWatcher {
    root: PathBuf,
    watcher: Arc<Shared>,
}

impl ProjectWatcher {
    pub fn start(root: PathBuf, on_change: impl Fn(Changes) + Send + 'static) -> Result<Self> {
        let (tx, rx) = mpsc::channel();
        let mut watcher = notify::recommended_watcher(move |event| {
            let _ = tx.send(event);
        })?;
        let mode = if WATCHES_TREES {
            RecursiveMode::Recursive
        } else {
            RecursiveMode::NonRecursive
        };
        watcher.watch(&root, mode)?;
        let watcher = Arc::new(Mutex::new(watcher));

        let project = Project {
            git_dir: git::git_dir(&root),
            root: root.clone(),
            watcher: Arc::downgrade(&watcher),
        };
        thread::spawn(move || {
            project.watch_git();
            project.watch_tree(&project.root);
            // Ends when the watcher, which owns the sender, is dropped.
            while let Ok(first) = rx.recv() {
                let mut changes = Changes::default();
                project.add(&mut changes, first);
                let end = Instant::now() + GATHER;
                while let Ok(next) = rx.recv_timeout(end.saturating_duration_since(Instant::now()))
                {
                    project.add(&mut changes, next);
                }
                if changes != Changes::default() {
                    on_change(changes);
                }
            }
        });
        Ok(ProjectWatcher { root, watcher })
    }

    /// Ignored folders are not watched until the user opens one in the tree.
    pub fn watch_dir(&self, relative: &str) {
        if !WATCHES_TREES {
            if let Ok(path) = crate::files::resolve(&self.root, relative) {
                let _ = self
                    .watcher
                    .lock()
                    .unwrap()
                    .watch(&path, RecursiveMode::NonRecursive);
            }
        }
    }
}

struct Project {
    root: PathBuf,
    git_dir: Option<PathBuf>,
    watcher: Weak<Shared>,
}

impl Project {
    fn watch(&self, path: &Path, mode: RecursiveMode) -> bool {
        match self.watcher.upgrade() {
            // Failing here (a folder that is gone, the system limit) only means
            // fewer live updates; the UI also refreshes when it gets focus.
            Some(w) => {
                let _ = w.lock().unwrap().watch(path, mode);
                true
            }
            None => false,
        }
    }

    fn watch_git(&self) {
        if let Some(dir) = &self.git_dir {
            if !(WATCHES_TREES && dir.starts_with(&self.root)) {
                self.watch(dir, RecursiveMode::NonRecursive);
                self.watch(&dir.join("refs"), RecursiveMode::Recursive);
            }
        }
    }

    /// Watches every folder below `from` that git does not ignore.
    fn watch_tree(&self, from: &Path) {
        if WATCHES_TREES {
            return;
        }
        let folders = WalkBuilder::new(from)
            .hidden(false)
            .require_git(false)
            .filter_entry(|e| e.file_name() != ".git")
            .build()
            .flatten()
            .filter(|e| e.file_type().is_some_and(|t| t.is_dir()));
        for folder in folders.take(MAX_WATCHED) {
            if !self.watch(folder.path(), RecursiveMode::NonRecursive) {
                return;
            }
        }
    }

    fn add(&self, changes: &mut Changes, event: notify::Result<Event>) {
        let Ok(event) = event else {
            changes.all = true;
            return;
        };
        if event.need_rescan() {
            changes.all = true;
        }
        if matches!(event.kind, EventKind::Access(_)) {
            return;
        }
        let structural = !matches!(
            event.kind,
            EventKind::Modify(
                notify::event::ModifyKind::Data(_) | notify::event::ModifyKind::Metadata(_)
            )
        );
        for path in &event.paths {
            if self
                .git_dir
                .as_ref()
                .is_some_and(|dir| path.starts_with(dir))
            {
                // Lock files come and go around every real change.
                changes.git |= path.extension().is_none_or(|e| e != "lock");
                continue;
            }
            let Ok(relative) = path.strip_prefix(&self.root) else {
                continue;
            };
            if structural {
                if let Some(parent) = relative.parent() {
                    changes.dirs.insert(parent.to_string_lossy().into_owned());
                }
                if path.is_dir() && !path.is_symlink() {
                    // Files may already be inside before the watch is in place.
                    changes.dirs.insert(relative.to_string_lossy().into_owned());
                    if !WATCHES_TREES && !git::is_ignored(&self.root, path) {
                        self.watch_tree(path);
                    }
                }
            }
            changes
                .files
                .insert(relative.to_string_lossy().into_owned());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::process::Command;

    struct Watched {
        dir: tempfile::TempDir,
        rx: mpsc::Receiver<Changes>,
        watcher: ProjectWatcher,
    }

    fn start() -> Watched {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        assert!(Command::new("git")
            .arg("-C")
            .arg(&root)
            .args(["init", "-q"])
            .status()
            .unwrap()
            .success());
        fs::create_dir_all(root.join("src/deep")).unwrap();
        fs::create_dir_all(root.join("out/deep")).unwrap();
        fs::write(root.join(".gitignore"), "out/\n").unwrap();
        let (tx, rx) = mpsc::channel();
        let watcher = ProjectWatcher::start(root, move |c| drop(tx.send(c))).unwrap();
        thread::sleep(Duration::from_millis(400));
        while rx.try_recv().is_ok() {}
        Watched { dir, rx, watcher }
    }

    impl Watched {
        fn wait_for(&self, wanted: impl Fn(&Changes) -> bool) {
            let end = Instant::now() + Duration::from_secs(5);
            let mut seen = Vec::new();
            while let Ok(c) = self
                .rx
                .recv_timeout(end.saturating_duration_since(Instant::now()))
            {
                if wanted(&c) {
                    return;
                }
                seen.push(c);
            }
            panic!("only saw {seen:?}");
        }
    }

    #[test]
    fn sees_edits_and_new_files_in_nested_folders() {
        let w = start();
        fs::write(w.dir.path().join("src/deep/a.txt"), "x").unwrap();
        w.wait_for(|c| c.dirs.contains("src/deep") && c.files.contains("src/deep/a.txt"));
        fs::write(w.dir.path().join("src/deep/a.txt"), "y").unwrap();
        // macOS reports recent changes to a file together, creation included.
        w.wait_for(|c| c.files.contains("src/deep/a.txt") && (WATCHES_TREES || c.dirs.is_empty()));
    }

    #[test]
    fn follows_folders_created_later() {
        let w = start();
        fs::create_dir_all(w.dir.path().join("new/inner")).unwrap();
        w.wait_for(|c| c.dirs.contains(""));
        thread::sleep(Duration::from_millis(300));
        fs::write(w.dir.path().join("new/inner/a"), "x").unwrap();
        w.wait_for(|c| c.files.contains("new/inner/a"));
    }

    #[test]
    #[cfg(not(target_os = "macos"))] // there the whole tree is watched
    fn ignored_folders_are_quiet_until_opened() {
        let w = start();
        fs::write(w.dir.path().join("out/a"), "x").unwrap();
        assert!(w.rx.recv_timeout(Duration::from_millis(500)).is_err());
        w.watcher.watch_dir("out");
        fs::write(w.dir.path().join("out/b"), "x").unwrap();
        w.wait_for(|c| c.files.contains("out/b"));
    }

    #[test]
    fn sees_git_operations_but_not_its_own_status_checks() {
        let w = start();
        let root = w.dir.path().canonicalize().unwrap();
        for _ in 0..3 {
            git::status(&root).unwrap();
        }
        assert!(w.rx.recv_timeout(Duration::from_millis(500)).is_err());
        assert!(Command::new("git")
            .arg("-C")
            .arg(&root)
            .args(["add", "-A"])
            .status()
            .unwrap()
            .success());
        w.wait_for(|c| c.git);
    }
}
