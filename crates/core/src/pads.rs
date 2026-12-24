//! Where each project's scratch pad is kept: outside the project, so it never
//! shows up in git.

use std::path::Path;

/// Readable, and different for two projects with the same folder name. It must
/// never change, or existing pads would be lost.
pub fn file_name(project: &str) -> String {
    let name: String = Path::new(project)
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { '-' })
        .take(40)
        .collect();
    // FNV-1a, because the standard hasher may change between Rust versions.
    let hash = project.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |hash, b| {
        (hash ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
    });
    format!("{name}-{hash:016x}.md")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_stay_the_same_and_differ_by_folder() {
        assert_eq!(file_name("/code/my app"), "my-app-d7b110745f2ad001.md");
        assert_ne!(file_name("/code/app"), file_name("/other/app"));
        assert!(!file_name("/").contains('/'));
    }
}
