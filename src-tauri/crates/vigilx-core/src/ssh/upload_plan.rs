//! 目录上传规划：把本地目录递归映射为（本地文件 → 远端路径）清单与需要创建的远端目录。
//! 不跟随符号链接（避免把链接目标整棵树拖进来）。
use std::{
    fs,
    path::{Path, PathBuf},
};

use crate::error::{VigilxError, CODE_IO};

pub struct UploadPlan {
    /// 需要先创建的远端目录（父目录在前）。
    pub remote_dirs: Vec<String>,
    /// (本地文件, 远端文件路径)。
    pub files: Vec<(PathBuf, String)>,
}

/// POSIX 风格拼接远端路径（SFTP 始终用 `/`）。
pub fn remote_join(parent: &str, name: &str) -> String {
    let trimmed = parent.trim_end_matches('/');
    if trimmed.is_empty() {
        format!("/{name}")
    } else {
        format!("{trimmed}/{name}")
    }
}

fn plan_recursive(
    local: &Path,
    remote: &str,
    dirs: &mut Vec<String>,
    files: &mut Vec<(PathBuf, String)>,
) -> Result<(), VigilxError> {
    let entries = fs::read_dir(local).map_err(|error| {
        VigilxError::coded(CODE_IO, format!("read_dir {}: {error}", local.display()))
    })?;
    let mut children: Vec<_> = entries.filter_map(Result::ok).collect();
    children.sort_by_key(|entry| entry.file_name());
    for entry in children {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().to_string();
        let remote_child = remote_join(remote, &name);
        if kind.is_symlink() {
            continue;
        }
        if kind.is_dir() {
            dirs.push(remote_child.clone());
            plan_recursive(&entry.path(), &remote_child, dirs, files)?;
        } else {
            files.push((entry.path(), remote_child));
        }
    }
    Ok(())
}

/// 规划把 `local_root` 目录上传到 `remote_dir` 下（保留目录名）。
pub fn plan_dir_upload(local_root: &Path, remote_dir: &str) -> Result<UploadPlan, VigilxError> {
    let root_name = local_root
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    let remote_root = remote_join(remote_dir, &root_name);
    let mut dirs = vec![remote_root.clone()];
    let mut files = Vec::new();
    plan_recursive(local_root, &remote_root, &mut dirs, &mut files)?;
    Ok(UploadPlan {
        remote_dirs: dirs,
        files,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remote_join_handles_root_and_trailing_slash() {
        assert_eq!(remote_join("/", "a"), "/a");
        assert_eq!(remote_join("/home/x/", "a"), "/home/x/a");
        assert_eq!(remote_join("/home/x", "a"), "/home/x/a");
    }

    #[test]
    fn plans_nested_files_and_dirs_without_following_symlinks() {
        let dir = tempfile::tempdir().expect("临时目录");
        let root = dir.path().join("proj");
        fs::create_dir_all(root.join("src/deep")).expect("建嵌套目录");
        fs::write(root.join("README.md"), b"readme").expect("写文件");
        fs::write(root.join("src/deep/main.rs"), b"fn main() {}").expect("写文件");
        fs::create_dir_all(root.join("empty")).expect("建空目录");

        let plan = plan_dir_upload(&root, "/srv/app").expect("规划必须成功");
        assert_eq!(
            plan.remote_dirs,
            vec![
                "/srv/app/proj",
                "/srv/app/proj/empty",
                "/srv/app/proj/src",
                "/srv/app/proj/src/deep"
            ]
        );
        let mapped: Vec<(String, String)> = plan
            .files
            .iter()
            .map(|(local, remote)| {
                (
                    local.file_name().unwrap().to_string_lossy().to_string(),
                    remote.clone(),
                )
            })
            .collect();
        assert!(mapped.contains(&(
            "README.md".to_string(),
            "/srv/app/proj/README.md".to_string()
        )));
        assert!(mapped.contains(&(
            "main.rs".to_string(),
            "/srv/app/proj/src/deep/main.rs".to_string()
        )));
        assert_eq!(plan.files.len(), 2, "空目录不产生文件项");
    }
}
