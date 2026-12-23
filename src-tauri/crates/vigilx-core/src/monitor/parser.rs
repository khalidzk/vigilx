use super::model::{DiskUsage, ListenPort, MonitorSnapshot, NetInterface, ProcessUsage};
use crate::error::VigilxError;

/// 未识别或非法但可容忍的行；协议演进时用它发现契约漂移。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IgnoredLine {
    pub line: usize,
    pub raw: String,
    pub reason: String,
}

/// 解析结果：快照 + 被忽略的行。
#[derive(Debug, Clone, PartialEq)]
pub struct ParseOutcome {
    pub snapshot: MonitorSnapshot,
    pub ignored_lines: Vec<IgnoredLine>,
}

#[derive(Default)]
struct Scratch {
    uptime_seconds: Option<u64>,
    boot_epoch_seconds: Option<u64>,
    cpu_model: Option<String>,
    cpu_cores: Option<u32>,
    memory_total_bytes: Option<u64>,
    memory_used_bytes: Option<u64>,
    load1: Option<f64>,
    disks: Vec<DiskUsage>,
    interfaces: Vec<NetInterface>,
    ports: Vec<ListenPort>,
    failed_services: Vec<String>,
    process_top: Vec<ProcessUsage>,
    degraded: Vec<String>,
    ignored: Vec<IgnoredLine>,
}

impl Scratch {
    fn ignore(&mut self, line: usize, raw: &str, reason: &str) {
        self.ignored.push(IgnoredLine {
            line,
            raw: raw.to_string(),
            reason: reason.to_string(),
        });
    }
}

fn parse_u64(value: &str) -> Option<u64> {
    if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value.parse::<u64>().ok()
}

fn parse_u32_in_range(value: &str, max: u64) -> Option<u64> {
    match parse_u64(value) {
        Some(number) if (1..=max).contains(&number) => Some(number),
        _ => None,
    }
}

fn parse_f64_non_negative(value: &str) -> Option<f64> {
    let number: f64 = value.parse().ok()?;
    if number.is_nan() || number.is_infinite() || number < 0.0 {
        return None;
    }
    Some(number)
}

/// 解析 collect.sh 的 `key=value` 输出（协议：docs/testing.md §12）。
///
/// 核心字段缺失返回 [`VigilxError::Parse`]；可选字段缺失即降级（`degraded=<probe>`）；
/// 非法数值或越界值的单行被忽略并记录在 [`ParseOutcome::ignored_lines`]，不让整个样本作废。
pub fn parse_collect_output(input: &str) -> Result<ParseOutcome, VigilxError> {
    let mut scratch = Scratch::default();

    for (index, raw_line) in input.lines().enumerate() {
        let line_number = index + 1;
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            scratch.ignore(line_number, line, "missing ''='' separator");
            continue;
        };
        let key = key.trim();
        let value = value.trim();

        match key {
            "uptime" => match parse_u64(value) {
                Some(seconds) if scratch.uptime_seconds.is_none() => {
                    scratch.uptime_seconds = Some(seconds)
                }
                Some(_) => scratch.ignore(line_number, line, "duplicate uptime"),
                None => scratch.ignore(line_number, line, "uptime must be a non-negative integer"),
            },
            "boot" => match parse_u64(value) {
                Some(epoch) if scratch.boot_epoch_seconds.is_none() => {
                    scratch.boot_epoch_seconds = Some(epoch)
                }
                Some(_) => scratch.ignore(line_number, line, "duplicate boot"),
                None => scratch.ignore(line_number, line, "boot must be a non-negative integer"),
            },
            "cpu_model" => {
                if value.is_empty() {
                    scratch.ignore(line_number, line, "cpu_model is empty");
                } else {
                    scratch.cpu_model.get_or_insert_with(|| value.to_string());
                }
            }
            "cpu_cores" => match parse_u32_in_range(value, u64::from(u32::MAX)) {
                Some(cores) => scratch.cpu_cores = Some(cores as u32),
                None => scratch.ignore(line_number, line, "cpu_cores must be within 1..=2^32-1"),
            },
            "mem_total" => match parse_u64(value) {
                Some(bytes) => scratch.memory_total_bytes = Some(bytes),
                None => scratch.ignore(
                    line_number,
                    line,
                    "mem_total must be a non-negative integer",
                ),
            },
            "mem_used" => match parse_u64(value) {
                Some(bytes) => scratch.memory_used_bytes = Some(bytes),
                None => {
                    scratch.ignore(line_number, line, "mem_used must be a non-negative integer")
                }
            },
            "load1" => match parse_f64_non_negative(value) {
                Some(load) => scratch.load1 = Some(load),
                None => scratch.ignore(
                    line_number,
                    line,
                    "load1 must be a finite non-negative number",
                ),
            },
            "degraded" => {
                if !value.is_empty() {
                    scratch.degraded.push(value.to_string());
                } else {
                    scratch.ignore(line_number, line, "degraded is empty");
                }
            }
            disk_key if let Some(mount) = disk_key.strip_prefix("df:") => {
                match parse_two_u64_values(value) {
                    Some((total_bytes, used_bytes)) if !mount.is_empty() => {
                        scratch.disks.push(DiskUsage {
                            mount: mount.to_string(),
                            total_bytes,
                            used_bytes,
                        });
                    }
                    _ => scratch.ignore(line_number, line, "df value must be total,used"),
                }
            }
            net_key if let Some(name) = net_key.strip_prefix("net:") => {
                match parse_two_u64_values(value) {
                    Some((rx_bytes, tx_bytes)) if !name.is_empty() => {
                        scratch.interfaces.push(NetInterface {
                            name: name.to_string(),
                            rx_bytes,
                            tx_bytes,
                        });
                    }
                    _ => scratch.ignore(line_number, line, "net value must be rx,tx"),
                }
            }
            port_key if let Some(port) = port_key.strip_prefix("ports:") => {
                match parse_u32_in_range(port, u64::from(u16::MAX)) {
                    Some(port) => {
                        let process = if value.is_empty() || value == "-" {
                            "unknown".to_string()
                        } else {
                            value.to_string()
                        };
                        scratch.ports.push(ListenPort {
                            port: port as u16,
                            process,
                        });
                    }
                    None => scratch.ignore(line_number, line, "port must be within 1..=65535"),
                }
            }
            service_key if let Some(unit) = service_key.strip_prefix("svc_failed:") => {
                if unit.is_empty() {
                    scratch.ignore(line_number, line, "svc_failed is missing the unit");
                } else {
                    scratch.failed_services.push(unit.to_string());
                }
            }
            process_key if let Some(pid) = process_key.strip_prefix("proc_top:") => {
                match parse_process_top(pid, value) {
                    Some(usage) => scratch.process_top.push(usage),
                    None => {
                        scratch.ignore(line_number, line, "proc_top value must be pid=cpu,mem,cmd")
                    }
                }
            }
            _ => scratch.ignore(line_number, line, "unknown key"),
        }
    }

    finish(scratch)
}

fn parse_two_u64_values(value: &str) -> Option<(u64, u64)> {
    let (first, second) = value.split_once(',')?;
    Some((parse_u64(first.trim())?, parse_u64(second.trim())?))
}

fn parse_process_top(pid: &str, value: &str) -> Option<ProcessUsage> {
    let pid = parse_u32_in_range(pid, u64::from(u32::MAX))? as u32;
    let (cpu, rest) = value.split_once(',')?;
    let (mem, command) = rest.split_once(',')?;
    let cpu_percent = parse_f64_non_negative(cpu.trim())?;
    let mem_percent = parse_f64_non_negative(mem.trim())?;
    let command = command.trim();
    Some(ProcessUsage {
        pid,
        cpu_percent,
        mem_percent,
        command: command.to_string(),
    })
}

fn finish(mut scratch: Scratch) -> Result<ParseOutcome, VigilxError> {
    let mut missing = Vec::new();
    for (name, value) in [
        ("uptime", scratch.uptime_seconds.is_none()),
        ("cpu_cores", scratch.cpu_cores.is_none()),
        ("mem_total", scratch.memory_total_bytes.is_none()),
        ("mem_used", scratch.memory_used_bytes.is_none()),
        ("load1", scratch.load1.is_none()),
    ] {
        if value {
            missing.push(name);
        }
    }
    if !missing.is_empty() {
        return Err(VigilxError::Parse(format!(
            "missing core fields: {}",
            missing.join("、")
        )));
    }

    scratch.degraded.sort_unstable();
    scratch.degraded.dedup();
    scratch.ports.sort_unstable_by_key(|listen| listen.port);
    scratch
        .process_top
        .sort_unstable_by(|a, b| b.cpu_percent.total_cmp(&a.cpu_percent));

    let snapshot = MonitorSnapshot {
        uptime_seconds: scratch.uptime_seconds.unwrap_or_default(),
        boot_epoch_seconds: scratch.boot_epoch_seconds,
        cpu_model: scratch.cpu_model.unwrap_or_else(|| "unknown".to_string()),
        cpu_cores: scratch.cpu_cores.unwrap_or_default(),
        memory_total_bytes: scratch.memory_total_bytes.unwrap_or_default(),
        memory_used_bytes: scratch.memory_used_bytes.unwrap_or_default(),
        load1: scratch.load1.unwrap_or_default(),
        disks: scratch.disks,
        interfaces: scratch.interfaces,
        ports: scratch.ports,
        failed_services: scratch.failed_services,
        process_top: scratch.process_top,
        degraded: scratch.degraded,
    };
    scratch.ignored.sort_unstable_by_key(|line| line.line);
    Ok(ParseOutcome {
        snapshot,
        ignored_lines: scratch.ignored,
    })
}

#[cfg(test)]
mod tests {
    use super::parse_collect_output;

    const FULL_SAMPLE: &str = "# system\n\
        uptime=86400\n\
        boot=1700000000\n\
        # cpu\n\
        cpu_model=Intel(R) Xeon(R) Platinum 8375C CPU @ 2.90GHz\n\
        cpu_cores=4\n\
        # memory\n\
        mem_total=8211472384\n\
        mem_used=3221225472\n\
        # load\n\
        load1=0.52\n\
        # disks\n\
        df:/=42949672960,12884901888\n\
        # network\n\
        net:eth0=123456789,987654321\n\
        # ports\n\
        ports:443=nginx\n\
        ports:22=sshd\n\
        # services\n\
        svc_failed:nginx.service=failed\n\
        # processes\n\
        proc_top:812=12.5,1.1,python3\n\
        proc_top:1=0.1,0.2,systemd\n";

    #[test]
    fn parses_debian12_like_full_sample() {
        let outcome = parse_collect_output(FULL_SAMPLE).expect("full sample must parse");
        let snapshot = outcome.snapshot;
        assert_eq!(snapshot.uptime_seconds, 86400);
        assert_eq!(snapshot.boot_epoch_seconds, Some(1700000000));
        assert_eq!(
            snapshot.cpu_model,
            "Intel(R) Xeon(R) Platinum 8375C CPU @ 2.90GHz"
        );
        assert_eq!(snapshot.cpu_cores, 4);
        assert_eq!(snapshot.memory_total_bytes, 8211472384);
        assert_eq!(snapshot.memory_used_bytes, 3221225472);
        assert!((snapshot.load1 - 0.52).abs() < f64::EPSILON);
        assert_eq!(snapshot.disks.len(), 1);
        assert_eq!(snapshot.disks[0].mount, "/");
        assert_eq!(snapshot.interfaces[0].name, "eth0");
        assert_eq!(snapshot.ports.len(), 2);
        assert_eq!(snapshot.ports[0].port, 22);
        assert_eq!(snapshot.ports[1].process, "nginx");
        assert_eq!(snapshot.failed_services, vec!["nginx.service"]);
        assert_eq!(snapshot.process_top.len(), 2);
        assert_eq!(snapshot.process_top[0].pid, 812);
        assert_eq!(snapshot.process_top[1].command, "systemd");
        assert!(snapshot.degraded.is_empty());
        assert!(outcome.ignored_lines.is_empty());
    }

    #[test]
    fn missing_core_field_is_a_parse_error_listing_all_missing_keys() {
        let error =
            parse_collect_output("cpu_model=x\n").expect_err("missing core fields must fail");
        assert!(error.to_string().contains("uptime"));
        assert!(error.to_string().contains("load1"));
    }

    #[test]
    fn missing_optional_probes_degrade_without_error() {
        let outcome = parse_collect_output(
            "uptime=120\ncpu_cores=1\nmem_total=104857600\nmem_used=10485760\nload1=0.00\ndegraded=disks\ndegraded=ports\n",
        )
        .expect("core-only sample must parse");
        assert_eq!(outcome.snapshot.degraded, vec!["disks", "ports"]);
        assert!(outcome.snapshot.disks.is_empty());
        assert_eq!(outcome.snapshot.cpu_model, "unknown");
        assert!(outcome.snapshot.boot_epoch_seconds.is_none());
    }

    #[test]
    fn invalid_values_are_ignored_and_recorded_not_fatal() {
        let outcome = parse_collect_output(
            "uptime=5\ncpu_cores=1\nmem_total=10\nmem_used=12\nload1=0\n\
             boot=-5\nnet:eth0=abc,1\nproc_top:42=1,2\ndegraded=\nunknown_key=1\nno_separator\nports:99999=x\n",
        )
        .expect("sample with all core fields must parse");
        assert_eq!(outcome.snapshot.memory_used_bytes, 12);
        assert_eq!(outcome.ignored_lines.len(), 7);
        assert!(outcome
            .ignored_lines
            .iter()
            .any(|line| line.raw.contains("99999") && line.reason.contains("65535")));
    }

    #[test]
    fn mount_with_spaces_and_command_with_equals_are_preserved() {
        let outcome = parse_collect_output(
            "uptime=1\ncpu_cores=1\nmem_total=10\nmem_used=5\nload1=0\ndf:/mnt/my data=100,50\nproc_top:42=1.5,2.0,/usr/bin/python3 -c x=1\n",
        )
        .expect("special-char sample must parse");
        assert_eq!(outcome.snapshot.disks[0].mount, "/mnt/my data");
        assert_eq!(
            outcome.snapshot.process_top[0].command,
            "/usr/bin/python3 -c x=1"
        );
    }

    #[test]
    fn empty_or_dash_port_process_becomes_unknown() {
        let outcome = parse_collect_output(
            "uptime=1\ncpu_cores=1\nmem_total=10\nmem_used=5\nload1=0\nports:80=\nports:443=-\n",
        )
        .expect("sample must parse");
        assert_eq!(outcome.snapshot.ports[0].process, "unknown");
        assert_eq!(outcome.snapshot.ports[1].process, "unknown");
    }
}
