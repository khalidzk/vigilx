//! OpenSSH `config` 解析（纯函数，无 IO）：只提取 VigilX 需要的字段。
//! `Match` 块与通配符 Host 模式被忽略（导入以"一台主机一条记录"为准）。

use crate::error::{VigilxError, CODE_SSH_CONFIG_INVALID};

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct SshConfigHost {
    pub host: String,
    pub hostname: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
    pub identity_file: Option<String>,
    pub proxy_jump: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ParsedSshConfig {
    pub hosts: Vec<SshConfigHost>,
    pub includes: Vec<String>,
}

/// 过滤通配符 / 反选模式：`*.example.com`、`!bastion` 等。
fn is_importable_pattern(pattern: &str) -> bool {
    !pattern.contains('*') && !pattern.contains('?') && !pattern.contains('!')
}

fn parse_value(line: &str) -> Option<(&str, &str)> {
    let (key, value) = line.split_once('=')?;
    Some((key.trim(), value.trim()))
}

fn parse_value_space(line: &str) -> Option<(&str, &str)> {
    let (key, value) = line.split_once(char::is_whitespace)?;
    Some((key.trim(), value.trim()))
}

fn strip_quotes(value: &str) -> &str {
    let trimmed = value.trim_matches('"');
    trimmed
}

/// 解析 SSH config 文本；无法解析的 `Port` 返回错误，其余未知字段忽略。
pub fn parse_ssh_config(text: &str) -> Result<ParsedSshConfig, VigilxError> {
    let mut parsed = ParsedSshConfig::default();
    let mut current_patterns: Vec<String> = Vec::new();
    let mut in_match_block = false;

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let (key, value) = parse_value(line)
            .or_else(|| parse_value_space(line))
            .ok_or_else(|| {
                VigilxError::coded(
                    CODE_SSH_CONFIG_INVALID,
                    format!("无法解析配置行：{raw_line}"),
                )
            })?;
        let key_lower = key.to_ascii_lowercase();

        match key_lower.as_str() {
            "host" => {
                in_match_block = false;
                current_patterns.clear();
                for pattern in value.split_whitespace() {
                    let pattern = strip_quotes(pattern);
                    if is_importable_pattern(pattern) {
                        current_patterns.push(pattern.to_string());
                    }
                }
            }
            "match" => {
                in_match_block = true;
                current_patterns.clear();
            }
            _ if in_match_block => {
                // Match 块内的条件性配置不在导入范围（条件评估需要真实主机参数）。
            }
            "hostname" => {
                for host in &mut parsed.hosts {
                    if current_patterns.contains(&host.host) {
                        host.hostname = Some(value.to_string());
                    }
                }
            }
            "user" => {
                for host in &mut parsed.hosts {
                    if current_patterns.contains(&host.host) {
                        host.user = Some(value.to_string());
                    }
                }
            }
            "port" => {
                let port = value.parse::<u16>().map_err(|_| {
                    VigilxError::coded(CODE_SSH_CONFIG_INVALID, format!("端口无效：{value}"))
                })?;
                for host in &mut parsed.hosts {
                    if current_patterns.contains(&host.host) {
                        host.port = Some(port);
                    }
                }
            }
            "identityfile" => {
                for host in &mut parsed.hosts {
                    if current_patterns.contains(&host.host) && host.identity_file.is_none() {
                        host.identity_file = Some(strip_quotes(value).to_string());
                    }
                }
            }
            "proxyjump" => {
                for host in &mut parsed.hosts {
                    if current_patterns.contains(&host.host) {
                        host.proxy_jump = Some(value.to_string());
                    }
                }
            }
            "include" => {
                for include in value.split_whitespace() {
                    parsed.includes.push(strip_quotes(include).to_string());
                }
            }
            _ => {}
        }

        // 新 Host 行进来了：把已解析选项落到对应条目（在此循环里通过 current_patterns 匹配，
        // 需要保证 entries 顺序：先建 Host，再在后续关键字里回填）。
        if key_lower == "host" {
            for pattern in &current_patterns {
                if !parsed.hosts.iter().any(|h| h.host == *pattern) {
                    parsed.hosts.push(SshConfigHost {
                        host: pattern.clone(),
                        hostname: None,
                        user: None,
                        port: None,
                        identity_file: None,
                        proxy_jump: None,
                    });
                }
            }
        }
    }

    Ok(parsed)
}

#[cfg(test)]
mod tests {
    use super::{parse_ssh_config, SshConfigHost};

    #[test]
    fn parses_host_block_and_options() {
        let parsed = parse_ssh_config(
            "# comment
Host web-1
  HostName 10.0.0.1
  User deploy
  Port 2222
  IdentityFile ~/.ssh/id_ed25519
  ProxyJump bastion",
        )
        .unwrap();
        assert_eq!(
            parsed.hosts,
            vec![SshConfigHost {
                host: "web-1".into(),
                hostname: Some("10.0.0.1".into()),
                user: Some("deploy".into()),
                port: Some(2222),
                identity_file: Some("~/.ssh/id_ed25519".into()),
                proxy_jump: Some("bastion".into()),
            }]
        );
        assert!(parsed.includes.is_empty());
    }

    #[test]
    fn skips_match_blocks_and_wildcard_hosts() {
        let parsed = parse_ssh_config(
            "Host *.example.com
  User probe
Match user root host prod
  User backup
Host web-2
  HostName 10.0.0.2",
        )
        .unwrap();
        assert_eq!(parsed.hosts.len(), 1);
        assert_eq!(parsed.hosts[0].host, "web-2");
    }

    #[test]
    fn collects_includes_and_merges_multiple_patterns() {
        let parsed = parse_ssh_config(
            "Include config.d/*
Host web-a web-b
  User deploy",
        )
        .unwrap();
        assert_eq!(parsed.includes, vec!["config.d/*"]);
        assert_eq!(
            parsed
                .hosts
                .iter()
                .map(|h| h.host.as_str())
                .collect::<Vec<_>>(),
            ["web-a", "web-b"]
        );
    }

    #[test]
    fn rejects_invalid_port() {
        assert!(parse_ssh_config("Host web\n  Port abc").is_err());
    }
}
