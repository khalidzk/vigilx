use std::path::{Path, PathBuf};

use vigilx_core::error::{VigilxError, CODE_SSH_CONFIG_INVALID};
use vigilx_core::ssh::config::{parse_ssh_config, ParsedSshConfig, SshConfigHost};

const MAX_INCLUDE_DEPTH: usize = 4;

fn home_dir() -> Option<PathBuf> {
    std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .ok()
        .map(PathBuf::from)
}

fn expand_home(path: &str) -> Option<PathBuf> {
    if let Some(rest) = path.strip_prefix("~/") {
        return home_dir().map(|home| home.join(rest));
    }
    if path == "~" {
        return home_dir();
    }
    Some(PathBuf::from(path))
}

fn resolve_include(base_dir: &Path, include: &str, home: Option<&Path>) -> Option<PathBuf> {
    if let Some(rest) = include.strip_prefix("~/") {
        if let Some(home) = home {
            let candidate = home.join(".ssh").join(rest);
            if candidate.exists() {
                return Some(candidate);
            }
        }
    }
    let direct = base_dir.join(include);
    if direct.exists() {
        return Some(direct);
    }
    if let Some(home) = home {
        let candidate = home.join(".ssh").join(include);
        if candidate.exists() {
            return Some(candidate);
        }
    }
    None
}

fn read_config_chain(
    path: &Path,
    depth: usize,
    home: Option<&Path>,
    seen: &mut Vec<PathBuf>,
) -> Result<ParsedSshConfig, VigilxError> {
    if depth > MAX_INCLUDE_DEPTH {
        return Ok(ParsedSshConfig::default());
    }
    let canonical = path.canonicalize().map_err(|error| {
        VigilxError::coded(
            CODE_SSH_CONFIG_INVALID,
            format!("{}: {error}", path.display()),
        )
    })?;
    if seen.contains(&canonical) {
        return Ok(ParsedSshConfig::default());
    }
    seen.push(canonical.clone());
    let text = std::fs::read_to_string(&canonical).map_err(|error| {
        VigilxError::coded(
            CODE_SSH_CONFIG_INVALID,
            format!("{}: {error}", canonical.display()),
        )
    })?;
    let mut parsed = parse_ssh_config(&text)?;
    let base_dir = canonical
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let includes = std::mem::take(&mut parsed.includes);
    for include in includes {
        if let Some(include_path) = resolve_include(&base_dir, &include, home) {
            let nested = read_config_chain(&include_path, depth + 1, home, seen)?;
            parsed.hosts.extend(nested.hosts);
        }
    }
    for host in &mut parsed.hosts {
        if let Some(identity) = &host.identity_file {
            if let Some(expanded) = expand_home(identity) {
                host.identity_file = Some(expanded.to_string_lossy().into_owned());
            }
        }
    }
    Ok(parsed)
}

fn default_config_path() -> Result<PathBuf, VigilxError> {
    home_dir()
        .map(|home| home.join(".ssh").join("config"))
        .ok_or_else(|| VigilxError::coded(CODE_SSH_CONFIG_INVALID, "无法定位用户主目录"))
}

/// 读取并解析 OpenSSH config（含 Include 链）；返回可导入的主机条目。
#[tauri::command]
pub async fn import_ssh_config(path: Option<String>) -> Result<Vec<SshConfigHost>, VigilxError> {
    let file = match path {
        Some(path) => PathBuf::from(path),
        None => default_config_path()?,
    };
    let home = home_dir();
    tauri::async_runtime::spawn_blocking(move || {
        let mut seen = Vec::new();
        let parsed = read_config_chain(&file, 0, home.as_deref(), &mut seen)?;
        Ok(parsed.hosts)
    })
    .await
    .map_err(|error| VigilxError::Internal(error.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::{home_dir, read_config_chain};
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn resolves_includes_and_expands_home() {
        let base = std::env::temp_dir().join(format!("vigilx-ssh-config-{}", std::process::id()));
        fs::create_dir_all(&base).unwrap();
        fs::write(
            base.join("config"),
            "Include included\nHost web-1\n  User deploy\n",
        )
        .unwrap();
        fs::write(
            base.join("included"),
            "Host web-2\n  HostName 10.0.0.2\n  IdentityFile ~/id_ed25519\n",
        )
        .unwrap();

        let mut seen = Vec::new();
        let parsed = read_config_chain(&base.join("config"), 0, Some(&base), &mut seen).unwrap();
        let expected_identity = home_dir().unwrap().join("id_ed25519");
        let hosts: Vec<(String, Option<String>, Option<String>)> = parsed
            .hosts
            .iter()
            .map(|h| (h.host.clone(), h.user.clone(), h.identity_file.clone()))
            .collect();
        assert_eq!(hosts.len(), 2);
        assert_eq!(hosts[0], ("web-1".into(), Some("deploy".into()), None));
        assert_eq!(hosts[1].0, "web-2".to_string());
        assert_eq!(
            hosts[1].2.as_deref(),
            Some(expected_identity.to_string_lossy().as_ref())
        );
        fs::remove_dir_all(&base).ok();
        let _ = PathBuf::new();
    }
}
