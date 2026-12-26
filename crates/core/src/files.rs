//! Listing, reading and saving files inside a project.

use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};

use anyhow::{bail, Context, Result};
use serde::Serialize;

/// Light editing only: past this size a file is not opened.
const MAX_FILE: u64 = 10 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    pub name: String,
    pub dir: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FileContent {
    /// `text` uses `\n` when `crlf` is set; saving puts the `\r\n` back.
    Text {
        text: String,
        crlf: bool,
        version: String,
    },
    Binary,
    TooLarge {
        bytes: u64,
    },
    Missing,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SaveResult {
    Saved {
        version: String,
    },
    /// The file on disk is not the one the edit started from. Nothing was written.
    Conflict,
}

/// Joins a project-relative path, refusing anything that would leave the project.
pub fn resolve(root: &Path, relative: &str) -> Result<PathBuf> {
    let relative = Path::new(relative);
    if relative
        .components()
        .any(|c| !matches!(c, Component::Normal(_)))
    {
        bail!("{} is not a path inside the project", relative.display());
    }
    Ok(root.join(relative))
}

/// Folders first, then by name ignoring case.
pub fn list_dir(root: &Path, relative: &str) -> Result<Vec<Entry>> {
    let path = resolve(root, relative)?;
    let mut entries: Vec<Entry> = fs::read_dir(&path)
        .with_context(|| format!("could not list {}", path.display()))?
        .flatten()
        .filter(|e| e.file_name() != ".git" && e.file_name() != ".DS_Store")
        .map(|e| Entry {
            name: e.file_name().to_string_lossy().into_owned(),
            // Follows links, so a link to a folder can be expanded.
            dir: match e.file_type() {
                Ok(t) if t.is_symlink() => e.path().is_dir(),
                Ok(t) => t.is_dir(),
                Err(_) => false,
            },
        })
        .collect();
    entries.sort_by_cached_key(|e| (!e.dir, e.name.to_lowercase(), e.name.clone()));
    Ok(entries)
}

/// Identifies content, so touching a file without changing it is not a change.
fn version(bytes: &[u8]) -> String {
    let mut hasher = DefaultHasher::new();
    bytes.hash(&mut hasher);
    format!("{:016x}-{}", hasher.finish(), bytes.len())
}

pub fn read_file(root: &Path, relative: &str) -> Result<FileContent> {
    let path = resolve(root, relative)?;
    let meta = match fs::metadata(&path) {
        Ok(m) => m,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(FileContent::Missing),
        Err(e) => return Err(e).with_context(|| format!("could not open {relative}")),
    };
    // Reading a pipe or device could wait forever.
    if !meta.is_file() {
        return Ok(FileContent::Binary);
    }
    if meta.len() > MAX_FILE {
        return Ok(FileContent::TooLarge { bytes: meta.len() });
    }
    let bytes = fs::read(&path).with_context(|| format!("could not read {relative}"))?;
    let version = version(&bytes);
    if bytes.contains(&0) {
        return Ok(FileContent::Binary);
    }
    let Ok(text) = String::from_utf8(bytes) else {
        return Ok(FileContent::Binary);
    };
    // Only when every line ends in \r\n. A file with mixed endings keeps its
    // \r characters, so saving it changes nothing the user did not edit.
    let pairs = text.matches("\r\n").count();
    let crlf =
        pairs > 0 && pairs == text.matches('\n').count() && pairs == text.matches('\r').count();
    Ok(FileContent::Text {
        text: if crlf {
            text.replace("\r\n", "\n")
        } else {
            text
        },
        crlf,
        version,
    })
}

/// The bytes of a picture that a Markdown file shows.
pub fn read_picture(root: &Path, relative: &str) -> Result<Vec<u8>> {
    let path = resolve(root, relative)?;
    let meta = fs::metadata(&path).with_context(|| format!("could not open {relative}"))?;
    if !meta.is_file() || meta.len() > MAX_FILE {
        bail!("{relative} cannot be shown");
    }
    fs::read(&path).with_context(|| format!("could not read {relative}"))
}

/// `expected` is the version the edit started from, or `None` for a file that
/// should not exist. Writes in place, which keeps permissions and links.
pub fn write_file(
    root: &Path,
    relative: &str,
    text: &str,
    crlf: bool,
    expected: Option<&str>,
) -> Result<SaveResult> {
    let path = resolve(root, relative)?;
    let current = match fs::read(&path) {
        Ok(bytes) => Some(version(&bytes)),
        Err(e) if e.kind() == ErrorKind::NotFound => None,
        Err(e) => return Err(e).with_context(|| format!("could not check {relative}")),
    };
    if current.as_deref() != expected {
        return Ok(SaveResult::Conflict);
    }
    let bytes = if crlf {
        text.replace('\n', "\r\n").into_bytes()
    } else {
        text.as_bytes().to_vec()
    };
    if let (None, Some(parent)) = (expected, path.parent()) {
        fs::create_dir_all(parent)?;
    }
    fs::write(&path, &bytes).with_context(|| format!("could not save {relative}"))?;
    Ok(SaveResult::Saved {
        version: version(&bytes),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(root: &Path, name: &str) -> (String, bool, String) {
        match read_file(root, name).unwrap() {
            FileContent::Text {
                text,
                crlf,
                version,
            } => (text, crlf, version),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn lists_folders_first_and_hides_git() {
        let d = tempfile::tempdir().unwrap();
        for dir in [".git", "src", "Docs"] {
            fs::create_dir(d.path().join(dir)).unwrap();
        }
        for file in ["b.txt", "A.txt", ".env"] {
            fs::write(d.path().join(file), "").unwrap();
        }
        std::os::unix::fs::symlink("src", d.path().join("link")).unwrap();
        let names: Vec<_> = list_dir(d.path(), "")
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(names, ["Docs", "link", "src", ".env", "A.txt", "b.txt"]);
    }

    #[test]
    fn stays_inside_the_project() {
        let d = tempfile::tempdir().unwrap();
        for path in ["../x", "a/../../x", "/etc/passwd"] {
            assert!(read_file(d.path(), path).is_err(), "{path}");
            assert!(read_picture(d.path(), path).is_err(), "{path}");
        }
    }

    #[test]
    fn keeps_line_endings() {
        let d = tempfile::tempdir().unwrap();
        for original in ["a\r\nb\r\n", "a\nb\n", "a\r\nb\nc\rd", "no newline"] {
            fs::write(d.path().join("f"), original).unwrap();
            let (t, crlf, v) = text(d.path(), "f");
            write_file(d.path(), "f", &t, crlf, Some(&v)).unwrap();
            assert_eq!(fs::read_to_string(d.path().join("f")).unwrap(), original);
        }
    }

    #[test]
    fn never_overwrites_a_change_it_has_not_seen() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("f");
        fs::write(&file, "one").unwrap();
        let (_, _, v) = text(d.path(), "f");
        fs::write(&file, "from the agent").unwrap();
        assert_eq!(
            write_file(d.path(), "f", "mine", false, Some(&v)).unwrap(),
            SaveResult::Conflict
        );
        assert_eq!(
            write_file(d.path(), "f", "mine", false, None).unwrap(),
            SaveResult::Conflict
        );
        assert_eq!(fs::read_to_string(&file).unwrap(), "from the agent");

        fs::remove_file(&file).unwrap();
        assert_eq!(
            write_file(d.path(), "f", "mine", false, Some(&v)).unwrap(),
            SaveResult::Conflict
        );
        assert!(matches!(
            write_file(d.path(), "f", "mine", false, None).unwrap(),
            SaveResult::Saved { .. }
        ));
    }

    #[test]
    fn saving_keeps_permissions_and_links() {
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::tempdir().unwrap();
        let script = d.path().join("run.sh");
        fs::write(&script, "a").unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
        std::os::unix::fs::symlink("run.sh", d.path().join("link")).unwrap();
        let (_, _, v) = text(d.path(), "link");
        write_file(d.path(), "link", "b", false, Some(&v)).unwrap();
        assert_eq!(fs::read_to_string(&script).unwrap(), "b");
        assert_eq!(
            fs::metadata(&script).unwrap().permissions().mode() & 0o777,
            0o755
        );
        assert!(fs::symlink_metadata(d.path().join("link"))
            .unwrap()
            .is_symlink());
    }

    #[test]
    fn does_not_open_what_it_cannot_edit() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("bin"), [1, 0, 2]).unwrap();
        fs::write(d.path().join("latin1"), [b'a', 0xe9]).unwrap();
        fs::File::create(d.path().join("big"))
            .unwrap()
            .set_len(MAX_FILE + 1)
            .unwrap();
        assert_eq!(read_file(d.path(), "bin").unwrap(), FileContent::Binary);
        assert_eq!(read_file(d.path(), "latin1").unwrap(), FileContent::Binary);
        assert!(matches!(
            read_file(d.path(), "big").unwrap(),
            FileContent::TooLarge { .. }
        ));
        assert_eq!(read_file(d.path(), "gone").unwrap(), FileContent::Missing);
        assert_eq!(read_picture(d.path(), "bin").unwrap(), [1, 0, 2]);
        for not_shown in ["big", "gone", ""] {
            assert!(read_picture(d.path(), not_shown).is_err(), "{not_shown}");
        }
    }
}
