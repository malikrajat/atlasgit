//! Recursive discovery of Git repositories inside a "master" folder.
//!
//! Used by the Start page and Repositories page to bulk-import every Git
//! repository under a folder such as `D:\Projects` or `~/code`. Folders that
//! are not Git repositories are skipped, as are generated/dependency folders
//! that would otherwise waste time or surface nested vendored checkouts.

use crate::git::repository::{normalize_path, real_path, strip_extended_prefix};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

pub const DEFAULT_MAX_DEPTH: usize = 6;
const MAX_DEPTH_LIMIT: usize = 12;
const MAX_DIRS_VISITED: usize = 60_000;
const MAX_REPOS: usize = 2_000;

/// Directory names that are never project containers we want to descend into.
const SKIP_DIRS: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    "vendor",
    "bin",
    "obj",
    ".git",
    ".hg",
    ".svn",
    "__pycache__",
    ".venv",
    "venv",
    "env",
    ".tox",
    ".next",
    ".nuxt",
    ".cache",
    ".parcel-cache",
    ".turbo",
    ".gradle",
    ".idea",
    ".vscode",
    "bower_components",
    ".pnpm-store",
    ".yarn",
    "coverage",
    ".dart_tool",
    "Pods",
    "DerivedData",
];

fn path_key(p: &str) -> String {
    let normalized = p.replace('\\', "/");
    let trimmed = normalized.trim_end_matches('/');
    if cfg!(windows) {
        trimmed.to_lowercase()
    } else {
        trimmed.to_string()
    }
}

/// A working tree (`.git` directory or worktree `.git` file) or a bare repository.
pub fn has_git_marker(dir: &Path) -> bool {
    if dir.join(".git").exists() {
        return true;
    }
    dir.join("HEAD").is_file() && dir.join("objects").is_dir() && dir.join("refs").is_dir()
}

struct Pending {
    dir: PathBuf,
    depth: usize,
    is_root: bool,
}

/// Scan `root` for Git repositories. Returns JSON with `root`, `repos`
/// (`[{ path, name, known }]`), `foldersScanned`, `truncated` and `maxDepth`.
/// When a nested repository is found we do not descend into it, so submodules
/// and worktrees inside another project are left alone. If the root itself is
/// a repository it is included and the scan still descends into its children
/// so a master folder that happens to be a repository still finds projects.
pub fn scan_folder(
    root: &str,
    max_depth: usize,
    known_keys: &HashSet<String>,
) -> Result<Value, String> {
    let trimmed = root.trim();
    if trimmed.is_empty() {
        return Err("Choose a folder to scan for Git repositories.".to_string());
    }
    let root_path = Path::new(trimmed);
    if !root_path.exists() {
        return Err(format!("Folder does not exist: {trimmed}"));
    }
    if !root_path.is_dir() {
        return Err(format!("Path is not a folder: {trimmed}"));
    }
    let abs = fs::canonicalize(root_path)
        .map(|p| strip_extended_prefix(&p.to_string_lossy()))
        .unwrap_or_else(|_| normalize_path(trimmed));
    let max_depth = if max_depth == 0 {
        DEFAULT_MAX_DEPTH
    } else {
        max_depth.clamp(1, MAX_DEPTH_LIMIT)
    };

    let mut found: Vec<Value> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut visited = 0usize;
    let mut truncated = false;
    let mut stack: Vec<Pending> = vec![Pending {
        dir: PathBuf::from(&abs),
        depth: 0,
        is_root: true,
    }];

    while let Some(item) = stack.pop() {
        if visited >= MAX_DIRS_VISITED || found.len() >= MAX_REPOS {
            truncated = true;
            break;
        }
        visited += 1;
        let is_repo = has_git_marker(&item.dir);
        if is_repo {
            let path = normalize_path(&real_path(&item.dir.to_string_lossy()));
            let key = path_key(&path);
            if seen.insert(key.clone()) {
                let name = item
                    .dir
                    .file_name()
                    .and_then(|s| s.to_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| path.clone());
                let known = known_keys.contains(&key);
                found.push(json!({ "path": path, "name": name, "known": known }));
            }
        }
        // Nested repositories are recorded once and not descended into. The root
        // exception lets a repo-shaped master folder still expose child projects.
        if is_repo && !item.is_root {
            continue;
        }
        if item.depth >= max_depth {
            continue;
        }
        let Ok(entries) = fs::read_dir(&item.dir) else {
            continue;
        };
        let mut children: Vec<PathBuf> = Vec::new();
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else { continue };
            // Never follow symlinks/junctions: avoids cycles and scanning outside the chosen root.
            if ft.is_symlink() || !ft.is_dir() {
                continue;
            }
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            if name_str.starts_with('.') {
                continue;
            }
            if SKIP_DIRS
                .iter()
                .any(|skip| skip.eq_ignore_ascii_case(&name_str))
            {
                continue;
            }
            children.push(entry.path());
        }
        children.sort();
        for child in children.into_iter().rev() {
            stack.push(Pending {
                dir: child,
                depth: item.depth + 1,
                is_root: false,
            });
        }
    }

    found.sort_by(|a, b| {
        a["path"]
            .as_str()
            .unwrap_or("")
            .to_lowercase()
            .cmp(&b["path"].as_str().unwrap_or("").to_lowercase())
    });

    Ok(json!({
        "root": abs,
        "repos": found,
        "foldersScanned": visited,
        "truncated": truncated,
        "maxDepth": max_depth
    }))
}

/// Normalized comparison key shared with the import handler.
pub fn storage_key(path: &str) -> String {
    path_key(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!(
            "atlasgit-reposcan-{label}-{}",
            crate::defaults::new_id("")
        ));
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn finds_only_git_repositories_and_skips_noise() {
        let root = temp_dir("basic");
        fs::create_dir_all(root.join("alpha").join(".git")).unwrap();
        fs::create_dir_all(root.join("plain").join("nested")).unwrap();
        fs::create_dir_all(root.join("apps").join("beta").join(".git")).unwrap();
        fs::create_dir_all(root.join("node_modules").join("vendored").join(".git")).unwrap();
        fs::create_dir_all(root.join(".hidden").join(".git")).unwrap();
        fs::create_dir_all(root.join(".inside-hidden").join("gamma").join(".git")).unwrap();
        let alpha_path = normalize_path(&real_path(&root.join("alpha").to_string_lossy()));
        let known: HashSet<String> = HashSet::from([path_key(&alpha_path)]);
        let res = scan_folder(root.to_str().unwrap(), 6, &known).unwrap();
        let repos = res["repos"].as_array().unwrap();
        let paths: Vec<&str> = repos.iter().map(|r| r["path"].as_str().unwrap()).collect();
        assert_eq!(paths.len(), 2, "unexpected repos: {paths:?}");
        assert!(paths.iter().any(|p| p.ends_with("alpha")));
        assert!(paths.iter().any(|p| p.ends_with("beta")));
        assert!(!paths.iter().any(|p| p.contains("plain")));
        assert!(!paths.iter().any(|p| p.contains("node_modules")));
        assert!(!paths.iter().any(|p| p.contains("gamma")));
        let alpha = repos
            .iter()
            .find(|r| r["path"].as_str().unwrap().ends_with("alpha"))
            .unwrap();
        assert_eq!(alpha["known"].as_bool(), Some(true));
        let beta = repos
            .iter()
            .find(|r| r["path"].as_str().unwrap().ends_with("beta"))
            .unwrap();
        assert_eq!(beta["known"].as_bool(), Some(false));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn does_not_descend_into_nested_repository_but_handles_repo_root() {
        let root = temp_dir("nested");
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::create_dir_all(root.join("child-repo").join(".git")).unwrap();
        fs::create_dir_all(root.join("child-repo").join("submodule").join(".git")).unwrap();
        fs::create_dir_all(root.join("plain-project")).unwrap();
        let res = scan_folder(root.to_str().unwrap(), 6, &HashSet::new()).unwrap();
        let paths: Vec<String> = res["repos"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["path"].as_str().unwrap().to_string())
            .collect();
        let root_canonical = normalize_path(&real_path(&root.to_string_lossy()));
        assert!(
            paths.iter().any(|p| p_key(p) == p_key(&root_canonical)),
            "root repo missing: {paths:?}"
        );
        assert!(
            paths.iter().any(|p| p.ends_with("child-repo")),
            "child repo missing: {paths:?}"
        );
        assert!(
            !paths.iter().any(|p| p.ends_with("submodule")),
            "nested repo should not be included: {paths:?}"
        );
        let _ = fs::remove_dir_all(&root);
    }

    fn p_key(p: &str) -> String {
        path_key(p)
    }

    #[test]
    fn respects_depth_limit_and_rejects_missing_folder() {
        let root = temp_dir("depth");
        fs::create_dir_all(root.join("a").join("b").join("c").join(".git")).unwrap();
        fs::create_dir_all(root.join("shallow").join(".git")).unwrap();
        let shallow = scan_folder(root.to_str().unwrap(), 1, &HashSet::new()).unwrap();
        let paths: Vec<&str> = shallow["repos"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["path"].as_str().unwrap())
            .collect();
        assert_eq!(paths.len(), 1);
        assert!(paths[0].ends_with("shallow"));
        let deep = scan_folder(root.to_str().unwrap(), 4, &HashSet::new()).unwrap();
        assert_eq!(deep["repos"].as_array().unwrap().len(), 2);
        assert!(scan_folder(root.join("missing").to_str().unwrap(), 3, &HashSet::new()).is_err());
        let _ = fs::remove_dir_all(&root);
        // C:\ or / would be too broad; an empty path is rejected before touching disk.
        assert!(scan_folder("   ", 3, &HashSet::new()).is_err());
    }
}
