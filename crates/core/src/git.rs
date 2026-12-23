//! Git state read through the installed `git`, so the user's own configuration
//! applies.

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use anyhow::{bail, Context, Result};
use serde::Serialize;

#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Conflicted,
    Modified,
    Deleted,
    Staged,
    New,
    Ignored,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Change {
    /// Relative to the project. Empty when the whole project is untracked or ignored.
    pub path: String,
    pub kind: Kind,
    /// Git names a fully new or ignored folder instead of listing its files.
    pub dir: bool,
}

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct Status {
    pub branch: String,
    pub upstream: bool,
    pub ahead: u32,
    pub behind: u32,
    pub changes: Vec<Change>,
}

fn git(dir: &Path, args: &[&str]) -> Result<Output> {
    Command::new("git")
        // Never take the index lock: an agent may be running git right now.
        .arg("--no-optional-locks")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("LC_ALL", "C")
        .output()
        .context("could not run git")
}

/// `None` when the folder is not in a git repository.
pub fn status(root: &Path) -> Result<Option<Status>> {
    let prefix = git(root, &["rev-parse", "--show-prefix"])?;
    if !prefix.status.success() {
        let error = String::from_utf8_lossy(&prefix.stderr);
        if error.contains("not a git repository") {
            return Ok(None);
        }
        bail!("{}", error.trim());
    }
    let out = git(
        root,
        &[
            "status",
            "--porcelain=v2",
            "--branch",
            "-z",
            "--untracked-files=normal",
            "--ignored=traditional",
            "--",
            ".",
        ],
    )?;
    if !out.status.success() {
        bail!("{}", String::from_utf8_lossy(&out.stderr).trim());
    }
    let prefix = String::from_utf8_lossy(&prefix.stdout);
    Ok(Some(parse(
        &String::from_utf8_lossy(&out.stdout),
        prefix.trim_end_matches('\n'),
    )))
}

pub fn git_dir(root: &Path) -> Option<PathBuf> {
    let out = git(root, &["rev-parse", "--absolute-git-dir"]).ok()?;
    let path = String::from_utf8(out.stdout).ok()?;
    out.status
        .success()
        .then(|| path.trim_end_matches('\n').into())
}

pub fn is_ignored(root: &Path, path: &Path) -> bool {
    git(root, &["check-ignore", "-q", "--", &path.to_string_lossy()])
        .is_ok_and(|o| o.status.success())
}

/// Reads `git status --porcelain=v2 --branch -z`, whose paths start at the top
/// of the repository. `prefix` is where the project sits inside it.
fn parse(output: &str, prefix: &str) -> Status {
    let mut status = Status::default();
    let mut records = output.split('\0');
    while let Some(record) = records.next() {
        let Some((tag, rest)) = record.split_once(' ') else {
            continue;
        };
        let field = |skip: usize| rest.splitn(skip + 1, ' ').nth(skip);
        let (path, kind) = match tag {
            "#" => {
                match rest.split_once(' ') {
                    Some(("branch.head", name)) => status.branch = name.into(),
                    Some(("branch.upstream", _)) => status.upstream = true,
                    Some(("branch.ab", counts)) => {
                        let mut n = counts.split(' ').map(|c| c[1..].parse().unwrap_or(0));
                        status.ahead = n.next().unwrap_or(0);
                        status.behind = n.next().unwrap_or(0);
                    }
                    _ => {}
                }
                continue;
            }
            "1" => (field(7), tracked(rest)),
            "2" => {
                records.next(); // the name before the rename
                (field(8), tracked(rest))
            }
            "u" => (field(9), Kind::Conflicted),
            "?" => (Some(rest), Kind::New),
            "!" => (Some(rest), Kind::Ignored),
            _ => continue,
        };
        let Some(path) = path else { continue };
        let dir = path.ends_with('/');
        let path = match path.strip_prefix(prefix) {
            Some(inside) => inside.trim_end_matches('/'),
            None if dir && prefix.starts_with(path) => "",
            None => continue,
        };
        status.changes.push(Change {
            path: path.into(),
            kind,
            dir,
        });
    }
    status
}

/// From the two status letters: staged state, then state in the working tree.
fn tracked(rest: &str) -> Kind {
    let mut letters = rest.chars();
    let (index, tree) = (letters.next().unwrap_or('.'), letters.next().unwrap_or('.'));
    match (index, tree) {
        (_, 'D') | ('D', '.') => Kind::Deleted,
        ('.', 'A') => Kind::New, // git add --intent-to-add
        (_, '.') => Kind::Staged,
        _ => Kind::Modified,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// Brings its own identity, so the tests pass on a machine without one.
    fn attempt(dir: &Path, args: &[&str]) -> Output {
        Command::new("git")
            .arg("-C")
            .arg(dir)
            .args([
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@example.com",
                "-c",
                "commit.gpgsign=false",
            ])
            .args(args)
            .output()
            .unwrap()
    }

    fn run(dir: &Path, args: &[&str]) {
        let out = attempt(dir, args);
        assert!(
            out.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    fn repo() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        run(d.path(), &["init", "-q", "-b", "main"]);
        fs::create_dir(d.path().join("src")).unwrap();
        for f in [
            "edited",
            "staged",
            "both",
            "removed",
            "old name",
            "src/deep ü.txt",
        ] {
            fs::write(d.path().join(f), format!("{f}\n")).unwrap();
        }
        fs::write(d.path().join(".gitignore"), "out/\n*.log\n").unwrap();
        run(d.path(), &["add", "-A"]);
        run(d.path(), &["commit", "-qm", "first"]);
        d
    }

    fn find(s: &Status, path: &str) -> Option<(Kind, bool)> {
        s.changes
            .iter()
            .find(|c| c.path == path)
            .map(|c| (c.kind, c.dir))
    }

    #[test]
    fn reports_every_kind_of_change() {
        let d = repo();
        let p = d.path();
        fs::write(p.join("edited"), "x").unwrap();
        fs::write(p.join("staged"), "x").unwrap();
        fs::write(p.join("both"), "x").unwrap();
        run(p, &["add", "staged", "both"]);
        fs::write(p.join("both"), "y").unwrap();
        fs::remove_file(p.join("removed")).unwrap();
        run(p, &["mv", "old name", "new name"]);
        fs::write(p.join("src/deep ü.txt"), "x").unwrap();
        fs::create_dir_all(p.join("out/deep")).unwrap();
        fs::write(p.join("out/deep/a"), "").unwrap();
        fs::write(p.join("x.log"), "").unwrap();
        fs::create_dir(p.join("fresh")).unwrap();
        fs::write(p.join("fresh/a"), "").unwrap();

        let s = status(p).unwrap().unwrap();
        assert_eq!(s.branch, "main");
        assert_eq!(find(&s, "edited"), Some((Kind::Modified, false)));
        assert_eq!(find(&s, "staged"), Some((Kind::Staged, false)));
        assert_eq!(find(&s, "both"), Some((Kind::Modified, false)));
        assert_eq!(find(&s, "removed"), Some((Kind::Deleted, false)));
        assert_eq!(find(&s, "new name"), Some((Kind::Staged, false)));
        assert_eq!(find(&s, "old name"), None);
        assert_eq!(find(&s, "src/deep ü.txt"), Some((Kind::Modified, false)));
        assert_eq!(find(&s, "out"), Some((Kind::Ignored, true)));
        assert_eq!(find(&s, "x.log"), Some((Kind::Ignored, false)));
        assert_eq!(find(&s, "fresh"), Some((Kind::New, true)));
        assert_eq!(s.changes.len(), 9);
    }

    #[test]
    fn reports_conflicts() {
        let d = repo();
        let p = d.path();
        run(p, &["checkout", "-qb", "other"]);
        fs::write(p.join("edited"), "theirs").unwrap();
        run(p, &["commit", "-qam", "theirs"]);
        run(p, &["checkout", "-q", "main"]);
        fs::write(p.join("edited"), "ours").unwrap();
        run(p, &["commit", "-qam", "ours"]);
        assert!(!attempt(p, &["merge", "other"]).status.success());
        assert_eq!(
            find(&status(p).unwrap().unwrap(), "edited"),
            Some((Kind::Conflicted, false))
        );
    }

    #[test]
    fn a_project_can_be_part_of_a_repository() {
        let d = repo();
        fs::write(d.path().join("edited"), "x").unwrap();
        fs::write(d.path().join("src/deep ü.txt"), "x").unwrap();
        let s = status(&d.path().join("src")).unwrap().unwrap();
        assert_eq!(
            s.changes,
            [Change {
                path: "deep ü.txt".into(),
                kind: Kind::Modified,
                dir: false
            }]
        );

        fs::create_dir_all(d.path().join("fresh/inner")).unwrap();
        fs::write(d.path().join("fresh/inner/a"), "").unwrap();
        let s = status(&d.path().join("fresh/inner")).unwrap().unwrap();
        assert!(s.changes.iter().all(|c| c.kind == Kind::New), "{s:?}");
        assert!(!s.changes.is_empty());
    }

    #[test]
    fn a_plain_folder_has_no_status() {
        assert_eq!(status(tempfile::tempdir().unwrap().path()).unwrap(), None);
    }

    #[test]
    fn reads_distance_from_upstream() {
        let s = parse("# branch.oid abc\0# branch.head main\0# branch.upstream origin/main\0# branch.ab +2 -3\0", "");
        assert_eq!((s.upstream, s.ahead, s.behind), (true, 2, 3));
    }
}
