//! Recently opened projects, newest first.

use std::fs;
use std::path::{Path, PathBuf};

use anyhow::Result;
use serde::Serialize;

const MAX_RECENT: usize = 30;

#[derive(Serialize, Debug)]
pub struct Recent {
    pub path: String,
    /// False when the folder has been moved, deleted or not mounted.
    pub exists: bool,
}

pub struct Recents {
    file: PathBuf,
}

impl Recents {
    pub fn new(file: PathBuf) -> Self {
        Recents { file }
    }

    fn paths(&self) -> Vec<String> {
        fs::read(&self.file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    pub fn list(&self) -> Vec<Recent> {
        self.paths()
            .into_iter()
            .map(|path| Recent {
                exists: Path::new(&path).is_dir(),
                path,
            })
            .collect()
    }

    pub fn add(&self, path: &str) -> Result<()> {
        let mut paths = self.paths();
        paths.retain(|p| p != path);
        paths.insert(0, path.into());
        paths.truncate(MAX_RECENT);
        self.save(&paths)
    }

    pub fn remove(&self, path: &str) -> Result<()> {
        let mut paths = self.paths();
        paths.retain(|p| p != path);
        self.save(&paths)
    }

    fn save(&self, paths: &[String]) -> Result<()> {
        if let Some(dir) = self.file.parent() {
            fs::create_dir_all(dir)?;
        }
        // Written aside, then swapped in, so a crash cannot leave half a list.
        let temporary = self.file.with_extension("tmp");
        fs::write(&temporary, serde_json::to_vec_pretty(paths)?)?;
        fs::rename(temporary, &self.file)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_latest_first_without_repeats() {
        let d = tempfile::tempdir().unwrap();
        let r = Recents::new(d.path().join("new folder/projects.json"));
        assert!(r.list().is_empty());
        for p in ["/a", "/b", "/a", "/c"] {
            r.add(p).unwrap();
        }
        r.remove("/b").unwrap();
        r.add(d.path().to_str().unwrap()).unwrap();
        let list = r.list();
        let paths: Vec<_> = list.iter().map(|r| r.path.as_str()).collect();
        assert_eq!(paths, [d.path().to_str().unwrap(), "/c", "/a"]);
        assert_eq!(
            list.iter().map(|r| r.exists).collect::<Vec<_>>(),
            [true, false, false]
        );
    }
}
