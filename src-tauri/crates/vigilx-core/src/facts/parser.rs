use super::model::{HostFacts, RuntimeInfo};
use crate::error::VigilxError;
use crate::monitor::model::ListenPort;

#[derive(Default)]
struct Scratch {
    os_id: Option<String>,
    os_version: Option<String>,
    os_pretty: Option<String>,
    kernel: Option<String>,
    arch: Option<String>,
    uptime_seconds: Option<u64>,
    virt: Option<String>,
    cpu_model: Option<String>,
    cpu_cores: Option<u32>,
    mem_total_bytes: Option<u64>,
    mounts: Vec<String>,
    init: Option<String>,
    pkg_manager: Option<String>,
    runtimes: Vec<RuntimeInfo>,
    ports: Vec<ListenPort>,
    addresses: Vec<String>,
    failed_units: Vec<String>,
    risky_units: Vec<String>,
    cron_count: Option<u64>,
    users: Vec<String>,
    degraded: Vec<String>,
}

fn parse_u64(value: &str) -> Option<u64> {
    if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value.parse::<u64>().ok()
}

fn split_list(value: &str) -> Vec<String> {
    value
        .split(',')
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .map(str::to_string)
        .collect()
}

/// 解析 facts collect.sh 的 `key=value` 输出。
/// 核心字段（kernel/arch/uptime/cpu_cores/mem_total）缺失 → Parse 错误列出全部缺失；
/// 可选字段缺失给 "unknown"/空值，降级项由脚本 `degraded=` 显式上报。
pub fn parse_facts_output(input: &str) -> Result<HostFacts, VigilxError> {
    let mut scratch = Scratch::default();
    for raw_line in input.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let value = value.trim();
        if let Some(name) = key.strip_prefix("runtime:") {
            if !name.is_empty() {
                scratch.runtimes.push(RuntimeInfo {
                    name: name.to_string(),
                    version: if value == "-" || value.is_empty() {
                        None
                    } else {
                        Some(value.to_string())
                    },
                });
            }
            continue;
        }
        if let Some(port) = key.strip_prefix("ports:") {
            if let Ok(port) = port.parse::<u16>() {
                scratch.ports.push(ListenPort {
                    port,
                    process: if value.is_empty() {
                        "unknown".into()
                    } else {
                        value.to_string()
                    },
                });
            }
            continue;
        }
        match key {
            "os_id" => scratch.os_id = Some(value.to_string()),
            "os_version" => scratch.os_version = Some(value.to_string()),
            "os_pretty" => scratch.os_pretty = Some(value.to_string()),
            "kernel" => scratch.kernel = Some(value.to_string()),
            "arch" => scratch.arch = Some(value.to_string()),
            "uptime" => scratch.uptime_seconds = parse_u64(value),
            "virt" => scratch.virt = Some(value.to_string()),
            "cpu_model" => scratch.cpu_model = Some(value.to_string()),
            "cpu_cores" => {
                scratch.cpu_cores = parse_u64(value)
                    .and_then(|n| u32::try_from(n).ok())
                    .filter(|n| *n > 0)
            }
            "mem_total" => scratch.mem_total_bytes = parse_u64(value).filter(|n| *n > 0),
            "mounts" => scratch.mounts = split_list(value),
            "init" => scratch.init = Some(value.to_string()),
            "pkg" => scratch.pkg_manager = Some(value.to_string()),
            "failed_units" => scratch.failed_units = split_list(value),
            "addresses" => scratch.addresses = split_list(value),
            "risky_units" => scratch.risky_units = split_list(value),
            "cron_count" => scratch.cron_count = parse_u64(value),
            "users" => scratch.users = split_list(value),
            "degraded" => scratch.degraded.extend(split_list(value)),
            _ => {}
        }
    }

    let mut missing: Vec<&str> = Vec::new();
    if scratch.kernel.is_none() {
        missing.push("kernel");
    }
    if scratch.arch.is_none() {
        missing.push("arch");
    }
    if scratch.uptime_seconds.is_none() {
        missing.push("uptime");
    }
    if scratch.cpu_cores.is_none() {
        missing.push("cpu_cores");
    }
    if scratch.mem_total_bytes.is_none() {
        missing.push("mem_total");
    }
    if !missing.is_empty() {
        return Err(VigilxError::Parse(format!(
            "missing core facts fields: {}",
            missing.join(", ")
        )));
    }

    let core_missing = || VigilxError::Parse("core facts field vanished after validation".into());
    Ok(HostFacts {
        os_id: scratch.os_id.unwrap_or_else(|| "unknown".into()),
        os_version: scratch.os_version.unwrap_or_else(|| "unknown".into()),
        os_pretty: scratch.os_pretty.unwrap_or_else(|| "unknown".into()),
        kernel: scratch.kernel.ok_or_else(core_missing)?,
        arch: scratch.arch.ok_or_else(core_missing)?,
        uptime_seconds: scratch.uptime_seconds.ok_or_else(core_missing)?,
        virt: scratch.virt.unwrap_or_else(|| "unknown".into()),
        cpu_model: scratch.cpu_model.unwrap_or_else(|| "unknown".into()),
        cpu_cores: scratch.cpu_cores.ok_or_else(core_missing)?,
        mem_total_bytes: scratch.mem_total_bytes.ok_or_else(core_missing)?,
        mounts: scratch.mounts,
        init: scratch.init.unwrap_or_else(|| "unknown".into()),
        pkg_manager: scratch.pkg_manager.unwrap_or_else(|| "unknown".into()),
        runtimes: scratch.runtimes,
        ports: scratch.ports,
        addresses: scratch.addresses,
        failed_units: scratch.failed_units,
        risky_units: scratch.risky_units,
        cron_count: scratch.cron_count,
        users: scratch.users,
        degraded: scratch.degraded,
    })
}

#[cfg(test)]
mod tests {
    use super::parse_facts_output;

    const CORE: &str = "kernel=6.1.0\narch=x86_64\nuptime=100\ncpu_cores=4\nmem_total=1024\n";

    #[test]
    fn missing_core_fields_are_all_listed_in_one_error() {
        let error = parse_facts_output("os_id=debian\n").unwrap_err();
        let message = error.to_string();
        for field in ["kernel", "arch", "uptime", "cpu_cores", "mem_total"] {
            assert!(message.contains(field), "missing {field} in {message}");
        }
    }

    #[test]
    fn invalid_numeric_core_is_missing_not_default() {
        let input = "kernel=k\narch=x\nuptime=abc\ncpu_cores=0\nmem_total=-1\n";
        let error = parse_facts_output(input).unwrap_err();
        assert!(error.to_string().contains("uptime"));
        assert!(error.to_string().contains("cpu_cores"));
        assert!(error.to_string().contains("mem_total"));
    }

    #[test]
    fn optional_fields_default_to_unknown_and_degradation_is_script_reported() {
        let facts = parse_facts_output(&format!("{CORE}degraded=cron,users\n")).unwrap();
        assert_eq!(facts.os_id, "unknown");
        assert_eq!(facts.init, "unknown");
        assert_eq!(facts.pkg_manager, "unknown");
        assert_eq!(facts.cron_count, None);
        assert!(facts.users.is_empty());
        assert_eq!(facts.degraded, vec!["cron", "users"]);
    }

    #[test]
    fn runtimes_parse_versions_and_dash_means_absent() {
        let input =
            format!("{CORE}runtime:docker=24.0.7\nruntime:podman=-\nruntime:node=v18.19.0\n");
        let facts = parse_facts_output(&input).unwrap();
        assert_eq!(facts.runtimes.len(), 3);
        assert_eq!(facts.runtimes[0].version.as_deref(), Some("24.0.7"));
        assert_eq!(facts.runtimes[1].version, None);
        assert_eq!(facts.runtimes[2].version.as_deref(), Some("v18.19.0"));
    }

    #[test]
    fn lists_split_and_trim_and_drop_empty_entries() {
        let input = format!(
            "{CORE}users=root, ubuntu ,\nmounts=/,/data\nfailed_units=a.service,b.service\n"
        );
        let facts = parse_facts_output(&input).unwrap();
        assert_eq!(facts.users, vec!["root", "ubuntu"]);
        assert_eq!(facts.mounts, vec!["/", "/data"]);
        assert_eq!(facts.failed_units, vec!["a.service", "b.service"]);
    }

    #[test]
    fn cron_zero_is_a_real_zero_not_degraded() {
        let facts = parse_facts_output(&format!("{CORE}cron_count=0\n")).unwrap();
        assert_eq!(facts.cron_count, Some(0));
    }

    #[test]
    fn ports_addresses_and_risky_units_parse_with_monitor_shape() {
        let input = format!(
            "{CORE}ports:22=sshd\nports:80=nginx\nports:bad=x\naddresses=10.0.0.5,192.168.1.2\nrisky_units=redis.service,telnet.socket\n"
        );
        let facts = parse_facts_output(&input).unwrap();
        assert_eq!(facts.ports.len(), 2, "非法端口行被忽略");
        assert_eq!(facts.ports[0].port, 22);
        assert_eq!(facts.ports[0].process, "sshd");
        assert_eq!(facts.addresses, vec!["10.0.0.5", "192.168.1.2"]);
        assert_eq!(facts.risky_units, vec!["redis.service", "telnet.socket"]);
    }

    #[test]
    fn network_probes_degrade_explicitly_not_by_absence() {
        let facts =
            parse_facts_output(&format!("{CORE}degraded=network,addresses,risky\n")).unwrap();
        assert!(facts.ports.is_empty());
        assert!(facts.addresses.is_empty());
        assert!(facts.risky_units.is_empty());
        assert_eq!(facts.degraded, vec!["network", "addresses", "risky"]);
    }
}
